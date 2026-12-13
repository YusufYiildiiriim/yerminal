use super::*;
use crate::git::test_support::{add_file, init_repo, stage_and_commit};
use git2::{Oid, Repository, Signature, Time};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;
use super::walk_cache::{WalkCache, WalkKey};

/// Commits `tree` with `parents` onto `update` (a ref name, or None for an unreferenced commit).
fn commit_at(repo: &Repository, update: Option<&str>, tree: &git2::Tree, parents: &[Oid], message: &str, when: i64) -> Oid {
    let signature = Signature::new("Yerminal Test", "test@yerminal.local", &Time::new(when, 0))
        .expect("signature");
    let parent_commits: Vec<git2::Commit> = parents
        .iter()
        .map(|oid| repo.find_commit(*oid).expect("parent commit"))
        .collect();
    let refs: Vec<&git2::Commit> = parent_commits.iter().collect();
    repo.commit(update, &signature, &signature, message, tree, &refs)
        .expect("create commit")
}

/// Four main commits, an eight-commit `feature` branch merged into main, then six more main
/// commits: 20 commits with one merge in the middle.
fn merged_fixture() -> (tempfile::TempDir, String) {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let root = stage_and_commit(&path, "a.txt", "root");
    let repo = Repository::open(dir.path()).expect("open repository");
    let tree = repo
        .find_commit(Oid::from_str(&root).expect("root oid"))
        .expect("root commit")
        .tree()
        .expect("root tree");

    let mut when = 1_700_000_000;
    let mut next_time = || {
        when += 60;
        when
    };
    let mut main_tip = Oid::from_str(&root).expect("root oid");
    for index in 0..4 {
        main_tip = commit_at(&repo, Some("HEAD"), &tree, &[main_tip], &format!("main {index}"), next_time());
    }
    let mut feature_tip = main_tip;
    for index in 0..8 {
        feature_tip = commit_at(&repo, Some("refs/heads/feature"), &tree, &[feature_tip], &format!("feature {index}"), next_time());
    }
    main_tip = commit_at(&repo, Some("HEAD"), &tree, &[main_tip, feature_tip], "merge feature", next_time());
    for index in 0..6 {
        main_tip = commit_at(&repo, Some("HEAD"), &tree, &[main_tip], &format!("after merge {index}"), next_time());
    }
    drop(tree);
    (dir, path)
}

fn ids(commits: &[CommitInfo]) -> Vec<String> {
    commits.iter().map(|commit| commit.id.clone()).collect()
}

/// Walks every page with the old skip-based paging.
fn offset_pages(path: &str, size: usize) -> Vec<String> {
    let mut all = Vec::new();
    let mut skip = 0;
    loop {
        let page = history(path, None, skip, size).expect("offset page");
        if page.is_empty() {
            break;
        }
        all.extend(ids(&page));
        skip += size;
    }
    all
}

/// Walks every page with the oid cursor: each page starts after the last commit of the previous one.
fn cursor_pages(path: &str, size: usize) -> Vec<String> {
    let mut all = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let page = history(path, cursor.as_deref(), 0, size).expect("cursor page");
        let Some(last) = page.last() else { break };
        cursor = Some(last.id.clone());
        all.extend(ids(&page));
    }
    all
}

#[test]
fn cursor_pages_match_offset_pages_across_a_merge() {
    let (_dir, path) = merged_fixture();
    let full = ids(&history(&path, None, 0, 100).expect("full history"));
    assert_eq!(full.len(), 20);

    let offset = offset_pages(&path, 4);
    let cursor = cursor_pages(&path, 4);
    assert_eq!(offset, full, "offset paging");
    assert_eq!(cursor, full, "cursor paging");
    assert_eq!(cursor.iter().collect::<HashSet<_>>().len(), cursor.len(), "duplicates");

    let commits = history(&path, None, 0, 100).expect("full history");
    assert!(commits.iter().any(|commit| commit.parents.len() == 2), "merge commit is in the walk");
}

#[test]
fn cursor_page_is_stable_when_a_commit_lands_on_top() {
    let (dir, path) = merged_fixture();
    let before = ids(&history(&path, None, 0, 100).expect("full history"));

    let first = history(&path, None, 0, 4).expect("first page");
    let cursor = first.last().expect("first page has commits").id.clone();
    add_file(dir.path(), "new.txt", "new\n");
    stage_and_commit(&path, "new.txt", "new top commit");

    let next = history(&path, Some(&cursor), 0, 4).expect("next page after new commit");
    assert_eq!(ids(&next), before[4..8].to_vec(), "cursor page has no gap or duplicate");

    let shifted = history(&path, None, 4, 4).expect("offset page after new commit");
    assert_eq!(ids(&shifted)[0], before[3], "offset paging repeats a commit once the top moves");
}

#[test]
fn cursor_rejects_malformed_and_unreachable_commits() {
    let (_dir, path) = merged_fixture();
    let malformed = history(&path, Some("not-a-commit"), 0, 4).unwrap_err();
    assert!(malformed.contains("Invalid history cursor"), "{malformed}");

    let unknown = "0123456789abcdef0123456789abcdef01234567";
    let unreachable = history(&path, Some(unknown), 0, 4).unwrap_err();
    assert!(unreachable.contains("not in this history"), "{unreachable}");
}

#[test]
fn branch_history_cursor_pages_match_the_full_branch_walk() {
    let (_dir, path) = merged_fixture();
    let feature_all = ids(&branch_history(&path, "feature", None, 0, 100).expect("feature history"));
    assert_eq!(feature_all.len(), 13, "feature reaches its eight commits, the fork and the root");

    let first = branch_history(&path, "feature", None, 0, 3).expect("first page");
    let cursor = first.last().expect("first page has commits").id.clone();
    let second = branch_history(&path, "feature", Some(&cursor), 0, 3).expect("second page");
    let mut paged = ids(&first);
    paged.extend(ids(&second));
    assert_eq!(paged, feature_all[..6].to_vec());
}

#[test]
fn deep_page_latency_offset_versus_cursor() {
    const COMMITS: i64 = 2500;
    const SIZE: usize = 50;
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let root = stage_and_commit(&path, "a.txt", "root");
    let repo = Repository::open(dir.path()).expect("open repository");
    let tree = repo
        .find_commit(Oid::from_str(&root).expect("root oid"))
        .expect("root commit")
        .tree()
        .expect("root tree");
    let mut tip = Oid::from_str(&root).expect("root oid");
    for index in 0..COMMITS {
        tip = commit_at(&repo, None, &tree, &[tip], &format!("synthetic {index}"), 1_700_000_000 + index * 60);
    }
    let head_ref = repo.head().expect("head").name().expect("head name").to_owned();
    repo.reference(&head_ref, tip, true, "synthetic history").expect("move branch to synthetic tip");
    drop(tree);

    // Cursor for a page that starts after `position` commits, found with 100-commit cursor pages.
    let cursor_at = |position: usize| -> String {
        let mut seen = 0;
        let mut cursor: Option<String> = None;
        loop {
            let page = history(&path, cursor.as_deref(), 0, 100).expect("cursor walk");
            if seen + page.len() >= position {
                return page[position - seen - 1].id.clone();
            }
            seen += page.len();
            cursor = Some(page.last().expect("walk continues").id.clone());
        }
    };

    let mut report = String::new();
    for (label, page) in [("page 3", 2usize), ("page 40", 39usize)] {
        let skip = page * SIZE;
        let started = Instant::now();
        let by_offset = history(&path, None, skip, SIZE).expect("offset page");
        let offset_time = started.elapsed();

        let cursor = cursor_at(skip);
        let started = Instant::now();
        let by_cursor = history(&path, Some(&cursor), 0, SIZE).expect("cursor page");
        let cursor_time = started.elapsed();

        assert_eq!(ids(&by_cursor), ids(&by_offset), "{label} matches");
        report.push_str(&format!(" {label}: offset {offset_time:?}, cursor {cursor_time:?};"));
    }
    eprintln!("TIMING history over {COMMITS} commits:{report}");
}

#[test]
fn pages_reuse_one_cached_walk_until_head_moves() {
    let (dir, path) = merged_fixture();
    let repo = Repository::open(dir.path()).expect("open repository");
    let first = head_walk(&repo, &path).expect("first walk");
    let again = head_walk(&repo, &path).expect("second walk");
    assert!(Arc::ptr_eq(&first, &again), "same HEAD reuses the sorted walk");

    add_file(dir.path(), "new.txt", "new\n");
    stage_and_commit(&path, "new.txt", "new top commit");
    let repo = Repository::open(dir.path()).expect("reopen repository");
    let after = head_walk(&repo, &path).expect("walk after commit");
    assert!(!Arc::ptr_eq(&first, &after), "a moved HEAD walks again");
    assert_eq!(after.len(), first.len() + 1);
}

#[test]
fn cached_walk_is_replaced_when_the_upstream_moves() {
    let (dir, path) = merged_fixture();
    let repo = Repository::open(dir.path()).expect("open repository");
    let before = head_walk(&repo, &path).expect("walk before upstream");
    let head = repo.head().expect("head").target().expect("head oid");
    let branch = repo.head().expect("head").shorthand().expect("branch name").to_owned();
    repo.remote("origin", "https://example.invalid/yerminal-test.git").expect("add remote");
    repo.reference(&format!("refs/remotes/origin/{branch}"), head, true, "test upstream")
        .expect("create remote-tracking ref");
    {
        let mut config = repo.config().expect("repository config");
        config.set_str(&format!("branch.{branch}.remote"), "origin").expect("set remote");
        config.set_str(&format!("branch.{branch}.merge"), &format!("refs/heads/{branch}")).expect("set merge");
    }

    let after = head_walk(&repo, &path).expect("walk after upstream");
    assert!(!Arc::ptr_eq(&before, &after), "a new upstream is a new cache key");
    assert_eq!(after.len(), before.len());
}

#[test]
fn walk_cache_keeps_only_the_most_recently_used_walks() {
    let key = |byte: u8| WalkKey {
        path: "repo".to_owned(),
        head: Oid::from_bytes(&[byte; 20]).expect("oid"),
        upstream: None,
    };
    let mut cache = WalkCache::new(2);
    cache.put(key(1), Vec::new());
    cache.put(key(2), Vec::new());
    assert!(cache.get(&key(1)).is_some(), "first walk is cached");
    cache.put(key(3), Vec::new());

    assert!(cache.get(&key(2)).is_none(), "least recently used walk is evicted");
    assert!(cache.get(&key(1)).is_some());
    assert!(cache.get(&key(3)).is_some());
    assert_eq!(cache.len(), 2);
}

#[test]
fn upstream_walk_is_cached_per_upstream_tip() {
    let (dir, path) = merged_fixture();
    let repo = Repository::open(dir.path()).expect("open repository");
    let tip = repo.head().expect("head").target().expect("head oid");
    let first = cached_walk(&repo, &path, tip, Some(tip)).expect("upstream walk");
    let again = cached_walk(&repo, &path, tip, Some(tip)).expect("upstream walk again");
    assert!(Arc::ptr_eq(&first, &again), "same upstream reuses the walk");
    assert_eq!(ids(&pushed_history(&path, 0, 4).expect("pushed page").commits), ids(&history(&path, None, 0, 4).expect("head page")), "pushed page reads the same walk");
}

#[test]
fn all_history_includes_unmerged_branches() {
    let (_dir, path) = merged_fixture();
    let repo = Repository::open(&path).expect("open repository");
    let head = repo.head().expect("head").peel_to_commit().expect("head commit");
    let tree = head.tree().expect("tree");
    commit_at(&repo, Some("refs/heads/side"), &tree, &[head.id()], "side only", 1_800_000_000);
    let head_only = history(&path, None, 0, 100).expect("head history");
    let all = all_history(&path, None, 0, 100).expect("all history");
    assert_eq!(all.len(), head_only.len() + 1);
    assert!(all.iter().any(|commit| commit.message.starts_with("side only")));
}
