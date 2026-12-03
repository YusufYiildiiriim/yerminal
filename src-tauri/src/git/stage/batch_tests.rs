use super::*;
use crate::git::commit::commit_staged;
use crate::git::status::status;
use crate::git::test_support::{absolute_fixture_path, add_file, assert_change, init_repo, stage_and_commit};
use std::fs;
use std::time::Instant;

fn paths(list: &[&str]) -> Vec<String> {
    list.iter().map(|path| (*path).to_owned()).collect()
}

fn snapshot(path: &str) -> String {
    format!("{:?}", status(path).expect("status"))
}

#[test]
fn stage_paths_stages_new_modified_and_deleted_files_in_one_call() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "modified.txt", "old\n");
    add_file(dir.path(), "deleted.txt", "gone\n");
    stage_and_commit(&path, "modified.txt", "add modified");
    stage_and_commit(&path, "deleted.txt", "add deleted");

    add_file(dir.path(), "modified.txt", "new\n");
    fs::remove_file(dir.path().join("deleted.txt")).expect("delete fixture file");
    add_file(dir.path(), "added.txt", "fresh\n");

    stage_paths(&path, &paths(&["modified.txt", "deleted.txt", "added.txt"])).expect("batch stage");

    let changes = status(&path).expect("status");
    assert_change(&changes, "modified.txt", "modified", true, false);
    assert_change(&changes, "deleted.txt", "deleted", true, false);
    assert_change(&changes, "added.txt", "added", true, false);
}

#[test]
fn stage_paths_rejects_the_whole_batch_when_one_path_is_invalid() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "good.txt", "ok\n");
    add_file(dir.path(), "subdir/inner.txt", "inner\n");
    let before = snapshot(&path);

    for invalid in ["sub/../good.txt", absolute_fixture_path(), "", ".git/config", "GIT~1/config"] {
        let error = stage_paths(&path, &paths(&["good.txt", invalid])).unwrap_err();
        assert!(
            error.contains("Invalid repository-relative file path")
                || error.contains("Git metadata files cannot be changed"),
            "{invalid}: {error}"
        );
        assert_eq!(snapshot(&path), before, "index changed after refusing {invalid:?}");
    }

    let directory_error = stage_paths(&path, &paths(&["good.txt", "subdir"])).unwrap_err();
    assert!(directory_error.contains("Only individual files"), "{directory_error}");
    assert_eq!(snapshot(&path), before);

    let missing_error = stage_paths(&path, &paths(&["good.txt", "missing.txt"])).unwrap_err();
    assert!(missing_error.contains("File no longer exists"), "{missing_error}");
    assert_eq!(snapshot(&path), before);

    assert_change(&status(&path).expect("status"), "good.txt", "untracked", false, true);
    let _ = dir;
}

#[test]
fn unstage_paths_unstages_new_files_on_an_unborn_branch() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    add_file(dir.path(), "b.txt", "b\n");
    stage_paths(&path, &paths(&["a.txt", "b.txt"])).expect("batch stage");
    assert_change(&status(&path).expect("status"), "a.txt", "added", true, false);

    unstage_paths(&path, &paths(&["a.txt", "b.txt"])).expect("batch unstage");

    let changes = status(&path).expect("status");
    assert_change(&changes, "a.txt", "untracked", false, true);
    assert_change(&changes, "b.txt", "untracked", false, true);
    let _ = dir;
}

#[test]
fn unstage_paths_restores_modified_and_deleted_entries_from_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "modified.txt", "v1\n");
    add_file(dir.path(), "deleted.txt", "gone\n");
    add_file(dir.path(), "kept.txt", "kept\n");
    stage_and_commit(&path, "modified.txt", "add modified");
    stage_and_commit(&path, "deleted.txt", "add deleted");
    stage_and_commit(&path, "kept.txt", "add kept");

    add_file(dir.path(), "modified.txt", "v2\n");
    fs::remove_file(dir.path().join("deleted.txt")).expect("delete fixture file");
    add_file(dir.path(), "kept.txt", "kept v2\n");
    stage_paths(&path, &paths(&["modified.txt", "deleted.txt", "kept.txt"])).expect("batch stage");
    assert_change(&status(&path).expect("status"), "deleted.txt", "deleted", true, false);

    unstage_paths(&path, &paths(&["modified.txt", "deleted.txt", "kept.txt"])).expect("batch unstage");

    let changes = status(&path).expect("status");
    assert_change(&changes, "modified.txt", "modified", false, true);
    assert_change(&changes, "deleted.txt", "deleted", false, true);
    assert_change(&changes, "kept.txt", "modified", false, true);
    let _ = dir;
}

#[test]
fn unstage_paths_rejects_the_whole_batch_when_one_path_is_invalid() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "good.txt", "ok\n");
    stage_paths(&path, &paths(&["good.txt"])).expect("stage good file");
    let before = snapshot(&path);

    let error = unstage_paths(&path, &paths(&["good.txt", "../escape.txt"])).unwrap_err();
    assert!(error.contains("Invalid repository-relative file path"), "{error}");
    assert_eq!(snapshot(&path), before);

    let error = unstage_paths(&path, &paths(&["good.txt", ".git/HEAD"])).unwrap_err();
    assert!(error.contains("Git metadata files cannot be changed"), "{error}");
    assert_eq!(snapshot(&path), before);
    let _ = dir;
}

#[test]
fn batch_paths_handle_five_hundred_files_with_and_without_head() {
    let (dir, path) = init_repo();
    let names: Vec<String> = (0..500).map(|index| format!("dir{}/file{index}.txt", index % 7)).collect();
    for name in &names {
        add_file(dir.path(), name, "first\n");
    }
    stage_paths(&path, &names).expect("stage 500 new files");
    let changes = status(&path).expect("status");
    assert_eq!(changes.iter().filter(|change| change.kind == "added" && change.staged).count(), 500);

    commit_staged(&path, "add 500 files").expect("commit batch");
    for name in &names {
        add_file(dir.path(), name, "second\n");
    }
    stage_paths(&path, &names).expect("stage 500 modified files");
    let changes = status(&path).expect("status");
    assert_eq!(changes.iter().filter(|change| change.kind == "modified" && change.staged).count(), 500);

    unstage_paths(&path, &names).expect("unstage 500 files");
    let changes = status(&path).expect("status");
    assert_eq!(changes.iter().filter(|change| change.kind == "modified" && change.unstaged).count(), 500);
    assert_eq!(changes.iter().filter(|change| change.staged).count(), 0);
    let _ = dir;
}

#[test]
fn batch_stage_timing_against_single_calls() {
    let (dir, path) = init_repo();
    let names: Vec<String> = (0..500).map(|index| format!("timed/file{index}.txt")).collect();
    for name in &names {
        add_file(dir.path(), name, "timing\n");
    }

    let started = Instant::now();
    for name in &names {
        stage_file(&path, name).expect("single stage");
    }
    let single = started.elapsed();
    unstage_paths(&path, &names).expect("reset with one batch");

    let started = Instant::now();
    stage_paths(&path, &names).expect("batch stage");
    let batch = started.elapsed();

    eprintln!("TIMING stage 500 files: 500 single calls {single:?}, one batch call {batch:?}");
    let changes = status(&path).expect("status");
    assert_eq!(changes.iter().filter(|change| change.staged).count(), 500);
    let _ = dir;
}
