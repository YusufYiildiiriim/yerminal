use super::*;
use std::fs;

#[test]
fn validate_terminal_directory_rejects_missing_folders() {
    let error = validate_terminal_directory("definitely-not-a-real-folder-yerminal").unwrap_err();
    assert!(error.contains("Working directory does not exist"), "{error}");
}

#[test]
fn validate_terminal_directory_accepts_existing_folders() {
    let dir = tempfile::tempdir().expect("create temp directory");
    assert!(validate_terminal_directory(&dir.path().to_string_lossy()).is_ok());
}

#[cfg(windows)]
#[test]
fn normalize_windows_working_directory_strips_extended_prefixes() {
    assert_eq!(
        normalize_windows_working_directory(PathBuf::from(r"\\?\UNC\server\share\dir")),
        PathBuf::from(r"\\server\share\dir")
    );
    assert_eq!(
        normalize_windows_working_directory(PathBuf::from(r"\\?\C:\Proj")),
        PathBuf::from(r"C:\Proj")
    );
    assert_eq!(
        normalize_windows_working_directory(PathBuf::from(r"C:\Proj\Sub")),
        PathBuf::from(r"C:\Proj\Sub")
    );
}

#[test]
fn resolve_working_directory_rejects_missing_folders() {
    let error =
        resolve_working_directory(Some("definitely-not-a-real-folder-yerminal".to_owned()))
            .unwrap_err();
    assert!(
        error.contains("Working directory does not exist"),
        "{error}"
    );
}

#[test]
fn resolve_working_directory_canonicalizes_existing_folders() {
    let dir = tempfile::tempdir().expect("create temp directory");

    let resolved = resolve_working_directory(Some(dir.path().to_string_lossy().into_owned()))
        .expect("resolve working directory");

    assert!(resolved.is_dir());
    #[cfg(windows)]
    assert!(
        !resolved.to_string_lossy().contains(r"\\?\"),
        "canonical path should drop the extended prefix: {}",
        resolved.to_string_lossy()
    );
}

#[test]
fn resolve_working_directory_defaults_to_current_directory() {
    let resolved = resolve_working_directory(None).expect("resolve default directory");
    assert!(resolved.is_dir());
}

#[test]
fn resolve_program_rejects_unknown_programs_on_path() {
    let error = resolve_program("definitely-not-a-real-program-xyz").unwrap_err();
    assert!(error.contains("was not found on PATH"), "{error}");
}

#[test]
fn resolve_program_finds_path_executables() {
    #[cfg(windows)]
    let program = "cmd";
    #[cfg(not(windows))]
    let program = "sh";

    let resolved = resolve_program(program).expect("resolve program");
    assert!(
        std::path::Path::new(&resolved).is_file(),
        "resolved program must exist: {resolved}"
    );
}

#[cfg(windows)]
#[test]
fn resolve_program_prefers_pathext_shims_over_extensionless_files() {
    let dir = tempfile::tempdir().expect("create temp directory");
    // npm installs an extensionless POSIX shell shim next to `tool.cmd`;
    // CreateProcess cannot start the extensionless one.
    fs::write(dir.path().join("tool"), "#!/bin/sh\n").expect("write shim");
    fs::write(dir.path().join("tool.cmd"), "@echo off\n").expect("write cmd shim");
    let search_path = std::env::join_paths([dir.path()]).expect("join search path");

    let resolved = resolve_program_in("tool", Some(&search_path), Some(".COM;.EXE;.BAT;.CMD"))
        .expect("resolve tool");
    assert!(
        resolved.to_ascii_lowercase().ends_with("tool.cmd"),
        "{resolved}"
    );

    // PATHEXT order wins; script-host extensions CreateProcess cannot run
    // are skipped, and the bare name is the last resort.
    fs::write(dir.path().join("tool.exe"), "").expect("write exe");
    fs::write(dir.path().join("tool.js"), "").expect("write js");
    let resolved = resolve_program_in("tool", Some(&search_path), Some(".JS;.EXE;.CMD"))
        .expect("resolve tool");
    assert!(
        resolved.to_ascii_lowercase().ends_with("tool.exe"),
        "{resolved}"
    );
    let resolved = resolve_program_in("tool", Some(&search_path), None).expect("default");
    assert!(
        resolved.to_ascii_lowercase().ends_with("tool.exe"),
        "{resolved}"
    );

    fs::write(dir.path().join("plain"), "").expect("write plain");
    let resolved =
        resolve_program_in("plain", Some(&search_path), Some(".EXE")).expect("bare fallback");
    assert!(resolved.ends_with("plain"), "{resolved}");
    let explicit =
        resolve_program_in("tool.cmd", Some(&search_path), Some(".EXE")).expect("explicit");
    assert!(explicit.ends_with("tool.cmd"), "{explicit}");
}

#[test]
fn resolve_program_rejects_missing_local_paths() {
    let separator = std::path::MAIN_SEPARATOR;
    let missing = format!(".{separator}definitely-not-here{separator}tool.exe");

    let error = resolve_program(&missing).unwrap_err();
    assert!(
        error.contains("Configured executable was not found"),
        "{error}"
    );
    assert!(
        !error.contains("on PATH"),
        "local path failures should not mention PATH: {error}"
    );
}

#[test]
fn shell_kind_labels_use_friendly_names() {
    assert_eq!(ShellKind::Powershell.label(), "PowerShell");
    assert_eq!(ShellKind::Bash.label(), "Bash");
    assert_eq!(ShellKind::Zsh.label(), "Zsh");
}

