use super::*;
use crate::git::test_support::{
    BRACKET_PATH,
    GLOB_TWIN_PATH,
    absolute_fixture_path,
    add_file,
    assert_change,
    commit_bracket_fixture,
    init_repo,
    stage_and_commit,
};
use crate::git::diff::diff;
use crate::git::paths::is_git_directory_alias;
use crate::git::status::status;
use std::fs;
use git2::{IndexEntry, IndexTime};
use std::path::Path;

#[test]
fn stage_file_removes_deleted_tracked_files_from_index() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "gone.txt", "value\n");
    stage_and_commit(&path, "gone.txt", "add gone");

    fs::remove_file(dir.path().join("gone.txt")).expect("delete fixture file");
    stage_file(&path, "gone.txt").expect("stage deletion");

    assert_change(&status(&path).unwrap(), "gone.txt", "deleted", true, false);
}

#[test]
fn stage_file_validates_paths_and_entries() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "real.txt", "ok\n");
    fs::create_dir_all(dir.path().join("subdir")).expect("create fixture directory");

    let missing_error = stage_file(&path, "missing.txt").unwrap_err();
    assert!(
        missing_error.contains("File no longer exists"),
        "{missing_error}"
    );

    let directory_error = stage_file(&path, "subdir").unwrap_err();
    assert!(
        directory_error.contains("Only individual files"),
        "{directory_error}"
    );

    for invalid in ["sub/../real.txt", absolute_fixture_path(), ""] {
        let error = stage_file(&path, invalid).unwrap_err();
        assert!(
            error.contains("Invalid repository-relative file path"),
            "{invalid}: {error}"
        );
    }

    let _ = dir;
}

#[test]
fn unstage_file_returns_modifications_to_the_worktree() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "original\n");
    stage_and_commit(&path, "file.txt", "add file");

    add_file(dir.path(), "file.txt", "changed\n");
    stage_file(&path, "file.txt").expect("stage modification");
    assert_change(&status(&path).unwrap(), "file.txt", "modified", true, false);

    unstage_file(&path, "file.txt").expect("unstage modification");
    assert_change(&status(&path).unwrap(), "file.txt", "modified", false, true);

    let _ = dir;
}

#[test]
fn unstage_file_removes_staged_entries_without_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "new.txt", "hello\n");
    stage_file(&path, "new.txt").expect("stage new file");
    assert_change(&status(&path).unwrap(), "new.txt", "added", true, false);

    unstage_file(&path, "new.txt").expect("unstage new file");
    assert_change(&status(&path).unwrap(), "new.txt", "untracked", false, true);

    let _ = dir;
}

#[test]
fn discard_restores_tracked_files_to_head_content() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "original\n");
    stage_and_commit(&path, "file.txt", "add file");

    add_file(dir.path(), "file.txt", "changed\n");
    discard_worktree_file(&path, "file.txt").expect("discard modification");

    let restored = fs::read_to_string(dir.path().join("file.txt")).unwrap();
    assert_eq!(restored, "original\n");
}

#[test]
fn discard_removes_untracked_files() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "untracked.txt", "scratch\n");

    discard_worktree_file(&path, "untracked.txt").expect("discard untracked file");

    assert!(!dir.path().join("untracked.txt").exists());
    assert!(status(&path).expect("status").is_empty());
}

#[test]
fn write_operations_reject_git_internal_paths() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "real.txt", "ok\n");
    stage_and_commit(&path, "real.txt", "add real");
    let head_before = fs::read_to_string(dir.path().join(".git/HEAD")).unwrap();

    for internal in [".git/HEAD", ".GIT/HEAD", ".git/config", ".git"] {
        let discard = discard_worktree_file(&path, internal).unwrap_err();
        assert!(discard.contains("Git metadata"), "{internal}: {discard}");
        let stage = stage_file(&path, internal).unwrap_err();
        assert!(stage.contains("Git metadata"), "{internal}: {stage}");
        let unstage = unstage_file(&path, internal).unwrap_err();
        assert!(unstage.contains("Git metadata"), "{internal}: {unstage}");
    }

    assert_eq!(
        fs::read_to_string(dir.path().join(".git/HEAD")).unwrap(),
        head_before
    );
    assert!(dir.path().join(".git/config").exists());
}

#[test]
fn git_directory_alias_detection_handles_ntfs_streams() {
    for alias in [
        ".git",
        ".git::$INDEX_ALLOCATION",
        ".GIT:x",
        ".git. :stream",
        "git~1:",
    ] {
        assert!(is_git_directory_alias(alias), "{alias}");
    }
    for name in [".github", "x.git", ".gitx:y", "git~2", ".gi:t"] {
        assert!(!is_git_directory_alias(name), "{name}");
    }
}

#[test]
fn write_operations_reject_windows_aliases_of_the_git_directory() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "real.txt", "ok\n");
    stage_and_commit(&path, "real.txt", "add real");
    let head_before = fs::read_to_string(dir.path().join(".git/HEAD")).unwrap();

    for alias in [
        ".git./HEAD",
        ".git../HEAD",
        ".git /HEAD",
        ".GIT. ./HEAD",
        "GIT~1/HEAD",
        "git~1/config",
        "sub/.git./config",
        ".git::$INDEX_ALLOCATION/HEAD",
        ".git:x/HEAD",
        "GIT~1:stream/config",
    ] {
        let discard = discard_worktree_file(&path, alias).unwrap_err();
        assert!(discard.contains("Git metadata"), "{alias}: {discard}");
        let stage = stage_file(&path, alias).unwrap_err();
        assert!(stage.contains("Git metadata"), "{alias}: {stage}");
        let unstage = unstage_file(&path, alias).unwrap_err();
        assert!(unstage.contains("Git metadata"), "{alias}: {unstage}");
    }

    assert_eq!(
        fs::read_to_string(dir.path().join(".git/HEAD")).unwrap(),
        head_before
    );
    // Ordinary names that merely contain "git" stay usable.
    add_file(dir.path(), ".github/workflow.yml", "on: push\n");
    add_file(dir.path(), "git~2.txt", "tilde\n");
    stage_file(&path, ".github/workflow.yml").expect("stage .github file");
    stage_file(&path, "git~2.txt").expect("stage tilde file");
}

#[test]
fn unstage_file_rejects_directories_in_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "dir/a.txt", "a\n");
    stage_and_commit(&path, "dir/a.txt", "add dir");

    let error = unstage_file(&path, "dir").unwrap_err();
    assert!(error.contains("Only individual files"), "{error}");

    let repo = git2::Repository::open(dir.path()).unwrap();
    let index = repo.index().unwrap();
    assert!(index.get_path(Path::new("dir"), 0).is_none(), "tree added to index");
    assert!(index.get_path(Path::new("dir/a.txt"), 0).is_some());
    assert!(status(&path).unwrap().is_empty());
}

#[test]
fn discard_keeps_ignored_files() {
    let (dir, path) = init_repo();
    add_file(dir.path(), ".gitignore", ".env\n");
    stage_and_commit(&path, ".gitignore", "ignore env");
    add_file(dir.path(), ".env", "SECRET=1\n");

    let error = discard_worktree_file(&path, ".env").unwrap_err();
    assert!(error.contains("untracked"), "{error}");
    assert_eq!(
        fs::read_to_string(dir.path().join(".env")).unwrap(),
        "SECRET=1\n"
    );
}

#[test]
fn discard_restores_the_staged_version_of_a_file() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "file.txt", "v1\n");
    stage_and_commit(&path, "file.txt", "add v1");
    add_file(dir.path(), "file.txt", "v2\n");
    stage_file(&path, "file.txt").expect("stage v2");
    add_file(dir.path(), "file.txt", "v3\n");

    discard_worktree_file(&path, "file.txt").expect("discard worktree change");

    assert_eq!(
        fs::read_to_string(dir.path().join("file.txt")).unwrap(),
        "v2\n"
    );
    assert_change(&status(&path).unwrap(), "file.txt", "modified", true, false);
}

#[test]
fn discard_ignores_missing_files_and_rejects_directories_and_bad_paths() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "real.txt", "ok\n");
    stage_and_commit(&path, "real.txt", "add real");
    fs::create_dir_all(dir.path().join("subdir")).expect("create fixture directory");

    discard_worktree_file(&path, "missing.txt").expect("missing file is a no-op");

    let directory_error = discard_worktree_file(&path, "subdir").unwrap_err();
    assert!(
        directory_error.contains("Only individual files can be discarded"),
        "{directory_error}"
    );

    for invalid in ["", "sub/../real.txt", absolute_fixture_path()] {
        let error = discard_worktree_file(&path, invalid).unwrap_err();
        assert!(
            error.contains("Invalid repository-relative file path"),
            "{invalid}: {error}"
        );
    }

    let _ = dir;
}

#[test]
fn discard_worktree_files_batches_tracked_untracked_and_keeps_staged() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "tracked.txt", "original\n");
    add_file(dir.path(), "staged.txt", "v1\n");
    stage_and_commit(&path, "tracked.txt", "add tracked");
    stage_and_commit(&path, "staged.txt", "add staged");
    add_file(dir.path(), "tracked.txt", "changed\n");
    add_file(dir.path(), "staged.txt", "v2\n");
    stage_file(&path, "staged.txt").expect("stage v2");
    add_file(dir.path(), "staged.txt", "v3\n");
    add_file(dir.path(), "untracked.txt", "scratch\n");

    discard_worktree_files(
        &path,
        &[
            "tracked.txt".to_owned(),
            "untracked.txt".to_owned(),
            "staged.txt".to_owned(),
            "missing.txt".to_owned(),
        ],
    )
    .expect("batch discard");

    assert_eq!(
        fs::read_to_string(dir.path().join("tracked.txt")).unwrap(),
        "original\n"
    );
    assert!(!dir.path().join("untracked.txt").exists());
    // Worktree edits go back to the staged version; the staged content itself is kept.
    assert_eq!(
        fs::read_to_string(dir.path().join("staged.txt")).unwrap(),
        "v2\n"
    );
    assert_change(&status(&path).unwrap(), "staged.txt", "modified", true, false);
    assert_eq!(status(&path).unwrap().len(), 1);
}

#[test]
fn discard_worktree_files_rejects_bad_paths_before_changing_anything() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "real.txt", "original\n");
    stage_and_commit(&path, "real.txt", "add real");
    add_file(dir.path(), "real.txt", "changed\n");
    add_file(dir.path(), "scratch.txt", "scratch\n");

    let error = discard_worktree_files(
        &path,
        &[
            "real.txt".to_owned(),
            "scratch.txt".to_owned(),
            absolute_fixture_path().to_owned(),
        ],
    )
    .unwrap_err();

    assert!(error.contains("Invalid repository-relative file path"), "{error}");
    assert_eq!(
        fs::read_to_string(dir.path().join("real.txt")).unwrap(),
        "changed\n"
    );
    assert!(dir.path().join("scratch.txt").exists());
}

#[test]
fn discard_worktree_files_changes_nothing_when_a_later_path_is_refused() {
    let (dir, path) = init_repo();
    add_file(dir.path(), ".gitignore", ".env\n");
    add_file(dir.path(), "tracked.txt", "original\n");
    add_file(dir.path(), "subdir/keep.txt", "keep\n");
    stage_and_commit(&path, ".gitignore", "ignore env");
    stage_and_commit(&path, "tracked.txt", "add tracked");
    stage_and_commit(&path, "subdir/keep.txt", "add subdir");
    add_file(dir.path(), "tracked.txt", "changed\n");
    add_file(dir.path(), "untracked.txt", "scratch\n");
    add_file(dir.path(), ".env", "SECRET=1\n");

    let ignored = discard_worktree_files(
        &path,
        &["tracked.txt".to_owned(), "untracked.txt".to_owned(), ".env".to_owned()],
    )
    .unwrap_err();
    assert!(ignored.contains("untracked"), "{ignored}");
    assert_eq!(fs::read_to_string(dir.path().join("tracked.txt")).unwrap(), "changed\n");
    assert_eq!(fs::read_to_string(dir.path().join("untracked.txt")).unwrap(), "scratch\n");
    assert_eq!(fs::read_to_string(dir.path().join(".env")).unwrap(), "SECRET=1\n");

    let directory = discard_worktree_files(
        &path,
        &["tracked.txt".to_owned(), "untracked.txt".to_owned(), "subdir".to_owned()],
    )
    .unwrap_err();
    assert!(directory.contains("Only individual files can be discarded"), "{directory}");
    assert_eq!(fs::read_to_string(dir.path().join("tracked.txt")).unwrap(), "changed\n");
    assert_eq!(fs::read_to_string(dir.path().join("untracked.txt")).unwrap(), "scratch\n");
    assert!(dir.path().join("subdir/keep.txt").exists());
}

#[test]
fn discard_worktree_files_refuses_conflicted_paths_like_single_file_discard() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "tracked.txt", "original\n");
    stage_and_commit(&path, "tracked.txt", "add tracked");
    add_file(dir.path(), "tracked.txt", "changed\n");
    add_file(dir.path(), "conflict.txt", "<<<<<<< ours\n");
    {
        // Stage 1 and 2 entries without stage 0 make the path conflicted.
        let repo = git2::Repository::open(dir.path()).unwrap();
        let blob = repo.blob(b"base\n").unwrap();
        let mut index = repo.index().unwrap();
        for stage in [1u16, 2u16] {
            index
                .add(&IndexEntry {
                    ctime: IndexTime::new(0, 0),
                    mtime: IndexTime::new(0, 0),
                    dev: 0,
                    ino: 0,
                    mode: 0o100644,
                    uid: 0,
                    gid: 0,
                    file_size: 0,
                    id: blob,
                    flags: (stage << 12) | "conflict.txt".len() as u16,
                    flags_extended: 0,
                    path: b"conflict.txt".to_vec(),
                })
                .unwrap();
        }
        index.write().unwrap();
    }

    let single = discard_worktree_file(&path, "conflict.txt").unwrap_err();
    assert!(single.contains("Only untracked files"), "{single}");

    let batch = discard_worktree_files(
        &path,
        &["tracked.txt".to_owned(), "conflict.txt".to_owned()],
    )
    .unwrap_err();
    assert_eq!(batch, single);
    assert_eq!(fs::read_to_string(dir.path().join("tracked.txt")).unwrap(), "changed\n");
    assert!(dir.path().join("conflict.txt").exists());
}

#[test]
fn discard_and_unstage_treat_bracket_paths_literally() {
    let (dir, path) = commit_bracket_fixture();
    add_file(dir.path(), BRACKET_PATH, "bracket v2\n");
    add_file(dir.path(), GLOB_TWIN_PATH, "twin v2\n");

    discard_worktree_file(&path, BRACKET_PATH).expect("discard bracket path");
    assert_eq!(
        fs::read_to_string(dir.path().join(BRACKET_PATH)).unwrap(),
        "bracket v1\n"
    );
    assert_eq!(
        fs::read_to_string(dir.path().join(GLOB_TWIN_PATH)).unwrap(),
        "twin v2\n"
    );

    add_file(dir.path(), BRACKET_PATH, "bracket v3\n");
    stage_file(&path, BRACKET_PATH).expect("stage bracket path");
    stage_file(&path, GLOB_TWIN_PATH).expect("stage twin path");
    unstage_file(&path, BRACKET_PATH).expect("unstage bracket path");
    let changes = status(&path).unwrap();
    assert_change(&changes, BRACKET_PATH, "modified", false, true);
    assert_change(&changes, GLOB_TWIN_PATH, "modified", true, false);
}

#[test]
fn unstage_file_reverts_staged_deletions_and_additions_with_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "kept.txt", "kept\n");
    stage_and_commit(&path, "kept.txt", "add kept");

    fs::remove_file(dir.path().join("kept.txt")).expect("delete fixture file");
    stage_file(&path, "kept.txt").expect("stage deletion");
    add_file(dir.path(), "new.txt", "new\n");
    stage_file(&path, "new.txt").expect("stage addition");

    unstage_file(&path, "kept.txt").expect("unstage deletion");
    unstage_file(&path, "new.txt").expect("unstage addition");

    let changes = status(&path).unwrap();
    assert_change(&changes, "kept.txt", "deleted", false, true);
    assert_change(&changes, "new.txt", "untracked", false, true);
    assert!(diff(&path, "kept.txt", true).unwrap().is_empty());
}
