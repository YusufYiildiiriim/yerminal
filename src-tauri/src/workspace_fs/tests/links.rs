use super::*;

#[test]
fn symlinks_escaping_the_root_are_skipped_and_unreadable() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "inside.txt", "inside");
    let outside = tempfile::tempdir().expect("create outside temp directory");
    add_file(outside.path(), "secret.txt", "sneaky");
    add_file(outside.path(), "vault/secret-nested.txt", "sneaky");

    let file_link = dir.path().join("secret-link.txt");
    let dir_link = dir.path().join("vault-link");
    let has_file_link = try_symlink(&outside.path().join("secret.txt"), &file_link, false);
    let has_dir_link = try_symlink(&outside.path().join("vault"), &dir_link, true);
    if !has_file_link && !has_dir_link {
        eprintln!("skipping: symlinks are not permitted in this environment");
        return;
    }

    let names: Vec<String> = list_directory(&root, "")
        .expect("list root")
        .into_iter()
        .map(|entry| entry.name)
        .collect();
    assert_eq!(names, vec!["inside.txt".to_owned()]);

    let results = search_files(&root, "secret", 10).expect("search");
    assert!(results.is_empty(), "{results:?}");

    if has_file_link {
        let read_error =
            read_text_file(&root, file_link.to_string_lossy().as_ref()).unwrap_err();
        assert!(
            read_error.contains("outside the included folder"),
            "{read_error}"
        );
    }
    if has_dir_link {
        let list_error =
            list_directory(&root, dir_link.to_string_lossy().as_ref()).unwrap_err();
        assert!(
            list_error.contains("outside the included folder"),
            "{list_error}"
        );
        let nested = dir_link.join("secret-nested.txt");
        let read_error = read_text_file(&root, nested.to_string_lossy().as_ref()).unwrap_err();
        assert!(
            read_error.contains("outside the included folder"),
            "{read_error}"
        );
    }
}

fn dir_entry_named(dir: &Path, name: &str) -> fs::DirEntry {
    fs::read_dir(dir)
        .expect("read fixture directory")
        .map(|item| item.expect("read fixture entry"))
        .find(|item| item.file_name() == std::ffi::OsStr::new(name))
        .expect("fixture entry exists")
}

#[test]
fn child_entry_path_keeps_plain_entries_without_canonicalizing_them() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "inside.txt", "inside");
    let root = dir.path().canonicalize().expect("canonical fixture root");
    let plain = dir_entry_named(&root, "inside.txt");
    assert_eq!(child_entry_path(&root, &plain), Some(plain.path()));
}

#[test]
fn child_entry_path_drops_links_that_escape_the_root() {
    let (dir, _root) = temp_root();
    let root = dir.path().canonicalize().expect("canonical fixture root");
    let outside = tempfile::tempdir().expect("create outside temp directory");
    add_file(outside.path(), "vault/secret.txt", "sneaky");
    let dir_link = root.join("vault-link");
    if !try_symlink(&outside.path().join("vault"), &dir_link, true) {
        eprintln!("skipping: links are not permitted in this environment");
        return;
    }
    let link = dir_entry_named(&root, "vault-link");
    assert_eq!(child_entry_path(&root, &link), None);
}
