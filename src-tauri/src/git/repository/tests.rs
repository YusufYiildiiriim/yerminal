use super::*;
use crate::git::test_support::{add_file, init_repo, normalize_path_text, stage_and_commit};
use std::fs;
use std::path::Path;

#[test]
fn repository_info_reports_root_branch_and_clean_state() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "readme.md", "# repo");
    stage_and_commit(&path, "readme.md", "initial commit");

    let info = repository_info(&path).expect("repository info");

    // Resolve both through the file system: a temp dir can be reported with its 8.3 short
    // name (C:\Users\RUNNER~1\...) while libgit2 returns the long one (runneradmin).
    let resolve = |path: &Path| {
        path.canonicalize()
            .map(|resolved| resolved.to_string_lossy().into_owned())
            .unwrap_or_else(|_| path.to_string_lossy().into_owned())
    };
    let root = normalize_path_text(&resolve(Path::new(&info.root)));
    let expected_root = normalize_path_text(&resolve(dir.path()));
    #[cfg(windows)]
    assert!(
        root.eq_ignore_ascii_case(&expected_root),
        "root {root} != {expected_root}"
    );
    #[cfg(not(windows))]
    assert_eq!(root, expected_root);

    assert!(
        info.branch == "master" || info.branch == "main",
        "unexpected branch: {}",
        info.branch
    );
    assert_eq!(info.state, "clean");
}

#[test]
fn repository_info_reports_unborn_head_and_rejects_non_repositories() {
    let (dir, path) = init_repo();
    let info = repository_info(&path).expect("repository info");
    let expected = git2::Repository::open(dir.path())
        .unwrap()
        .find_reference("HEAD")
        .unwrap()
        .symbolic_target()
        .unwrap()
        .trim_start_matches("refs/heads/")
        .to_owned();
    assert_eq!(info.branch, expected, "unborn HEAD reports its branch name");
    assert_eq!(info.state, "clean");

    let outside = tempfile::tempdir().expect("create outside temp directory");
    let plain = outside.path().join("plain");
    fs::create_dir_all(&plain).expect("create plain directory");
    let error = repository_info(plain.to_string_lossy().as_ref()).unwrap_err();
    assert!(error.contains("No Git repository found"), "{error}");

    let _ = dir;
}

#[test]
fn repository_info_labels_detached_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "readme.md", "# repo");
    let oid = stage_and_commit(&path, "readme.md", "initial commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    repo.set_head_detached(git2::Oid::from_str(&oid).unwrap())
        .expect("detach HEAD");

    let info = repository_info(&path).expect("repository info");
    assert_eq!(info.branch, "(detached HEAD)");
}
