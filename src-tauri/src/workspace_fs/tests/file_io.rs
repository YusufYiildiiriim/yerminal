use super::*;

#[test]
fn read_text_file_roundtrips_valid_utf8() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "hello.txt", "héllo wörld 中文");

    let content =
        read_text_file(&root, &fixture_path(&dir, "hello.txt")).expect("read text file");

    assert_eq!(content, "héllo wörld 中文");
}

#[test]
fn read_text_file_rejects_oversized_files() {
    let (dir, root) = temp_root();
    add_bytes(
        dir.path(),
        "big.txt",
        "a".repeat(MAX_PREVIEW_BYTES as usize + 1).as_bytes(),
    );

    let error = read_text_file(&root, &fixture_path(&dir, "big.txt")).unwrap_err();
    assert!(error.contains("too large to preview"), "{error}");
}

#[test]
fn read_text_file_rejects_binary_and_invalid_utf8_files() {
    let (dir, root) = temp_root();
    add_bytes(dir.path(), "binary.bin", b"abc\0def");
    add_bytes(dir.path(), "not_utf8.txt", &[0xC3, 0x28, b'x']);

    let binary_error = read_text_file(&root, &fixture_path(&dir, "binary.bin")).unwrap_err();
    assert!(
        binary_error.contains("Binary file preview"),
        "{binary_error}"
    );

    let utf8_error = read_text_file(&root, &fixture_path(&dir, "not_utf8.txt")).unwrap_err();
    assert!(utf8_error.contains("not valid UTF-8"), "{utf8_error}");
}

#[test]
fn read_text_file_rejects_paths_outside_root_and_directories() {
    let (dir, root) = temp_root();
    let outside = tempfile::tempdir().expect("create outside temp directory");
    let outside_file = outside.path().join("secret.txt");
    fs::write(&outside_file, "sneaky").expect("write outside file");
    fs::create_dir_all(dir.path().join("folder")).expect("create fixture directory");

    let outside_error =
        read_text_file(&root, outside_file.to_string_lossy().as_ref()).unwrap_err();
    assert!(
        outside_error.contains("outside the included folder"),
        "{outside_error}"
    );

    let directory_error = read_text_file(&root, &fixture_path(&dir, "folder")).unwrap_err();
    assert!(directory_error.contains("not a file"), "{directory_error}");
}

#[test]
fn create_directory_creates_folders_inside_root() {
    let (dir, root) = temp_root();
    fs::create_dir_all(dir.path().join("existing")).expect("create fixture directory");

    create_directory(&root, &fixture_path(&dir, "existing/new-folder"))
        .expect("create nested workspace folder");
    create_directory(&root, &fixture_path(&dir, "root-level"))
        .expect("create workspace folder at root");

    assert!(dir.path().join("existing/new-folder").is_dir());
    assert!(dir.path().join("root-level").is_dir());

    let exists_error = create_directory(&root, &fixture_path(&dir, "existing/new-folder")).unwrap_err();
    assert!(exists_error.contains("Cannot create workspace folder"), "{exists_error}");
}

#[test]
fn create_directory_rejects_paths_outside_root() {
    let (dir, root) = temp_root();
    fs::create_dir_all(dir.path().join("sub")).expect("create fixture directory");
    let outside = tempfile::tempdir().expect("create outside temp directory");

    let outside_error =
        create_directory(&root, &fixture_path(&outside, "sneaky")).unwrap_err();
    assert!(
        outside_error.contains("outside the included folder"),
        "{outside_error}"
    );

    #[cfg(windows)]
    {
        let escape = format!("{}\\..\\escape", dir.path().to_string_lossy());
        let escape_error = create_directory(&root, &escape).unwrap_err();
        assert!(
            escape_error.contains("outside the included folder"),
            "{escape_error}"
        );

        let parent_escape = format!("{}\\..", dir.path().to_string_lossy());
        let name_error = create_directory(&root, &parent_escape).unwrap_err();
        assert!(
            name_error.contains("Invalid workspace folder name"),
            "{name_error}"
        );
    }
}

#[test]
fn validate_new_entry_name_rejects_unsafe_names() {
    for name in ["", "  ", ".", "..", "a/b", "a\\b", "a:b", "na\0me", " name "] {
        assert!(validate_new_entry_name(name).is_err(), "{name}");
    }
    for name in ["notes.txt", "sub folder", "dots..inside"] {
        assert!(validate_new_entry_name(name).is_ok(), "{name}");
    }
}

#[test]
fn write_text_file_creates_missing_file_when_content_and_expected_are_empty() {
    let (dir, root) = temp_root();
    fs::create_dir_all(dir.path().join("notes")).expect("create fixture directory");

    write_text_file(&root, &fixture_path(&dir, "notes/new.txt"), "", "")
        .expect("create empty workspace file");
    assert_eq!(
        fs::read_to_string(dir.path().join("notes/new.txt")).unwrap(),
        ""
    );

    let content_error = write_text_file(
        &root,
        &fixture_path(&dir, "notes/other.txt"),
        "content",
        "",
    )
    .unwrap_err();
    assert!(
        content_error.contains("Workspace item no longer exists"),
        "{content_error}"
    );
}

#[test]
fn write_text_file_rewrites_and_truncates_when_expected_matches() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "notes.txt", "oldest content here is longer");

    let notes = fixture_path(&dir, "notes.txt");

    write_text_file(&root, &notes, "short", "oldest content here is longer")
        .expect("write text file");
    assert_eq!(
        fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
        "short"
    );

    write_text_file(&root, &notes, "short", "short").expect("write same content");
    assert_eq!(
        fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
        "short"
    );
}

#[test]
fn write_text_file_rejects_stale_expected_content() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "notes.txt", "current content");

    let error = write_text_file(
        &root,
        &fixture_path(&dir, "notes.txt"),
        "new content",
        "stale content",
    )
    .unwrap_err();
    assert!(error.contains("File changed on disk"), "{error}");
    assert_eq!(
        fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
        "current content"
    );
}

#[test]
fn write_text_file_rejects_oversized_and_binary_content() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "notes.txt", "existing");

    let oversized = "a".repeat(MAX_PREVIEW_BYTES as usize + 1);
    let size_error = write_text_file(
        &root,
        &fixture_path(&dir, "notes.txt"),
        &oversized,
        "existing",
    )
    .unwrap_err();
    assert!(size_error.contains("too large to save"), "{size_error}");

    let binary_error = write_text_file(
        &root,
        &fixture_path(&dir, "notes.txt"),
        "ab\0cd",
        "existing",
    )
    .unwrap_err();
    assert!(
        binary_error.contains("Binary file editing"),
        "{binary_error}"
    );
}

#[test]
fn write_text_file_only_creates_empty_files_with_valid_names_and_parents() {
    let (dir, root) = temp_root();

    let with_expected =
        write_text_file(&root, &fixture_path(&dir, "new.txt"), "", "previous").unwrap_err();
    assert!(
        with_expected.contains("Workspace item no longer exists"),
        "{with_expected}"
    );
    let with_content =
        write_text_file(&root, &fixture_path(&dir, "new.txt"), "content", "").unwrap_err();
    assert!(
        with_content.contains("Workspace item no longer exists"),
        "{with_content}"
    );
    assert!(!dir.path().join("new.txt").exists());

    for reserved in ["CON", "con.txt", "NUL.log", "COM1"] {
        let error =
            write_text_file(&root, &fixture_path(&dir, reserved), "", "").unwrap_err();
        assert!(error.contains("Invalid workspace item name"), "{reserved}: {error}");
    }

    let missing_parent =
        write_text_file(&root, &fixture_path(&dir, "missing-dir/new.txt"), "", "")
            .unwrap_err();
    assert!(
        missing_parent.contains("Workspace item no longer exists"),
        "{missing_parent}"
    );
    assert!(!dir.path().join("missing-dir").exists());
}

#[test]
fn write_text_file_rejects_missing_files_and_paths_outside_root() {
    let (dir, root) = temp_root();
    add_file(dir.path(), " filler.txt", "keep root alive");
    let missing_error =
        write_text_file(&root, &fixture_path(&dir, "missing.txt"), "content", "").unwrap_err();
    assert!(
        missing_error.contains("Workspace item no longer exists"),
        "{missing_error}"
    );

    let outside = tempfile::tempdir().expect("create outside temp directory");
    let outside_file = outside.path().join("secret.txt");
    fs::write(&outside_file, "sneaky").expect("write outside file");
    let outside_error = write_text_file(
        &root,
        outside_file.to_string_lossy().as_ref(),
        "content",
        "sneaky",
    )
    .unwrap_err();
    assert!(
        outside_error.contains("outside the included folder"),
        "{outside_error}"
    );
}
