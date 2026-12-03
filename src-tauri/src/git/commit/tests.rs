use super::*;
use crate::git::test_support::{add_file, init_repo, stage_and_commit};
use crate::git::history::history;
use crate::git::repository::repository_info;
use crate::git::stage::stage_file;
use std::fs;

#[test]
fn commit_staged_creates_history_with_message() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "content\n");

    let oid = stage_and_commit(&path, "file.txt", "test commit message");

    assert_eq!(oid.len(), 40);
    assert!(oid.chars().all(|character| character.is_ascii_hexdigit()));

    let commits = history(&path, None, 0, 10).expect("history");
    assert_eq!(commits.len(), 1);
    assert_eq!(commits[0].id, oid);
    assert_eq!(commits[0].message, "test commit message");
    assert_eq!(commits[0].author, "Yerminal Test");
    assert!(commits[0].parents.is_empty());

    assert!(dir.path().join(".git").exists());
}

#[test]
fn commit_staged_rejects_empty_messages_and_missing_staged_changes() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "untracked.txt", "not staged\n");

    let empty_error = commit_staged(&path, "").unwrap_err();
    assert!(empty_error.contains("commit message"), "{empty_error}");

    let blank_error = commit_staged(&path, "   ").unwrap_err();
    assert!(blank_error.contains("commit message"), "{blank_error}");

    let no_change_error = commit_staged(&path, "nothing staged").unwrap_err();
    assert!(
        no_change_error.contains("There are no staged changes to commit"),
        "{no_change_error}"
    );

    let _ = dir;
}

#[test]
fn commit_staged_on_an_unborn_branch_depends_on_the_index() {
    let (dir, path) = init_repo();
    let empty_error = commit_staged(&path, "first commit").unwrap_err();
    assert!(
        empty_error.contains("There are no staged changes to commit"),
        "{empty_error}"
    );

    add_file(dir.path(), "first.txt", "first\n");
    stage_file(&path, "first.txt").expect("stage first file");
    commit_staged(&path, "first commit").expect("staged file commits on unborn branch");
    assert_eq!(history(&path, None, 0, 10).expect("history").len(), 1);
}

#[test]
fn commit_staged_rejects_oversized_messages() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "content\n");
    stage_file(&path, "file.txt").expect("stage file");

    let error = commit_staged(&path, &"m".repeat(64 * 1024 + 1)).unwrap_err();
    assert!(error.contains("at most 64 KiB"), "{error}");
    // Surrounding whitespace does not count towards the limit.
    let padded = format!("  {}  \n", "m".repeat(64 * 1024));
    commit_staged(&path, &padded).expect("message at the limit");
}

#[test]
fn commit_staged_trims_the_message() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "content\n");
    let oid = stage_and_commit(&path, "file.txt", "\n  subject line\n\nbody text  \n\n");

    let repo = git2::Repository::open(dir.path()).unwrap();
    let commit = repo.find_commit(git2::Oid::from_str(&oid).unwrap()).unwrap();
    assert_eq!(commit.message(), Some("subject line\n\nbody text"));
}

#[test]
fn commit_staged_rejects_commits_during_other_operations() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "one\n");
    let base = stage_and_commit(&path, "file.txt", "base");
    add_file(dir.path(), "file.txt", "two\n");
    stage_file(&path, "file.txt").expect("stage change");
    fs::write(dir.path().join(".git/CHERRY_PICK_HEAD"), format!("{base}\n"))
        .expect("simulate cherry-pick in progress");

    assert_eq!(
        repository_info(&path).unwrap().state,
        "cherry-pick in progress"
    );
    let error = commit_staged(&path, "during merge").unwrap_err();
    assert!(error.contains("Finish the current Git operation"), "{error}");
    assert_eq!(history(&path, None, 0, 10).unwrap().len(), 1);
}

#[test]
fn commit_staged_rejects_when_nothing_is_staged_after_a_commit() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "one\n");
    stage_and_commit(&path, "file.txt", "base");

    let clean = commit_staged(&path, "nothing").unwrap_err();
    assert!(clean.contains("no staged changes"), "{clean}");

    add_file(dir.path(), "file.txt", "two\n");
    let unstaged_only = commit_staged(&path, "worktree only").unwrap_err();
    assert!(unstaged_only.contains("no staged changes"), "{unstaged_only}");
    assert_eq!(history(&path, None, 0, 10).unwrap().len(), 1);
}
