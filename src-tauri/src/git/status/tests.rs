use super::*;
use crate::git::test_support::{add_file, assert_change, init_repo, stage_and_commit};
use crate::git::diff::diff;
use crate::git::stage::stage_file;
use std::fs;

#[test]
fn status_classifies_untracked_modified_and_deleted_changes() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "tracked.txt", "one\n");
    add_file(dir.path(), "remove_me.txt", "bye\n");
    stage_and_commit(&path, "tracked.txt", "add tracked");
    stage_and_commit(&path, "remove_me.txt", "add remove me");

    add_file(dir.path(), "fresh.txt", "new\n");
    assert_change(
        &status(&path).unwrap(),
        "fresh.txt",
        "untracked",
        false,
        true,
    );

    add_file(dir.path(), "tracked.txt", "one\ntwo\n");
    assert_change(
        &status(&path).unwrap(),
        "tracked.txt",
        "modified",
        false,
        true,
    );

    stage_file(&path, "tracked.txt").expect("stage modification");
    assert_change(
        &status(&path).unwrap(),
        "tracked.txt",
        "modified",
        true,
        false,
    );

    fs::remove_file(dir.path().join("remove_me.txt")).expect("delete fixture file");
    assert_change(
        &status(&path).unwrap(),
        "remove_me.txt",
        "deleted",
        false,
        true,
    );
}

#[test]
fn status_reports_newly_staged_files_as_added() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "new.txt", "hello\n");
    stage_file(&path, "new.txt").expect("stage new file");

    assert_change(&status(&path).unwrap(), "new.txt", "added", true, false);

    let _ = dir;
}

#[test]
fn status_reports_the_new_path_of_staged_renames() {
    let (dir, path) = init_repo();
    let content = "line one\nline two\nline three\nline four\n";
    add_file(dir.path(), "old.txt", content);
    stage_and_commit(&path, "old.txt", "add old");

    fs::rename(dir.path().join("old.txt"), dir.path().join("new.txt"))
        .expect("rename fixture file");
    let unstaged = status(&path).unwrap();
    assert_change(&unstaged, "new.txt", "renamed", false, true);

    stage_file(&path, "old.txt").expect("stage removal of old path");
    stage_file(&path, "new.txt").expect("stage new path");

    let changes = status(&path).unwrap();
    assert_change(&changes, "new.txt", "renamed", true, false);
    assert!(
        changes.iter().all(|change| change.path != "old.txt"),
        "{changes:?}"
    );
    let patch = diff(&path, "new.txt", true).expect("staged rename diff");
    assert!(patch.contains("new.txt"), "{patch}");
}

#[test]
fn status_is_sorted_and_clean_repositories_are_empty() {
    let (dir, path) = init_repo();
    assert!(status(&path).expect("clean status").is_empty());

    add_file(dir.path(), "zeta.txt", "z");
    add_file(dir.path(), "alpha.txt", "a");
    let changes = status(&path).expect("status");
    let paths: Vec<&str> = changes.iter().map(|change| change.path.as_str()).collect();
    assert_eq!(paths, vec!["alpha.txt", "zeta.txt"]);
}
