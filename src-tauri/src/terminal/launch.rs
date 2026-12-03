use std::path::PathBuf;

use super::ShellKind;

/// Checks that a terminal folder exists before a session starts, so a restored terminal whose folder
/// was removed can fall back to the workspace root instead of failing to start.
pub fn validate_terminal_directory(path: &str) -> Result<(), String> {
    resolve_working_directory(Some(path.to_owned())).map(|_| ())
}

pub(super) fn resolve_working_directory(value: Option<String>) -> Result<PathBuf, String> {
    let path = match value {
        Some(value) => PathBuf::from(value),
        None => std::env::current_dir()
            .map_err(|error| format!("Could not locate the working directory: {error}"))?,
    };
    if !path.is_dir() {
        return Err(format!(
            "Working directory does not exist: {}",
            path.display()
        ));
    }
    let canonical_path = path
        .canonicalize()
        .map_err(|error| format!("Could not open working directory: {error}"))?;
    #[cfg(windows)]
    let canonical_path = normalize_windows_working_directory(canonical_path);
    Ok(canonical_path)
}

#[cfg(windows)]
fn normalize_windows_working_directory(path: PathBuf) -> PathBuf {
    let path_text = path.to_string_lossy().into_owned();
    if let Some(unc_path) = path_text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{unc_path}"))
    } else if let Some(dos_path) = path_text.strip_prefix(r"\\?\") {
        PathBuf::from(dos_path)
    } else {
        path
    }
}

pub(super) fn resolve_shell(shell: ShellKind) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    let candidates: Vec<String> = match shell {
        ShellKind::Powershell => vec!["powershell.exe".into(), "pwsh.exe".into()],
        ShellKind::Bash => vec!["bash.exe".into()],
        ShellKind::Zsh => vec!["zsh.exe".into()],
    };
    #[cfg(not(target_os = "windows"))]
    let candidates: Vec<String> = match shell {
        ShellKind::Powershell => vec!["pwsh".into()],
        ShellKind::Bash => vec!["bash".into()],
        ShellKind::Zsh => vec!["zsh".into()],
    };
    candidates
        .into_iter()
        .find_map(|candidate| resolve_program(&candidate).ok())
        .ok_or_else(|| {
            format!(
                "{} is not installed or not available on PATH",
                shell.label()
            )
        })
}

pub(super) fn resolve_program(program: &str) -> Result<String, String> {
    let pathext = std::env::var("PATHEXT").ok();
    resolve_program_in(
        program,
        std::env::var_os("PATH").as_deref(),
        pathext.as_deref(),
    )
}

/// Resolves `program` against an explicit search path (and, on Windows, an
/// explicit PATHEXT list) so the lookup order is testable without touching
/// the process environment.
fn resolve_program_in(
    program: &str,
    search_path: Option<&std::ffi::OsStr>,
    pathext: Option<&str>,
) -> Result<String, String> {
    let path = PathBuf::from(program);
    if path.is_absolute() || program.contains(std::path::MAIN_SEPARATOR) {
        return path
            .is_file()
            .then(|| path.to_string_lossy().into_owned())
            .ok_or_else(|| format!("Configured executable was not found: {program}"));
    }
    if let Some(paths) = search_path {
        let names = program_file_names(program, pathext);
        for directory in std::env::split_paths(paths) {
            for name in &names {
                let candidate = directory.join(name);
                if candidate.is_file() {
                    return Ok(candidate.to_string_lossy().into_owned());
                }
            }
        }
    }
    Err(format!(
        "Configured executable was not found on PATH: {program}"
    ))
}

/// Windows candidates: PATHEXT extensions first (in PATHEXT order), then the
/// bare name. Only extensions CreateProcess can start are used, so an npm
/// install's extensionless shell shim no longer shadows `tool.cmd`.
#[cfg(target_os = "windows")]
fn program_file_names(program: &str, pathext: Option<&str>) -> Vec<String> {
    const LAUNCHABLE: [&str; 4] = [".com", ".exe", ".bat", ".cmd"];
    let pathext = pathext
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(".COM;.EXE;.BAT;.CMD");
    let mut names: Vec<String> = Vec::new();
    for extension in pathext.split(';').map(str::trim) {
        let lower = extension.to_ascii_lowercase();
        if !LAUNCHABLE.contains(&lower.as_str()) {
            continue;
        }
        let name = format!("{program}{lower}");
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names.push(program.to_owned());
    names
}

#[cfg(not(target_os = "windows"))]
fn program_file_names(program: &str, _pathext: Option<&str>) -> Vec<String> {
    vec![program.to_owned()]
}

#[cfg(test)]
mod tests;
