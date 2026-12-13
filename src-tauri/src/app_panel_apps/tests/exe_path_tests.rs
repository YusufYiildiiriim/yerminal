use super::*;

#[test]
fn a_plain_absolute_exe_path_is_accepted() {
    assert!(validate_exe(CHARMAP, &exists, &local).is_ok());
    assert!(validate_exe("D:/Tools/postman/Postman.EXE", &exists, &local).is_ok());
}

#[test]
fn relative_unc_device_and_parent_paths_are_refused() {
    for bad in [
        "charmap.exe",
        r"Windows\System32\charmap.exe",
        r"\\server\share\x.exe",
        "//server/share/x.exe",
        r"\\?\C:\Windows\System32\charmap.exe",
        r"\\.\pipe\x.exe",
        r"C:\Tools\..\Windows\charmap.exe",
        r"C:Tools\x.exe",
        r"C:\Tools\x.exe:stream",
        r"C:\Tools\x?.exe",
        "",
    ] {
        assert!(
            validate_exe(bad, &exists, &local).is_err(),
            "should refuse {bad:?}"
        );
    }
}

#[test]
fn only_exe_files_that_exist_on_a_local_drive_are_accepted() {
    assert!(validate_exe(r"C:\Tools\run.bat", &exists, &local).is_err());
    assert!(validate_exe(r"C:\Tools\run.exe.txt", &exists, &local).is_err());
    assert!(validate_exe(r"C:\Tools\folder.exe\", &exists, &local).is_err());
    assert!(validate_exe(CHARMAP, &|_: &Path| false, &local).is_err());
    assert!(validate_exe(CHARMAP, &exists, &|_: &Path| true).is_err());
}

#[cfg(windows)]
#[test]
fn default_name_is_the_file_stem() {
    assert_eq!(default_name(CHARMAP), "charmap");
    assert_eq!(
        default_name("D:/Tools/Android Studio/bin/studio64.exe"),
        "studio64"
    );
}

#[test]
fn names_are_trimmed_and_must_be_short_and_printable() {
    assert_eq!(clean_name("  Postman ").unwrap(), "Postman");
    assert!(clean_name("   ").is_err());
    assert!(clean_name("a\nb").is_err());
    assert!(clean_name(&"x".repeat(MAX_NAME_LEN + 1)).is_err());
    assert!(clean_name(&"x".repeat(MAX_NAME_LEN)).is_ok());
}
