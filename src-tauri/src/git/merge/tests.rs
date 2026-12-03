use super::*;
use crate::git::test_support::{
    add_file,
    conflicting_branches,
    head_branch,
    init_repo,
    parent_count,
    stage_and_commit,
};
use crate::git::branches::{checkout_branch, create_branch};
use crate::git::repository::repository_info;
use crate::git::stage::{stage_file, unstage_file};
use crate::git::status::status;
use std::fs;

#[test]
fn merge_fast_forwards_and_reports_up_to_date() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "feature", None, true).unwrap();
    add_file(dir.path(), "b.txt", "new\n");
    stage_and_commit(&root, "b.txt", "feature work");
    checkout_branch(&root, &base).unwrap();

    let outcome = merge_branch(&root, "feature").expect("merge");
    assert_eq!(outcome.result, "fastForward");
    assert!(dir.path().join("b.txt").exists());
    assert_eq!(parent_count(&root), 1);
    assert_eq!(merge_branch(&root, "feature").unwrap().result, "upToDate");
}

#[test]
fn merge_of_independent_changes_creates_a_two_parent_commit() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "feature", None, true).unwrap();
    add_file(dir.path(), "feature.txt", "f\n");
    stage_and_commit(&root, "feature.txt", "feature work");
    checkout_branch(&root, &base).unwrap();
    add_file(dir.path(), "base.txt", "b\n");
    stage_and_commit(&root, "base.txt", "base work");

    let outcome = merge_branch(&root, "feature").expect("merge");
    assert_eq!(outcome.result, "merged");
    assert_eq!(parent_count(&root), 2);
    assert!(dir.path().join("feature.txt").exists() && dir.path().join("base.txt").exists());
    assert_eq!(repository_info(&root).unwrap().state, "clean");
    assert!(status(&root).unwrap().is_empty());
}

#[test]
fn merge_abort_restores_the_branch_before_the_merge() {
    let (dir, root, _base) = conflicting_branches();
    merge_branch(&root, "other").unwrap();
    merge_abort(&root).expect("abort");
    assert_eq!(repository_info(&root).unwrap().state, "clean");
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "from base\n");
    assert!(status(&root).unwrap().is_empty());
    assert!(merge_abort(&root).unwrap_err().contains("no merge"));
}

#[test]
fn merge_refuses_with_staged_changes_or_an_unknown_branch() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    add_file(dir.path(), "b.txt", "staged\n");
    stage_file(&root, "b.txt").unwrap();
    assert!(merge_branch(&root, "main").unwrap_err().contains("staged"));
    unstage_file(&root, "b.txt").unwrap();
    assert!(merge_branch(&root, "missing").unwrap_err().contains("not found"));
}
