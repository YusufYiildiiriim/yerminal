use super::*;
use crate::git::test_support::{
    BRACKET_PATH,
    GLOB_TWIN_PATH,
    absolute_fixture_path,
    add_bytes,
    add_file,
    commit_bracket_fixture,
    init_repo,
    stage_and_commit,
};
use crate::git::commit::commit_staged;
use crate::git::stage::stage_file;
use std::fs;

#[test]
fn commit_file_diff_over_the_preview_limit_is_too_large() {
    let (dir, path) = init_repo();
    add_bytes(
        dir.path(),
        "big.txt",
        "a".repeat(crate::workspace_fs::MAX_PREVIEW_BYTES as usize + 1).as_bytes(),
    );
    stage_file(&path, "big.txt").expect("stage big");
    let commit_id = commit_staged(&path, "add big file").expect("commit");

    let error = commit_file_diff(&path, &commit_id, "big.txt").unwrap_err();
    assert!(error.contains("too large to preview"), "{error}");
}

#[test]
fn commit_file_diff_treats_bracket_paths_literally() {
    let (dir, path) = commit_bracket_fixture();
    add_file(dir.path(), BRACKET_PATH, "bracket v2\n");
    add_file(dir.path(), GLOB_TWIN_PATH, "twin v2\n");
    stage_file(&path, BRACKET_PATH).expect("stage bracket path");
    stage_file(&path, GLOB_TWIN_PATH).expect("stage twin path");
    let commit_id = commit_staged(&path, "edit routes").expect("commit");

    let patch = commit_file_diff(&path, &commit_id, BRACKET_PATH).expect("commit diff");
    assert!(patch.contains("bracket v2"), "{patch}");
    assert!(!patch.contains("twin"), "{patch}");
}

#[test]
fn commit_files_maps_kinds_and_sorts_paths() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "beta.txt", "old\n");
    add_file(dir.path(), "gamma.txt", "same\n");
    stage_and_commit(&path, "beta.txt", "add beta");
    stage_and_commit(&path, "gamma.txt", "add gamma");

    add_file(dir.path(), "alpha.txt", "new\n");
    fs::remove_file(dir.path().join("beta.txt")).expect("delete fixture file");
    add_file(dir.path(), "gamma.txt", "changed\n");
    stage_file(&path, "alpha.txt").expect("stage addition");
    stage_file(&path, "beta.txt").expect("stage deletion");
    stage_file(&path, "gamma.txt").expect("stage modification");
    let commit_id = commit_staged(&path, "mixed changes").expect("commit");

    let files = commit_files(&path, &commit_id).expect("commit files");
    let pairs: Vec<(String, String)> = files
        .iter()
        .map(|file| (file.path.clone(), file.kind.clone()))
        .collect();
    assert_eq!(
        pairs,
        vec![
            ("alpha.txt".to_owned(), "added".to_owned()),
            ("beta.txt".to_owned(), "deleted".to_owned()),
            ("gamma.txt".to_owned(), "modified".to_owned()),
        ]
    );

    let _ = dir;
}

#[test]
fn commit_files_reports_root_commit_files_as_added() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "b.txt", "b\n");
    add_file(dir.path(), "nested/a.txt", "a\n");
    stage_file(&path, "b.txt").expect("stage b");
    stage_file(&path, "nested/a.txt").expect("stage nested a");
    let commit_id = commit_staged(&path, "root").expect("root commit");

    let files = commit_files(&path, &commit_id).expect("commit files");
    let pairs: Vec<(&str, &str)> = files
        .iter()
        .map(|file| (file.path.as_str(), file.kind.as_str()))
        .collect();
    assert_eq!(pairs, vec![("b.txt", "added"), ("nested/a.txt", "added")]);
}

#[test]
fn commit_files_rejects_invalid_commit_ids() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    stage_and_commit(&path, "a.txt", "initial");

    let malformed = commit_files(&path, "not-a-hash").unwrap_err();
    assert!(malformed.contains("Invalid commit ID"), "{malformed}");

    let unknown = commit_files(&path, &"0".repeat(40)).unwrap_err();
    assert!(unknown.contains("Could not read commit"), "{unknown}");

    let _ = dir;
}

#[test]
fn commit_file_diff_returns_a_patch_for_the_changed_file() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base commit");

    add_file(dir.path(), "code.txt", "one\nTWO\n");
    stage_file(&path, "code.txt").expect("stage modification");
    let commit_id = commit_staged(&path, "edit code").expect("commit");

    let patch = commit_file_diff(&path, &commit_id, "code.txt").expect("commit file diff");

    assert!(
        patch.contains("diff --git a/code.txt b/code.txt"),
        "{patch}"
    );
    assert!(patch.contains("@@"), "{patch}");
    assert!(patch.contains("TWO"), "new line missing:\n{patch}");
    assert!(patch.contains("two"), "old line missing:\n{patch}");

    let _ = dir;
}

#[test]
fn commit_file_diff_rejects_invalid_paths_and_commits() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base commit");

    for invalid in ["", "x/../code.txt", absolute_fixture_path()] {
        let error = commit_file_diff(&path, "aaaaaaaa", invalid).unwrap_err();
        assert!(
            error.contains("Invalid repository-relative file path"),
            "{invalid}: {error}"
        );
    }

    let malformed = commit_file_diff(&path, "zzz", "code.txt").unwrap_err();
    assert!(malformed.contains("Invalid commit ID"), "{malformed}");

    let _ = dir;
}

#[test]
fn commit_file_content_reads_files_added_in_the_commit() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "hello.txt", "hello world\n");

    let commit_id = stage_and_commit(&path, "hello.txt", "add hello");
    let content = commit_file_content(&path, &commit_id, "hello.txt").expect("commit content");

    assert_eq!(content.content, "hello world\n");
    let short_id = &commit_id[..8];
    assert_eq!(content.source_label, format!("Commit {short_id} snapshot"));

    let _ = dir;
}

#[test]
fn commit_file_content_falls_back_to_parent_for_deleted_files() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "gone.txt", "kept from parent\n");
    stage_and_commit(&path, "gone.txt", "add gone");

    fs::remove_file(dir.path().join("gone.txt")).expect("delete fixture file");
    stage_file(&path, "gone.txt").expect("stage deletion");
    let commit_id = commit_staged(&path, "delete gone").expect("commit");

    let content = commit_file_content(&path, &commit_id, "gone.txt").expect("parent content");
    assert_eq!(content.content, "kept from parent\n");
    assert!(
        content.source_label.contains("deleted in commit"),
        "{content:?}"
    );

    let missing = commit_file_content(&path, &commit_id, "never.txt").unwrap_err();
    assert!(
        missing.contains("does not exist in this commit or its parent"),
        "{missing}"
    );

    let _ = dir;
}

#[test]
fn commit_file_content_rejects_binary_non_utf8_and_large_blobs() {
    let (dir, path) = init_repo();
    add_bytes(dir.path(), "binary.txt", b"text\0more");
    add_bytes(dir.path(), "not_utf8.txt", &[b'x', 0xC3, 0x28, b'y']);
    add_bytes(
        dir.path(),
        "big.txt",
        "a".repeat(crate::workspace_fs::MAX_PREVIEW_BYTES as usize + 1)
            .as_bytes(),
    );
    stage_file(&path, "binary.txt").expect("stage binary");
    stage_file(&path, "not_utf8.txt").expect("stage non-utf8");
    stage_file(&path, "big.txt").expect("stage big");
    let commit_id = commit_staged(&path, "add asset files").expect("commit");

    let binary = commit_file_content(&path, &commit_id, "binary.txt").unwrap_err();
    assert!(binary.contains("Binary file preview"), "{binary}");

    let non_utf8 = commit_file_content(&path, &commit_id, "not_utf8.txt").unwrap_err();
    assert!(non_utf8.contains("not valid UTF-8"), "{non_utf8}");

    let large = commit_file_content(&path, &commit_id, "big.txt").unwrap_err();
    assert!(large.contains("too large to preview"), "{large}");

    let _ = dir;
}

#[test]
fn commit_file_content_rejects_invalid_paths() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base commit");

    for invalid in ["", "a/../code.txt", absolute_fixture_path()] {
        let error = commit_file_content(&path, "aaaaaaaa", invalid).unwrap_err();
        assert!(
            error.contains("Invalid repository-relative file path"),
            "{invalid}: {error}"
        );
    }

    let _ = dir;
}

#[test]
fn commit_files_counts_added_and_removed_lines() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "notes.txt", "one\ntwo\n");
    stage_file(&path, "notes.txt").expect("stage first");
    commit_staged(&path, "add notes").expect("first commit");
    add_file(dir.path(), "notes.txt", "one\nthree\nfour\n");
    stage_file(&path, "notes.txt").expect("stage edit");
    let commit_id = commit_staged(&path, "edit notes").expect("edit commit");

    let files = commit_files(&path, &commit_id).expect("commit files");
    assert_eq!(files.len(), 1);
    assert_eq!((files[0].additions, files[0].deletions), (2, 1));
}
