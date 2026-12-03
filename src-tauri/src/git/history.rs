use git2::{BranchType, Oid, Repository};
use super::branches::branch_labels;
use super::repository::open_repository;
use super::types::{CommitInfo, HistoryPage};

/// One page of HEAD's history, newest first. `after` starts the page just past that commit (the
/// last commit of the previous page); `skip` then drops more commits from there.
pub fn history(path: &str, after: Option<&str>, skip: usize, limit: usize) -> Result<Vec<CommitInfo>, String> {
    let repo = open_repository(path)?;
    let mut walk = repo
        .revwalk()
        .map_err(|error| format!("Could not open commit history: {error}"))?;
    walk.push_head()
        .map_err(|error| format!("Could not read repository HEAD: {error}"))?;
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
    let mut walk = repo
        .revwalk()
        .map_err(|error| format!("Could not open commit history: {error}"))?;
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
    let mut walk = repo
        .revwalk()
        .map_err(|error| format!("Could not open commit history: {error}"))?;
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
    let mut walk = repo
        .revwalk()
        .map_err(|error| format!("Could not open commit history: {error}"))?;
    walk.push(target)
        .map_err(|error| format!("Could not read branch history: {error}"))?;
    let commits = collect_history(&repo, walk, None, skip, limit)?;
    Ok(HistoryPage { upstream, commits })
}

/// Walks in topological-then-time order (children before parents, so the graph stays stable).
/// `after` is the cursor: the walk skips every commit up to and including it, without building
/// their details. libgit2 cannot seek, so the walk still starts at the top; what the cursor fixes
/// is paging drift, since commits added above the page no longer shift it.
fn collect_history(
    repo: &Repository,
    mut walk: git2::Revwalk,
    after: Option<&str>,
    skip: usize,
    limit: usize,
) -> Result<Vec<CommitInfo>, String> {
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(|error| format!("Could not sort commit history: {error}"))?;
    if let Some(cursor) = after {
        let cursor = Oid::from_str(cursor).map_err(|_| "Invalid history cursor".to_owned())?;
        let mut found = false;
        for oid in walk.by_ref() {
            if oid.map_err(|error| format!("Could not read commit: {error}"))? == cursor {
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
        let oid = oid.map_err(|error| format!("Could not read commit: {error}"))?;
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
