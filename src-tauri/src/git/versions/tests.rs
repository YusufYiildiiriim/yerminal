use super::*;
use crate::git::test_support::{add_bytes, add_file, init_repo, stage_and_commit};
use crate::git::stage::stage_file;
use std::fs;

#[test]
fn unstaged_versions_pair_index_with_worktree() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base");
    add_file(dir.path(), "code.txt", "one\nTWO\n");
    stage_file(&path, "code.txt").unwrap();
    add_file(dir.path(), "code.txt", "worktree only\n");

    let versions = diff_versions(&path, "code.txt", false).expect("unstaged versions");
    assert_eq!(versions.original, "one\nTWO\n");
    assert_eq!(versions.modified, "worktree only\n");
    assert!(!versions.binary && !versions.too_large);
}

#[test]
fn staged_versions_pair_head_with_index() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base");
    add_file(dir.path(), "code.txt", "one\nTWO\n");
    stage_file(&path, "code.txt").unwrap();
    add_file(dir.path(), "code.txt", "worktree only\n");

    let versions = diff_versions(&path, "code.txt", true).expect("staged versions");
    assert_eq!(versions.original, "one\ntwo\n");
    assert_eq!(versions.modified, "one\nTWO\n");
}

#[test]
fn new_and_deleted_files_leave_the_missing_side_empty() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "gone.txt", "bye\n");
    stage_and_commit(&path, "gone.txt", "base");
    fs::remove_file(dir.path().join("gone.txt")).unwrap();
    let deleted = diff_versions(&path, "gone.txt", false).expect("deleted versions");
    assert_eq!(deleted.original, "bye\n");
    assert_eq!(deleted.modified, "");

    add_file(dir.path(), "fresh.txt", "new\n");
    let added = diff_versions(&path, "fresh.txt", false).expect("added versions");
    assert_eq!(added.original, "");
    assert_eq!(added.modified, "new\n");
}

#[test]
fn commit_versions_compare_the_commit_with_its_parent() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "first\n");
    let first = stage_and_commit(&path, "code.txt", "first");
    add_file(dir.path(), "code.txt", "second\n");
    let second = stage_and_commit(&path, "code.txt", "second");

    let changed = commit_file_versions(&path, &second, "code.txt").expect("commit versions");
    assert_eq!(changed.original, "first\n");
    assert_eq!(changed.modified, "second\n");
    let created = commit_file_versions(&path, &first, "code.txt").expect("root commit versions");
    assert_eq!(created.original, "");
    assert_eq!(created.modified, "first\n");
}

#[test]
fn binary_versions_are_flagged_and_invalid_paths_rejected() {
    let (dir, path) = init_repo();
    add_bytes(dir.path(), "data.bin", &[0, 1, 2, 3]);
    stage_and_commit(&path, "data.bin", "binary");
    add_bytes(dir.path(), "data.bin", &[0, 9, 9]);
    let versions = diff_versions(&path, "data.bin", false).expect("binary versions");
    assert!(versions.binary);
    assert!(versions.original.is_empty() && versions.modified.is_empty());

    assert!(diff_versions(&path, "../escape.txt", false).is_err());
    assert!(commit_file_versions(&path, "zzz", "data.bin").is_err());
}

fn make_file_symlink(target: &std::path::Path, link: &std::path::Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link)
    }
    #[cfg(windows)]
    {
        std::os::windows::fs::symlink_file(target, link)
    }
}

#[test]
fn unstaged_versions_refuse_symlinks_that_point_outside_the_repository() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "link.txt", "placeholder\n");
    stage_and_commit(&path, "link.txt", "base");
    fs::remove_file(dir.path().join("link.txt")).unwrap();
    let outside = tempfile::tempdir().expect("outside directory");
    let secret = outside.path().join("secret.txt");
    fs::write(&secret, "outside secret\n").unwrap();
    if let Err(error) = make_file_symlink(&secret, &dir.path().join("link.txt")) {
        eprintln!("symlink test skipped: cannot create symlink here ({error})");
        return;
    }

    let error = diff_versions(&path, "link.txt", false).unwrap_err();
    assert!(error.to_lowercase().contains("symbolic link"), "{error}");
    assert!(!error.contains("outside secret"));
}
