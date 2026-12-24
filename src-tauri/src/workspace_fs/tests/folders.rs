use super::*;
use std::sync::atomic::Ordering;

fn relative_paths(root: &str, query: &str, include: SearchInclude, limit: usize) -> Vec<String> {
    let base = Path::new(root).canonicalize().expect("canonical fixture root");
    let base = base.to_string_lossy().trim_start_matches(r"\\?\").to_owned();
    search_entries(root, query, include, limit)
        .expect("search fixture root")
        .into_iter()
        .map(|entry| {
            entry
                .path
                .trim_start_matches(r"\\?\")
                .trim_start_matches(&base)
                .replace('\\', "/")
                .trim_start_matches('/')
                .to_owned()
        })
        .collect()
}

fn folders(root: &str, query: &str) -> Vec<String> {
    relative_paths(root, query, SearchInclude::Folders, 10)
}

#[test]
fn folders_match_by_name_and_by_path_with_either_separator() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "src/Features/Editor/view.ts", "x");
    add_file(dir.path(), "docs/editor-notes/readme.md", "x");

    assert_eq!(folders(&root, "EDITOR"), ["src/Features/Editor", "docs/editor-notes"]);
    for query in ["features/edi", r"features\edi", "src/features/editor/", r"Src\Features\Editor\"] {
        assert_eq!(folders(&root, query), ["src/Features/Editor"], "query {query}");
    }
    assert!(folders(&root, "/").is_empty(), "a lone separator must not list every folder");
    assert!(folders(&root, "  ").is_empty());
}

#[test]
fn folder_results_are_marked_as_folders_and_exclude_the_root() {
    let (dir, _root) = temp_root();
    fs::create_dir_all(dir.path().join("needle-root/needle.d")).expect("create fixture folders");
    let root = dir.path().join("needle-root").to_string_lossy().into_owned();

    let results = search_entries(&root, "needle", SearchInclude::Folders, 10).expect("search folders");
    assert_eq!(results.len(), 1, "only the empty child folder should match: {results:?}");
    assert_eq!(results[0].name, "needle.d");
    assert!(results[0].is_dir);
    assert_eq!(results[0].size, None);
    assert_eq!(results[0].extension, None);
}

#[test]
fn ignored_folders_and_their_children_are_not_found() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "node_modules/widget/index.js", "x");
    add_file(dir.path(), "target/widget/out.txt", "x");
    add_file(dir.path(), "src/widget/index.ts", "x");

    assert_eq!(folders(&root, "widget"), ["src/widget"]);
    assert!(folders(&root, "node_modules").is_empty());
}

#[test]
fn file_search_still_returns_only_files() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "config/config.json", "x");

    let results = search_files(&root, "config", 10).expect("search files");
    assert_eq!(results.len(), 1);
    assert!(!results[0].is_dir);
    assert_eq!(results[0].name, "config.json");
}

#[test]
fn the_limit_applies_to_each_kind_so_folders_do_not_push_files_out() {
    let (dir, root) = temp_root();
    for index in 0..5 {
        add_file(dir.path(), &format!("item-{index}/item-{index}.txt"), "x");
    }

    assert_eq!(
        relative_paths(&root, "item", SearchInclude::All, 2),
        ["item-0", "item-1", "item-0/item-0.txt", "item-1/item-1.txt"]
    );
    assert_eq!(relative_paths(&root, "item", SearchInclude::Folders, 3).len(), 3);
}

#[test]
fn created_renamed_and_removed_folders_follow_change_batches() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "a.txt", "a");
    let base = dir.path().canonicalize().expect("canonical fixture root");
    let root = base.to_string_lossy().into_owned();
    let changed = |relative: &str| base.join(relative).to_string_lossy().into_owned();
    assert!(folders(&root, "fresh").is_empty());

    fs::create_dir_all(base.join("fresh/inner")).expect("create folders");
    record_changed_paths(&[changed("fresh")]);
    assert_eq!(folders(&root, "fresh"), ["fresh", "fresh/inner"]);

    fs::rename(base.join("fresh"), base.join("renamed")).expect("rename folder");
    record_changed_paths(&[changed("fresh"), changed("renamed")]);
    assert!(folders(&root, "fresh").is_empty(), "old folder name is still indexed");
    assert_eq!(folders(&root, "inner"), ["renamed/inner"]);

    fs::remove_dir_all(base.join("renamed")).expect("remove folder");
    record_changed_paths(&[changed("renamed")]);
    assert!(folders(&root, "renamed").is_empty(), "removed folder is still indexed");

    let builds = index_handle(&root).expect("index handle").full_builds.load(Ordering::SeqCst);
    assert_eq!(builds, 1, "folder changes must be applied incrementally");
}
