use super::*;

#[test]
fn list_directory_empty_path_lists_root() {
    let (dir, root) = temp_root();
    fs::create_dir_all(dir.path().join("zeta")).expect("create fixture directory");
    add_file(dir.path(), "alpha.txt", "a");
    add_file(dir.path(), "Beta.txt", "bb");
    add_file(dir.path(), "gamma.txt", "ccc");

    let entries = list_directory(&root, "").expect("list workspace root");

    let names: Vec<(String, bool)> = entries
        .iter()
        .map(|entry| (entry.name.clone(), entry.is_dir))
        .collect();
    assert_eq!(
        names,
        vec![
            ("zeta".to_owned(), true),
            ("alpha.txt".to_owned(), false),
            ("Beta.txt".to_owned(), false),
            ("gamma.txt".to_owned(), false),
        ]
    );
}

#[test]
fn list_directory_reports_extensions_sizes_and_directory_flags() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "Report.TXT", "hello");
    fs::create_dir_all(dir.path().join("nested")).expect("create fixture directory");

    let entries = list_directory(&root, "").expect("list workspace root");

    let report = entries
        .iter()
        .find(|entry| entry.name == "Report.TXT")
        .expect("report entry");
    assert_eq!(report.extension.as_deref(), Some("txt"));
    assert_eq!(report.size, Some(5));
    assert!(!report.is_dir);

    let nested = entries
        .iter()
        .find(|entry| entry.name == "nested")
        .expect("nested entry");
    assert!(nested.is_dir);
    assert_eq!(nested.size, None);
    assert_eq!(nested.extension, None);
}

#[test]
fn list_directory_rejects_paths_outside_root() {
    let (_dir, root) = temp_root();
    let outside = tempfile::tempdir().expect("create outside temp directory");
    let outside_file = outside.path().join("secret.txt");
    fs::write(&outside_file, "sneaky").expect("write outside file");

    let error = list_directory(&root, outside_file.to_string_lossy().as_ref()).unwrap_err();
    assert!(error.contains("outside the included folder"), "{error}");
}

#[test]
fn list_directory_rejects_files_and_missing_paths() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "keep.txt", "ok");

    let file_error = list_directory(&root, &fixture_path(&dir, "keep.txt")).unwrap_err();
    assert!(file_error.contains("not a folder"), "{file_error}");

    let missing_error =
        list_directory(&root, &fixture_path(&dir, "does-not-exist")).unwrap_err();
    assert!(
        missing_error.contains("Workspace item no longer exists"),
        "{missing_error}"
    );
}

#[test]
fn list_directory_reports_missing_item_marker_for_deleted_entries() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "keep.txt", "ok");
    let deleted = fixture_path(&dir, "deleted-folder");
    fs::create_dir_all(&deleted).expect("create then remove fixture directory");
    fs::remove_dir(&deleted).expect("remove fixture directory");

    let error = list_directory(&root, &deleted).unwrap_err();
    assert!(
        error.starts_with("Workspace item no longer exists"),
        "{error}"
    );
    // The explorer drops entries carrying this marker silently; access
    // failures keep the generic message and the Retry button.
    assert!(!error.contains("Cannot access workspace item"), "{error}");
}
