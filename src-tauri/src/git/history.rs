use std::sync::Arc;
use git2::{BranchType, Oid, Repository};
use super::branches::branch_labels;
use super::repository::open_repository;
use super::types::{CommitInfo, HistoryPage};
use walk_cache::WalkKey;

mod walk_cache;

/// One page of HEAD's history, newest first. `after` starts the page just past that commit (the
/// last commit of the previous page); `skip` then drops more commits from there.
pub fn history(path: &str, after: Option<&str>, skip: usize, limit: usize) -> Result<Vec<CommitInfo>, String> {
    let repo = open_repository(path)?;
    let walk = head_walk(&repo, path)?;
    collect_history(&repo, walk.iter().copied().map(Ok), after, skip, limit)
}

/// History reachable from every local and remote-tracking branch plus HEAD, newest first (the Git Graph view).
pub fn all_history(path: &str, after: Option<&str>, skip: usize, limit: usize) -> Result<Vec<CommitInfo>, String> {
    let repo = open_repository(path)?;
    let mut walk = sorted_walk(&repo)?;
    walk.push_glob("refs/heads/*").map_err(|error| format!("Could not read branches: {error}"))?;
    walk.push_glob("refs/remotes/*").map_err(|error| format!("Could not read branches: {error}"))?;
    let _ = walk.push_head();
    collect_history(&repo, walk, after, skip, limit)
}

/// History reachable from one local or remote-tracking branch (e.g. "main", "origin/main").
pub fn branch_history(path: &str, branch: &str, after: Option<&str>, skip: usize, limit: usize) -> Result<Vec<CommitInfo>, String> {
    let repo = open_repository(path)?;
    let found = repo
        .find_branch(branch, BranchType::Local)
        .or_else(|_| repo.find_branch(branch, BranchType::Remote))
        .map_err(|_| format!("Branch not found: {branch}"))?;
    let target = found
        .get()
        .peel_to_commit()
        .map_err(|error| format!("Could not read branch {branch}: {error}"))?
        .id();
    let mut walk = sorted_walk(&repo)?;
    walk.push(target)
        .map_err(|error| format!("Could not read branch {branch}: {error}"))?;
    collect_history(&repo, walk, after, skip, limit)
}

/// Commits the checked-out branch has that its upstream does not (`git log @{u}..HEAD`), newest first.
/// Empty when HEAD is detached or unborn, has no upstream, or is not ahead.
pub fn outgoing_commits(path: &str) -> Result<Vec<CommitInfo>, String> {
    const OUTGOING_LIMIT: usize = 100;
    let repo = open_repository(path)?;
    let Ok(head) = repo.head() else { return Ok(Vec::new()) };
    if !head.is_branch() {
        return Ok(Vec::new());
    }
    let local = git2::Branch::wrap(head);
    let Ok(upstream) = local.upstream() else { return Ok(Vec::new()) };
    let (Some(local_target), Some(upstream_target)) = (local.get().target(), upstream.get().target()) else {
        return Ok(Vec::new());
    };
    let mut walk = sorted_walk(&repo)?;
    walk.push(local_target)
        .map_err(|error| format!("Could not read branch history: {error}"))?;
    walk.hide(upstream_target)
        .map_err(|error| format!("Could not compare with upstream: {error}"))?;
    collect_history(&repo, walk, None, 0, OUTGOING_LIMIT)
}

/// One page of the commits the checked-out branch has already pushed: history reachable from its upstream, newest first.
/// Without an upstream the page reports `upstream: None` and carries the HEAD history instead.
pub fn pushed_history(path: &str, skip: usize, limit: usize) -> Result<HistoryPage, String> {
    let repo = open_repository(path)?;
    let Ok(head) = repo.head() else {
        return Ok(HistoryPage { upstream: None, commits: Vec::new() });
    };
    let head_target = head.target();
    let (upstream, target) = if head.is_branch() {
        match git2::Branch::wrap(head).upstream() {
            Ok(upstream) => (
                upstream.get().shorthand().map(str::to_owned),
                upstream.get().target(),
            ),
            Err(_) => (None, head_target),
        }
    } else {
        (None, head_target)
    };
    let Some(target) = target else {
        return Ok(HistoryPage { upstream, commits: Vec::new() });
    };
    let walk = cached_walk(&repo, path, target, upstream_oid(&repo))?;
    let commits = collect_history(&repo, walk.iter().copied().map(Ok), None, skip, limit)?;
    Ok(HistoryPage { upstream, commits })
}

/// The sorted walk of HEAD's history, reused across pages. It is read again only when HEAD or the
/// upstream oid differs from a cached walk for this repository.
pub(super) fn head_walk(repo: &Repository, path: &str) -> Result<Arc<Vec<Oid>>, String> {
    let head = repo
        .head()
        .map_err(|error| format!("Could not read repository HEAD: {error}"))?;
    let head_oid = head
        .target()
        .ok_or_else(|| "Could not read repository HEAD: HEAD has no commit".to_owned())?;
    cached_walk(repo, path, head_oid, upstream_oid(repo))
}

/// The sorted walk from `start`, cached per repository under (`start`, `upstream`). A walk is read
/// again only when that pair changes, so moving HEAD or the upstream starts a new walk.
pub(super) fn cached_walk(repo: &Repository, path: &str, start: Oid, upstream: Option<Oid>) -> Result<Arc<Vec<Oid>>, String> {
    let key = WalkKey {
        path: path.to_owned(),
        head: start,
        upstream,
    };
    if let Some(walk) = walk_cache::shared().get(&key) {
        return Ok(walk);
    }
    let mut walk = sorted_walk(repo)?;
    walk.push(start)
        .map_err(|error| format!("Could not read branch history: {error}"))?;
    let oids = walk
        .map(|oid| oid.map_err(|error| format!("Could not read commit: {error}")))
        .collect::<Result<Vec<Oid>, String>>()?;
    Ok(walk_cache::shared().put(key, oids))
}

/// Target of the checked-out branch's upstream, or None when HEAD is detached or has no upstream.
fn upstream_oid(repo: &Repository) -> Option<Oid> {
    let head = repo.head().ok()?;
    if !head.is_branch() {
        return None;
    }
    git2::Branch::wrap(head).upstream().ok()?.get().target()
}

/// A revwalk in topological-then-time order (children before parents, so the graph stays stable).
fn sorted_walk(repo: &Repository) -> Result<git2::Revwalk<'_>, String> {
    let mut walk = repo
        .revwalk()
        .map_err(|error| format!("Could not open commit history: {error}"))?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(|error| format!("Could not sort commit history: {error}"))?;
    Ok(walk)
}

/// Builds one page from an already sorted walk. `after` is the cursor: the page skips every commit
/// up to and including it, without building their details. Commit ids are scanned, not read, so a
/// cursor costs one pass over ids, and a cached walk makes that pass free of revwalk work.
fn collect_history(
    repo: &Repository,
    walk: impl Iterator<Item = Result<Oid, git2::Error>>,
    after: Option<&str>,
    skip: usize,
    limit: usize,
) -> Result<Vec<CommitInfo>, String> {
    let mut walk = walk.map(|oid| oid.map_err(|error| format!("Could not read commit: {error}")));
    if let Some(cursor) = after {
        let cursor = Oid::from_str(cursor).map_err(|_| "Invalid history cursor".to_owned())?;
        let mut found = false;
        for oid in walk.by_ref() {
            if oid? == cursor {
                found = true;
                break;
            }
        }
        if !found {
            return Err(format!("Cursor commit {cursor} is not in this history"));
        }
    }
    let branches = branch_labels(repo);
    let mut commits = Vec::new();
    for oid in walk.skip(skip).take(limit.clamp(1, 100)) {
        let oid = oid?;
        let commit = repo
            .find_commit(oid)
            .map_err(|error| format!("Could not read commit {oid}: {error}"))?;
        let id = oid.to_string();
        commits.push(CommitInfo {
            short_id: id.chars().take(8).collect(),
            branches: branches.get(&id).cloned().unwrap_or_default(),
            id,
            message: commit.summary().unwrap_or("(no message)").to_owned(),
            author: commit
                .author()
                .name()
                .unwrap_or("Unknown author")
                .to_owned(),
            timestamp: commit.time().seconds(),
            parents: commit
                .parent_ids()
                .map(|parent| parent.to_string())
                .collect(),
        });
    }
    Ok(commits)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod cursor_tests;
