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
use crate::git::commit_files::commit_file_diff;
use crate::git::stage::stage_file;

#[test]
fn diff_of_untracked_file_includes_its_content() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "base.txt", "base\n");
    stage_and_commit(&path, "base.txt", "base");
    add_file(dir.path(), "fresh.txt", "brand new line\n");

    let patch = diff(&path, "fresh.txt", false).expect("untracked diff");
    assert!(patch.contains("fresh.txt"), "{patch}");
    assert!(patch.contains("brand new line"), "{patch}");
    assert!(diff(&path, "fresh.txt", true).unwrap().is_empty());
}

#[test]
fn diff_of_untracked_file_over_the_preview_limit_is_too_large() {
    let (dir, path) = init_repo();
    add_bytes(
        dir.path(),
        "big.txt",
        "a".repeat(crate::workspace_fs::MAX_PREVIEW_BYTES as usize + 1).as_bytes(),
    );

    let error = diff(&path, "big.txt", false).unwrap_err();
    assert!(error.contains("too large to preview"), "{error}");
}

#[test]
fn diff_unstaged_shows_added_and_removed_lines() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\nthree\n");
    stage_and_commit(&path, "code.txt", "base commit");

    add_file(dir.path(), "code.txt", "one\nTWO\nthree\nplus\n");
    let patch = diff(&path, "code.txt", false).expect("unstaged diff");

    assert!(
        patch.contains("diff --git a/code.txt b/code.txt"),
        "{patch}"
    );
    assert!(patch.contains("@@"), "{patch}");
    assert!(patch.contains("TWO"), "new line missing:\n{patch}");
    assert!(patch.contains("two"), "old line missing:\n{patch}");
    assert!(patch.contains("plus"), "added line missing:\n{patch}");
    let _ = dir;
}

#[test]
fn diff_staged_shows_the_same_patch_shape() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\nthree\n");
    stage_and_commit(&path, "code.txt", "base commit");

    add_file(dir.path(), "code.txt", "one\nTWO\nthree\nplus\n");
    stage_file(&path, "code.txt").expect("stage modification");
    let patch = diff(&path, "code.txt", true).expect("staged diff");

    assert!(
        patch.contains("diff --git a/code.txt b/code.txt"),
        "{patch}"
    );
    assert!(patch.contains("@@"), "{patch}");
    assert!(patch.contains("TWO"), "new line missing:\n{patch}");
    assert!(patch.contains("two"), "old line missing:\n{patch}");
    assert!(patch.contains("plus"), "added line missing:\n{patch}");
    let _ = dir;
}

#[test]
fn diff_treats_bracket_paths_literally() {
    let (dir, path) = commit_bracket_fixture();
    add_file(dir.path(), BRACKET_PATH, "bracket v2\n");
    add_file(dir.path(), GLOB_TWIN_PATH, "twin v2\n");

    let unstaged = diff(&path, BRACKET_PATH, false).expect("unstaged diff");
    assert!(unstaged.contains("bracket v2"), "{unstaged}");
    assert!(!unstaged.contains("twin"), "{unstaged}");

    stage_file(&path, BRACKET_PATH).expect("stage bracket path");
    stage_file(&path, GLOB_TWIN_PATH).expect("stage twin path");
    let staged = diff(&path, BRACKET_PATH, true).expect("staged diff");
    assert!(staged.contains("bracket v2"), "{staged}");
    assert!(!staged.contains("twin"), "{staged}");
}

#[test]
fn diff_rejects_invalid_file_paths() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "code.txt", "one\ntwo\n");
    stage_and_commit(&path, "code.txt", "base commit");

    for invalid in ["", "code/../code.txt", absolute_fixture_path()] {
        for staged in [false, true] {
            let error = diff(&path, invalid, staged).unwrap_err();
            assert!(
                error.contains("Invalid repository-relative file path"),
                "staged={staged} {invalid}: {error}"
            );
        }
    }

    let _ = dir;
}

#[test]
fn patches_keep_line_markers_so_context_added_and_removed_lines_are_distinct() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "note.md", "---\ntitle: x\n---\n\n# Head\n");
    stage_and_commit(&path, "note.md", "base commit");

    add_file(dir.path(), "note.md", "---\ntitle: x\n---\ndddddd\n# Head\n");
    let expected = "\n ---\n-\n+dddddd\n # Head\n";
    let worktree = diff(&path, "note.md", false).expect("unstaged diff");
    assert!(worktree.contains(expected), "markers missing:\n{worktree}");

    stage_file(&path, "note.md").expect("stage modification");
    let commit_id = commit_staged(&path, "edit note").expect("commit");
    let committed = commit_file_diff(&path, &commit_id, "note.md").expect("commit file diff");
    assert!(committed.contains(expected), "markers missing:\n{committed}");
    let _ = dir;
}
