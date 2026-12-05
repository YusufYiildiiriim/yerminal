use super::*;
use std::sync::atomic::Ordering;

#[test]
fn search_index_follows_created_and_removed_files_from_change_batches() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "a.txt", "a");
    let base = dir.path().canonicalize().expect("canonical fixture root");
    let root = base.to_string_lossy().into_owned();
    let names = |query: &str| -> Vec<String> {
        search_files(&root, query, 10)
            .expect("search fixture root")
            .into_iter()
            .map(|entry| entry.name)
            .collect()
    };
    assert_eq!(names("a.txt"), vec!["a.txt".to_owned()]);
    let builds = || index_handle(&root).expect("index handle").full_builds.load(Ordering::SeqCst);
    assert_eq!(builds(), 1, "first search should build the index once");

    add_file(&base, "b.txt", "b");
    fs::remove_file(base.join("a.txt")).expect("remove fixture file");
    record_changed_paths(&[
        base.join("b.txt").to_string_lossy().into_owned(),
        base.join("a.txt").to_string_lossy().into_owned(),
    ]);

    assert_eq!(names("b.txt"), vec!["b.txt".to_owned()]);
    assert!(names("a.txt").is_empty(), "removed file is still indexed");
    assert_eq!(builds(), 1, "change batches must be applied incrementally, not by rebuilding");
}

#[test]
fn a_superseded_search_keeps_the_index_and_its_pending_changes() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "a.txt", "a");
    let base = dir.path().canonicalize().expect("canonical fixture root");
    let root = base.to_string_lossy().into_owned();
    search_files(&root, "a", 10).expect("build index");
    let builds = || index_handle(&root).expect("index handle").full_builds.load(Ordering::SeqCst);
    let before = builds();

    let older = begin_search(&root).expect("begin older search");
    begin_search(&root).expect("begin newer search");
    add_file(&base, "c.txt", "c");
    record_changed_paths(&[base.join("c.txt").to_string_lossy().into_owned()]);
    let superseded = search_with_ticket(&older, "c", 10).unwrap_err();
    assert!(superseded.contains("superseded"), "{superseded}");

    let results = search_files(&root, "c.txt", 10).expect("search after supersession");
    assert_eq!(results.len(), 1, "pending change was lost");
    assert_eq!(builds(), before, "a superseded search forced a full rebuild");
}

#[test]
fn indexed_roots_stay_within_the_lru_bound() {
    for _ in 0..(MAX_INDEXED_ROOTS + 2) {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "a.txt", "a");
        search_files(&dir.path().to_string_lossy(), "a", 10).expect("search fixture root");
        assert!(
            indexed_root_count() <= MAX_INDEXED_ROOTS,
            "index keeps {} roots, bound is {MAX_INDEXED_ROOTS}",
            indexed_root_count()
        );
    }
}

#[test]
fn a_newer_search_on_the_same_root_supersedes_the_older_one() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "a.txt", "a");
    let root = dir.path().to_string_lossy().into_owned();
    let older = begin_search(&root).expect("begin older search");
    let newer = begin_search(&root).expect("begin newer search");

    let superseded = search_with_ticket(&older, "a", 10).unwrap_err();
    assert!(superseded.contains("superseded"), "{superseded}");
    let results = search_with_ticket(&newer, "a", 10).expect("newer search runs");
    assert_eq!(results.len(), 1);
}

#[test]
fn a_newer_search_still_wins_after_its_root_is_evicted() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "a.txt", "a");
    let root = dir.path().to_string_lossy().into_owned();
    let older = begin_search(&root).expect("begin older search");
    let newer = begin_search(&root).expect("begin newer search");
    for _ in 0..MAX_INDEXED_ROOTS {
        let (other, _keep) = temp_root();
        add_file(other.path(), "b.txt", "b");
        search_files(&other.path().to_string_lossy(), "b", 10).expect("search other root");
    }

    let results = search_with_ticket(&newer, "a", 10).expect("newest search runs after eviction");
    assert_eq!(results.len(), 1);
    let superseded = search_with_ticket(&older, "a", 10).unwrap_err();
    assert!(superseded.contains("superseded"), "{superseded}");
}

#[test]
#[ignore = "benchmark: set QUICK_OPEN_BENCH_ROOT and run with --ignored --nocapture"]
fn bench_search_files_on_a_large_folder() {
    let Ok(root) = std::env::var("QUICK_OPEN_BENCH_ROOT") else {
        return;
    };
    for query in ["mod", "index", "readme", "wkspc"] {
        let started = std::time::Instant::now();
        let results = search_files(&root, query, 100).expect("search large folder");
        eprintln!(
            "BENCH query={query} results={} ms={}",
            results.len(),
            started.elapsed().as_millis()
        );
    }
}

#[test]
fn change_batch_through_a_link_leaving_the_root_adds_nothing() {
    let (dir, _root) = temp_root();
    add_file(dir.path(), "inside.txt", "inside");
    let outside = tempfile::tempdir().expect("create outside temp directory");
    add_file(outside.path(), "secret.txt", "sneaky");
    let base = dir.path().canonicalize().expect("canonical fixture root");
    let root = base.to_string_lossy().into_owned();
    if !try_symlink(outside.path(), &base.join("vault-link"), true) {
        eprintln!("skipping: links are not permitted in this environment");
        return;
    }
    assert_eq!(search_files(&root, "inside", 10).expect("build index").len(), 1);

    record_changed_paths(&[
        base.join("vault-link").to_string_lossy().into_owned(),
        base.join("vault-link").join("secret.txt").to_string_lossy().into_owned(),
    ]);

    let results = search_files(&root, "secret", 10).expect("search after change batch");
    assert!(results.is_empty(), "entries behind a link that leaves the root were indexed: {results:?}");
}

#[test]
fn in_root_link_changes_keep_one_entry_per_file() {
    let (dir, _root) = temp_root();
    let base = dir.path().canonicalize().expect("canonical fixture root");
    let root = base.to_string_lossy().into_owned();
    add_file(&base, "real/f.txt", "x");
    if !try_symlink(&base.join("real"), &base.join("data"), true) {
        eprintln!("skipping: links are not permitted in this environment");
        return;
    }
    let through_link = base.join("data").join("f.txt").to_string_lossy().into_owned();
    assert_eq!(search_files(&root, "f.txt", 10).expect("build index").len(), 1);

    // A change reported through the in-root link must not duplicate the file.
    record_changed_paths(&[through_link.clone()]);
    assert_eq!(
        search_files(&root, "f.txt", 10).expect("search after change").len(),
        1,
        "change through an in-root link duplicated the file"
    );

    // Deleting the file through the link must remove its entry.
    fs::remove_file(base.join("real").join("f.txt")).expect("remove fixture file");
    record_changed_paths(&[through_link]);
    assert!(
        search_files(&root, "f.txt", 10).expect("search after delete").is_empty(),
        "deleted file is still indexed through the link"
    );
}
