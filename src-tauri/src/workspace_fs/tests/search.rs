use super::*;

#[test]
fn search_files_ranks_exact_prefix_contains_and_path_matches() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "report", "exact");
    add_file(dir.path(), "report2024.md", "prefix");
    add_file(dir.path(), "my_report_final.txt", "contains");
    add_file(dir.path(), "reports_old/summary.txt", "path");

    let results = search_files(&root, "REPORT", 10).expect("search files");

    let names: Vec<&str> = results.iter().map(|entry| entry.name.as_str()).collect();
    assert_eq!(
        names,
        vec![
            "report",
            "report2024.md",
            "my_report_final.txt",
            "summary.txt"
        ]
    );
    let top = &results[0];
    assert_eq!(top.extension, None);
    assert!(!top.is_dir);
    assert!(top.size.is_some());
}

#[test]
fn search_files_treats_backslashes_as_slashes() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "sub/note.md", "content");

    let results = search_files(&root, "sub\\note.md", 10).expect("search files");

    assert_eq!(results.len(), 1);
    assert_eq!(results[0].name, "note.md");
    assert_eq!(results[0].extension.as_deref(), Some("md"));
}

#[test]
fn search_files_empty_query_returns_no_results() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "anything.txt", "x");

    assert!(search_files(&root, "", 10).expect("empty query").is_empty());
    assert!(search_files(&root, "   \t", 10)
        .expect("blank query")
        .is_empty());
}

#[test]
fn search_files_skips_ignored_directories() {
    let (dir, root) = temp_root();
    let ignored = [
        ".git",
        "node_modules",
        "target",
        "dist",
        "build",
        "coverage",
        ".next",
        ".turbo",
        ".venv",
        "venv",
    ];
    for name in ignored {
        add_file(dir.path(), &format!("{name}/ignored_marker.log"), "x");
    }

    let results = search_files(&root, "ignored_marker", 10).expect("search files");

    assert!(results.is_empty(), "unexpected results: {results:?}");
}

#[test]
fn search_files_clamps_limit() {
    let (dir, root) = temp_root();
    for index in 1..=3 {
        add_file(dir.path(), &format!("item{index}.txt"), "x");
    }

    assert_eq!(search_files(&root, "item", 0).expect("limit zero").len(), 1);
    let limited = search_files(&root, "item", 2).expect("limit two");
    assert_eq!(limited.len(), 2);
    assert_eq!(limited[0].name, "item1.txt");
    assert_eq!(limited[0].extension.as_deref(), Some("txt"));
    assert_eq!(
        search_files(&root, "item", 1000)
            .expect("limit large")
            .len(),
        3
    );
}

#[test]
fn search_files_rejects_missing_root() {
    let error = search_files("does-not-exist-root-yerminal", "item", 10).unwrap_err();
    assert!(error.contains("Cannot open workspace folder"), "{error}");
}
