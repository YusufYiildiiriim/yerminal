use std::fs;
use crate::git::branches::{checkout_branch, create_branch};
use crate::git::commit::commit_staged;
use crate::git::repository::repository_info;
use crate::git::stage::stage_file;
use crate::git::types::FileChange;

pub(super) fn init_repo() -> (tempfile::TempDir, String) {
    let dir = tempfile::tempdir().expect("create temp directory");
    let repo = git2::Repository::init(dir.path()).expect("init repository");
    let mut config = repo.config().expect("read repository config");
    config
        .set_str("user.name", "Yerminal Test")
        .expect("set user.name");
    config
        .set_str("user.email", "test@yerminal.local")
        .expect("set user.email");
    config.set_bool("core.autocrlf", false).ok();
    drop(config);
    drop(repo);
    let path = dir.path().to_string_lossy().into_owned();
    (dir, path)
}

pub(super) fn add_file(root: &std::path::Path, relative: &str, contents: &str) -> std::path::PathBuf {
    let path = root.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture parent directory");
    }
    fs::write(&path, contents).expect("write fixture file");
    path
}

pub(super) fn add_bytes(root: &std::path::Path, relative: &str, contents: &[u8]) {
    let path = root.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture parent directory");
    }
    fs::write(path, contents).expect("write fixture file");
}

pub(super) fn stage_and_commit(root: &str, relative: &str, message: &str) -> String {
    stage_file(root, relative).expect("stage file");
    commit_staged(root, message).expect("commit staged changes")
}

pub(super) fn find_change<'a>(changes: &'a [FileChange], path: &str) -> &'a FileChange {
    changes
        .iter()
        .find(|change| change.path == path)
        .unwrap_or_else(|| panic!("missing change for {path}: {changes:?}"))
}

pub(super) fn assert_change(changes: &[FileChange], path: &str, kind: &str, staged: bool, unstaged: bool) {
    let change = find_change(changes, path);
    assert_eq!(change.kind, kind, "kind for {path}");
    assert_eq!(change.staged, staged, "staged for {path}");
    assert_eq!(change.unstaged, unstaged, "unstaged for {path}");
}

pub(super) fn absolute_fixture_path() -> &'static str {
    if cfg!(windows) {
        r"C:\outside-yerminal.txt"
    } else {
        "/outside-yerminal.txt"
    }
}

pub(super) fn normalize_path_text(path: &str) -> String {
    #[cfg(windows)]
    {
        let path = path
            .strip_prefix(r"\\?\UNC\")
            .map(|rest| format!(r"\\{rest}"))
            .unwrap_or_else(|| {
                path.strip_prefix(r"\\?\")
                    .map(str::to_owned)
                    .unwrap_or_else(|| path.to_owned())
            });
        path.replace('/', "\\")
            .trim_end_matches(['/', '\\'])
            .to_owned()
    }
    #[cfg(not(windows))]
    {
        path.trim_end_matches('/').to_owned()
    }
}

pub(super) const BRACKET_PATH: &str = "app/[id]/page.tsx";

pub(super) const GLOB_TWIN_PATH: &str = "app/i/page.tsx";

pub(super) fn commit_bracket_fixture() -> (tempfile::TempDir, String) {
    let (dir, path) = init_repo();
    add_file(dir.path(), BRACKET_PATH, "bracket v1\n");
    add_file(dir.path(), GLOB_TWIN_PATH, "twin v1\n");
    stage_file(&path, BRACKET_PATH).expect("stage bracket path");
    stage_file(&path, GLOB_TWIN_PATH).expect("stage twin path");
    commit_staged(&path, "add routes").expect("commit routes");
    (dir, path)
}

pub(super) fn head_branch(root: &str) -> String {
    repository_info(root).expect("repository info").branch
}

pub(super) fn parent_count(root: &str) -> usize {
    let repo = git2::Repository::open(root).unwrap();
    let count = repo.head().unwrap().peel_to_commit().unwrap().parent_count();
    count
}

/// base has a.txt; `other` and base each change it differently, leaving the repo on base.
pub(super) fn conflicting_branches() -> (tempfile::TempDir, String, String) {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "line\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "other", None, true).unwrap();
    add_file(dir.path(), "a.txt", "from other\n");
    stage_and_commit(&root, "a.txt", "other change");
    checkout_branch(&root, &base).unwrap();
    add_file(dir.path(), "a.txt", "from base\n");
    stage_and_commit(&root, "a.txt", "base change");
    (dir, root, base)
}
