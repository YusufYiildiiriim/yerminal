use super::*;
use crate::git::test_support::{add_file, init_repo, stage_and_commit};
use crate::git::repository::repository_info;
use git2::Oid;

#[test]
fn outgoing_commits_lists_only_commits_ahead_of_the_upstream() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let pushed = stage_and_commit(&path, "a.txt", "already pushed");
    add_file(dir.path(), "b.txt", "two\n");
    let first_local = stage_and_commit(&path, "b.txt", "local first");
    add_file(dir.path(), "c.txt", "three\n");
    let second_local = stage_and_commit(&path, "c.txt", "local second");

    // Without an upstream there is nothing to push against.
    assert!(outgoing_commits(&path).expect("outgoing without upstream").is_empty());

    let repo = git2::Repository::open(dir.path()).expect("open repository");
    let branch = repo.head().expect("head").shorthand().expect("branch name").to_owned();
    repo.remote("origin", "https://example.invalid/yerminal-test.git").expect("add remote");
    repo.reference(&format!("refs/remotes/origin/{branch}"), Oid::from_str(&pushed).expect("oid"), true, "test upstream")
        .expect("create remote-tracking ref");
    {
        let mut config = repo.config().expect("repository config");
        config.set_str(&format!("branch.{branch}.remote"), "origin").expect("set remote");
        config.set_str(&format!("branch.{branch}.merge"), &format!("refs/heads/{branch}")).expect("set merge");
    }

    let outgoing = outgoing_commits(&path).expect("outgoing commits");
    let ids: Vec<&str> = outgoing.iter().map(|commit| commit.id.as_str()).collect();
    assert_eq!(ids, vec![second_local.as_str(), first_local.as_str()]);
    assert_eq!(outgoing[0].message, "local second");
    assert_eq!(outgoing[0].author, "Yerminal Test");
}

#[test]
fn outgoing_commits_is_empty_when_the_branch_is_in_sync() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let head = stage_and_commit(&path, "a.txt", "shared");
    let repo = git2::Repository::open(dir.path()).expect("open repository");
    let branch = repo.head().expect("head").shorthand().expect("branch name").to_owned();
    repo.remote("origin", "https://example.invalid/yerminal-test.git").expect("add remote");
    repo.reference(&format!("refs/remotes/origin/{branch}"), Oid::from_str(&head).expect("oid"), true, "test upstream")
        .expect("create remote-tracking ref");
    {
        let mut config = repo.config().expect("repository config");
        config.set_str(&format!("branch.{branch}.remote"), "origin").expect("set remote");
        config.set_str(&format!("branch.{branch}.merge"), &format!("refs/heads/{branch}")).expect("set merge");
    }

    assert!(outgoing_commits(&path).expect("outgoing commits").is_empty());
}

fn track_upstream(path: &str, pushed: &str) -> String {
    let repo = git2::Repository::open(path).expect("open repository");
    let branch = repo.head().expect("head").shorthand().expect("branch name").to_owned();
    repo.remote("origin", "https://example.invalid/yerminal-test.git").expect("add remote");
    repo.reference(&format!("refs/remotes/origin/{branch}"), Oid::from_str(pushed).expect("oid"), true, "test upstream")
        .expect("create remote-tracking ref");
    let mut config = repo.config().expect("repository config");
    config.set_str(&format!("branch.{branch}.remote"), "origin").expect("set remote");
    config.set_str(&format!("branch.{branch}.merge"), &format!("refs/heads/{branch}")).expect("set merge");
    format!("origin/{branch}")
}

#[test]
fn pushed_history_pages_only_commits_reachable_from_the_upstream() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let first = stage_and_commit(&path, "a.txt", "first pushed");
    add_file(dir.path(), "b.txt", "two\n");
    let second = stage_and_commit(&path, "b.txt", "second pushed");
    add_file(dir.path(), "c.txt", "three\n");
    let local = stage_and_commit(&path, "c.txt", "local only");
    let upstream = track_upstream(&path, &second);

    let first_page = pushed_history(&path, 0, 1).expect("first page");
    assert_eq!(first_page.upstream.as_deref(), Some(upstream.as_str()));
    let ids: Vec<&str> = first_page.commits.iter().map(|commit| commit.id.as_str()).collect();
    assert_eq!(ids, vec![second.as_str()]);

    let second_page = pushed_history(&path, 1, 20).expect("second page");
    let ids: Vec<&str> = second_page.commits.iter().map(|commit| commit.id.as_str()).collect();
    assert_eq!(ids, vec![first.as_str()]);
    assert!(!ids.contains(&local.as_str()));

    let past_end = pushed_history(&path, 2, 20).expect("page past the end");
    assert!(past_end.commits.is_empty());
}

#[test]
fn pushed_history_without_upstream_reports_none_and_falls_back_to_head_history() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "one\n");
    let only = stage_and_commit(&path, "a.txt", "local only");
    let _ = dir;

    let page = pushed_history(&path, 0, 20).expect("history without upstream");
    assert_eq!(page.upstream, None);
    let ids: Vec<&str> = page.commits.iter().map(|commit| commit.id.as_str()).collect();
    assert_eq!(ids, vec![only.as_str()]);
}

#[test]
fn history_paginates_clamps_and_labels_branches() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let first = stage_and_commit(&path, "a.txt", "first commit");
    add_file(dir.path(), "b.txt", "b\n");
    let second = stage_and_commit(&path, "b.txt", "second commit");
    add_file(dir.path(), "c.txt", "c\n");
    let _third = stage_and_commit(&path, "c.txt", "third commit");

    let commits = history(&path, None, 0, 2).expect("history page");
    assert_eq!(commits.len(), 2);
    assert_eq!(commits[0].message, "third commit");
    assert_eq!(commits[1].message, "second commit");
    assert_eq!(commits[1].id, second);
    assert_eq!(commits[1].parents, vec![first.clone()]);
    assert_eq!(commits[1].short_id, second[..8]);
    assert_eq!(commits[0].parents, vec![second.clone()]);

    let branch = repository_info(&path).expect("repository info").branch;
    assert_eq!(commits[0].branches, vec![branch]);
    assert!(commits[1].branches.is_empty());

    let skipped = history(&path, None, 2, 10).expect("skipped history");
    assert_eq!(skipped.len(), 1);
    assert_eq!(skipped[0].message, "first commit");
    assert!(skipped[0].parents.is_empty());

    assert_eq!(history(&path, None, 0, 0).expect("clamped low").len(), 1);
    assert_eq!(history(&path, None, 0, 1000).expect("clamped high").len(), 3);

    let _ = dir;
}

#[test]
fn history_lists_every_branch_pointing_at_a_commit() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let oid = stage_and_commit(&path, "a.txt", "first commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let commit = repo.find_commit(git2::Oid::from_str(&oid).unwrap()).unwrap();
    repo.branch("feature/x", &commit, false).expect("create branch");

    let commits = history(&path, None, 0, 10).expect("history");
    let mut branches = commits[0].branches.clone();
    branches.sort();
    let mut expected = vec![
        repository_info(&path).unwrap().branch,
        "feature/x".to_owned(),
    ];
    expected.sort();
    assert_eq!(branches, expected);
}

#[test]
fn history_requires_commits() {
    let (_dir, path) = init_repo();
    let error = history(&path, None, 0, 10).unwrap_err();
    assert!(error.contains("HEAD"), "{error}");
}

#[test]
fn branch_history_walks_from_the_named_branch_only() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a
");
    let base = stage_and_commit(&path, "a.txt", "base commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let base_commit = repo.find_commit(git2::Oid::from_str(&base).unwrap()).unwrap();
    repo.branch("feature", &base_commit, false).expect("create feature");
    add_file(dir.path(), "b.txt", "b
");
    stage_and_commit(&path, "b.txt", "head only commit");

    let feature = branch_history(&path, "feature", None, 0, 10).expect("feature history");
    assert_eq!(feature.iter().map(|c| c.message.as_str()).collect::<Vec<_>>(), vec!["base commit"]);
    let head = history(&path, None, 0, 10).expect("head history");
    assert_eq!(head[0].message, "head only commit");
    assert!(branch_history(&path, "missing", None, 0, 10).is_err());
    let _ = dir;
}

#[test]
fn history_labels_remote_tracking_branches_but_not_origin_head() {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let oid = stage_and_commit(&path, "a.txt", "first commit");
    let repo = git2::Repository::open(dir.path()).unwrap();
    let commit = repo.find_commit(git2::Oid::from_str(&oid).unwrap()).unwrap();
    repo.remote("origin", "https://example.invalid/repo.git").expect("add origin");
    repo.reference("refs/remotes/origin/develop", commit.id(), true, "remote")
        .expect("create remote ref");
    repo.reference("refs/remotes/origin/HEAD", commit.id(), true, "remote")
        .expect("create origin HEAD ref");

    let commits = history(&path, None, 0, 10).expect("history");
    assert!(commits[0].branches.contains(&"origin/develop".to_owned()), "{:?}", commits[0].branches);
    assert!(!commits[0].branches.iter().any(|name| name.ends_with("/HEAD")), "{:?}", commits[0].branches);
    let _ = dir;
}
