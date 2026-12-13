use super::*;
use crate::git::test_support::{add_file, head_branch, init_repo, stage_and_commit};
use crate::git::repository::repository_info;
use std::fs;
use git2::BranchType;

#[test]
fn branches_lists_local_then_remote_with_head_and_upstream_counts() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let commit = repo.find_commit(git2::Oid::from_str(&first).unwrap()).unwrap();
    repo.branch("zeta", &commit, false).expect("create zeta");
    repo.branch("alpha", &commit, false).expect("create alpha");
    repo.remote("origin", "https://example.invalid/repo.git").expect("add origin");
    repo.reference("refs/remotes/origin/alpha", commit.id(), true, "remote")
        .expect("create remote ref");
    repo.reference("refs/remotes/origin/beta", commit.id(), true, "remote")
        .expect("create remote ref");
    repo.find_branch("alpha", BranchType::Local)
        .unwrap()
        .set_upstream(Some("origin/alpha"))
        .expect("set upstream");
    add_file(dir.path(), "b.txt", "b\n");
    stage_and_commit(&path, "b.txt", "second commit");
    let head_name = repository_info(&path).expect("info").branch;

    let branches = branches(&path).expect("branches");
    let summary: Vec<(String, bool, bool)> = branches
        .iter()
        .map(|b| (b.name.clone(), b.is_remote, b.is_head))
        .collect();
    let mut local = vec!["alpha".to_owned(), "zeta".to_owned(), head_name.clone()];
    local.sort();
    local.dedup();
    let mut expected: Vec<(String, bool, bool)> = local
        .iter()
        .map(|name| (name.clone(), false, *name == head_name))
        .collect();
    expected.push(("origin/alpha".to_owned(), true, false));
    expected.push(("origin/beta".to_owned(), true, false));
    assert_eq!(summary, expected);

    let alpha = branches.iter().find(|b| b.name == "alpha").unwrap();
    assert_eq!((alpha.ahead, alpha.behind), (Some(0), Some(0)));
    let zeta = branches.iter().find(|b| b.name == "zeta").unwrap();
    assert_eq!((zeta.ahead, zeta.behind), (None, None));
    let remote = branches.iter().find(|b| b.name == "origin/alpha").unwrap();
    assert_eq!((remote.ahead, remote.behind), (None, None));
    let _ = dir;
}

#[test]
fn branches_reports_ahead_and_behind_against_upstream() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let base = repo.find_commit(git2::Oid::from_str(&first).unwrap()).unwrap();
    let tree = base.tree().unwrap();
    let signature = repo.signature().unwrap();
    repo.branch("tracked", &base, false).expect("create tracked");
    repo.remote("origin", "https://example.invalid/repo.git").expect("add origin");
    repo.reference("refs/remotes/origin/tracked", base.id(), true, "remote")
        .expect("create remote ref");
    repo.find_branch("tracked", BranchType::Local)
        .unwrap()
        .set_upstream(Some("origin/tracked"))
        .expect("set upstream");
    // Local tracked gets one commit the remote lacks; the remote gets one the local lacks.
    repo.commit(Some("refs/heads/tracked"), &signature, &signature, "local only", &tree, &[&base])
        .expect("local commit");
    repo.commit(Some("refs/remotes/origin/tracked"), &signature, &signature, "remote only", &tree, &[&base])
        .expect("remote commit");

    let branches = branches(&path).expect("branches");
    let tracked = branches.iter().find(|b| b.name == "tracked").unwrap();
    assert_eq!((tracked.ahead, tracked.behind), (Some(1), Some(1)));
    assert!(!tracked.is_head);
    let _ = dir;
}

#[test]
fn create_branch_switches_to_it_and_rejects_bad_or_duplicate_names() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);

    let info = create_branch(&root, "feature/login", None, true).expect("create and checkout");
    assert_eq!(info.branch, "feature/login");
    assert!(create_branch(&root, "feature/login", None, false).unwrap_err().contains("already exists"));
    for bad in ["", "has space", "-lead", "a..b", "end.lock", "tilde~x"] {
        assert!(create_branch(&root, bad, None, false).is_err(), "{bad:?} should be rejected");
    }
    let kept = create_branch(&root, "side", Some(&base), false).expect("create without checkout");
    assert_eq!(kept.branch, "feature/login");
    let names: Vec<String> = branches(&root).unwrap().into_iter().map(|b| b.name).collect();
    assert!(names.contains(&"side".to_owned()) && names.contains(&base));
}

#[test]
fn checkout_branch_moves_head_and_working_tree() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "other", None, true).unwrap();
    add_file(dir.path(), "b.txt", "only on other\n");
    stage_and_commit(&root, "b.txt", "second");

    checkout_branch(&root, &base).expect("back to base");
    assert_eq!(head_branch(&root), base);
    assert!(!dir.path().join("b.txt").exists(), "files of the other branch are removed");
    checkout_branch(&root, "other").expect("to other");
    assert!(dir.path().join("b.txt").exists());
    assert!(checkout_branch(&root, "missing").unwrap_err().contains("not found"));
}

#[test]
fn checkout_refuses_instead_of_overwriting_local_changes() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "other", None, true).unwrap();
    add_file(dir.path(), "a.txt", "changed on other\n");
    stage_and_commit(&root, "a.txt", "second");
    checkout_branch(&root, &base).unwrap();
    add_file(dir.path(), "a.txt", "dirty edit\n");

    let error = checkout_branch(&root, "other").unwrap_err();
    assert!(error.contains("local changes"), "{error}");
    assert_eq!(head_branch(&root), base);
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "dirty edit\n");
}

#[test]
fn checkout_of_a_remote_branch_creates_a_tracking_local_branch() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let head = repo.head().unwrap().target().unwrap();
    repo.remote("origin", "https://example.invalid/repo.git").unwrap();
    repo.reference("refs/remotes/origin/feature", head, true, "test remote").unwrap();
    drop(repo);

    let info = checkout_branch(&root, "origin/feature").expect("checkout remote branch");
    assert_eq!(info.branch, "feature");
    let listed = branches(&root).unwrap();
    let local = listed.iter().find(|b| !b.is_remote && b.name == "feature").expect("local feature branch");
    assert_eq!(local.upstream.as_deref(), Some("origin/feature"));
}

#[test]
fn delete_branch_protects_the_checked_out_and_unmerged_branches() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    let base = head_branch(&root);
    create_branch(&root, "merged", None, false).unwrap();
    create_branch(&root, "unmerged", None, true).unwrap();
    add_file(dir.path(), "b.txt", "extra\n");
    stage_and_commit(&root, "b.txt", "extra");
    checkout_branch(&root, &base).unwrap();

    assert!(delete_branch(&root, &base, true).unwrap_err().contains("checked-out"));
    delete_branch(&root, "merged", false).expect("merged branch deletes without force");
    assert!(delete_branch(&root, "unmerged", false).unwrap_err().contains("not fully merged"));
    delete_branch(&root, "unmerged", true).expect("force deletes the unmerged branch");
    let names: Vec<String> = branches(&root).unwrap().into_iter().map(|b| b.name).collect();
    assert_eq!(names, vec![base]);
}

#[test]
fn rename_branch_validates_and_renames() {
    let (dir, root) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    stage_and_commit(&root, "a.txt", "first");
    create_branch(&root, "old", None, true).unwrap();

    assert!(rename_branch(&root, "old", "bad name").is_err());
    rename_branch(&root, "old", "renamed").expect("rename");
    assert_eq!(head_branch(&root), "renamed");
    assert!(rename_branch(&root, "old", "x").unwrap_err().contains("not found"));
}

#[test]
fn checkout_commit_detaches_head_and_restores_that_commit_content() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    add_file(dir.path(), "a.txt", "two\n");
    stage_and_commit(&path, "a.txt", "second commit");

    let info = checkout_commit(&path, &first).expect("checkout first commit");

    assert_eq!(info.head_oid.as_deref(), Some(first.as_str()));
    let repo = git2::Repository::open(dir.path()).unwrap();
    assert!(repo.head_detached().unwrap());
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "one\n");
}

#[test]
fn branch_labels_list_tags_as_tag_entries_on_their_commit() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let id = stage_and_commit(&path, "a.txt", "first commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let object = repo.find_object(git2::Oid::from_str(&id).unwrap(), None).unwrap();
    repo.tag_lightweight("v0.1.0", &object, false).expect("create tag");

    let labels = branch_labels(&repo);

    assert!(labels.get(&id).is_some_and(|names| names.contains(&"tag: v0.1.0".to_owned())), "{labels:?}");
}

#[test]
fn checkout_commit_refuses_a_local_edit_that_would_be_overwritten() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    add_file(dir.path(), "a.txt", "two\n");
    let second = stage_and_commit(&path, "a.txt", "second commit");
    add_file(dir.path(), "a.txt", "dirty edit\n");

    let error = checkout_commit(&path, &first).unwrap_err();

    assert!(error.contains("local changes would be overwritten"), "{error}");
    let repo = git2::Repository::open(dir.path()).unwrap();
    assert_eq!(repo.head().unwrap().target().unwrap().to_string(), second);
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "dirty edit\n");
}

#[test]
fn checkout_commit_carries_a_local_edit_to_a_file_the_target_does_not_change() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    add_file(dir.path(), "c.txt", "c\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    add_file(dir.path(), "a.txt", "two\n");
    stage_and_commit(&path, "a.txt", "second commit");
    add_file(dir.path(), "c.txt", "c edited locally\n");

    checkout_commit(&path, &first).expect("the edit does not conflict, so checkout succeeds");

    let repo = git2::Repository::open(dir.path()).unwrap();
    assert!(repo.head_detached().unwrap());
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "one\n");
    assert_eq!(fs::read_to_string(dir.path().join("c.txt")).unwrap(), "c edited locally\n");
}
