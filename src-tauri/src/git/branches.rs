use git2::{BranchType, Repository, RepositoryState};
use super::repository::{open_repository, repository_info};
use super::types::{BranchInfo, RepositoryInfo};

pub(super) fn branch_labels(repo: &Repository) -> std::collections::HashMap<String, Vec<String>> {
    let mut labels = std::collections::HashMap::<String, Vec<String>>::new();
    if let Ok(branches) = repo.branches(None) {
        for branch in branches.flatten() {
            let (branch, _) = branch;
            let Some(name) = branch.name().ok().flatten() else {
                continue;
            };
            if name.ends_with("/HEAD") {
                continue;
            }
            let Some(oid) = branch.get().target() else {
                continue;
            };
            labels
                .entry(oid.to_string())
                .or_default()
                .push(name.to_owned());
        }
    }
    // Tags sit on their commit as "tag: <name>", the way git log --decorate shows them.
    if let Ok(tags) = repo.tag_names(None) {
        for tag in tags.iter().flatten() {
            let Ok(object) = repo.revparse_single(&format!("refs/tags/{tag}")) else {
                continue;
            };
            let Ok(commit) = object.peel_to_commit() else {
                continue;
            };
            labels
                .entry(commit.id().to_string())
                .or_default()
                .push(format!("tag: {tag}"));
        }
    }
    labels
}

/// What a local branch reports about its upstream.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct LocalFacts {
    pub upstream: Option<String>,
    pub ahead: Option<usize>,
    pub behind: Option<usize>,
}

/// Reads every local branch's upstream once: its name and the ahead/behind counts against it.
pub(super) fn local_branch_facts(repo: &Repository) -> std::collections::HashMap<String, LocalFacts> {
    let mut facts = std::collections::HashMap::new();
    let Ok(listed) = repo.branches(Some(BranchType::Local)) else {
        return facts;
    };
    for (branch, _) in listed.flatten() {
        let Some(name) = branch.name().ok().flatten().map(str::to_owned) else {
            continue;
        };
        let upstream = branch.upstream().ok();
        let (ahead, behind) = match (branch.get().target(), upstream.as_ref().and_then(|up| up.get().target())) {
            (Some(local_oid), Some(upstream_oid)) => repo
                .graph_ahead_behind(local_oid, upstream_oid)
                .map(|(ahead, behind)| (Some(ahead), Some(behind)))
                .unwrap_or((None, None)),
            _ => (None, None),
        };
        let upstream = upstream.and_then(|up| up.name().ok().flatten().map(str::to_owned));
        facts.insert(name, LocalFacts { upstream, ahead, behind });
    }
    facts
}

/// Local branches first, then remote-tracking branches, each sorted by name.
/// Local branches with an upstream report ahead/behind counts against it.
pub fn branches(path: &str) -> Result<Vec<BranchInfo>, String> {
    let repo = open_repository(path)?;
    let facts = local_branch_facts(&repo);
    let mut local = Vec::new();
    let mut remote = Vec::new();
    let listed = repo
        .branches(None)
        .map_err(|error| format!("Could not list branches: {error}"))?;
    for entry in listed {
        let (branch, branch_type) = entry.map_err(|error| format!("Could not read branch: {error}"))?;
        let Some(name) = branch.name().ok().flatten().map(str::to_owned) else {
            continue;
        };
        match branch_type {
            BranchType::Local => {
                let is_head = branch.is_head();
                let facts = facts.get(&name).cloned().unwrap_or_default();
                local.push(BranchInfo {
                    name,
                    is_remote: false,
                    is_head,
                    ahead: facts.ahead,
                    behind: facts.behind,
                    upstream: facts.upstream,
                });
            }
            BranchType::Remote => {
                if name.ends_with("/HEAD") {
                    continue;
                }
                remote.push(BranchInfo { name, is_remote: true, is_head: false, ahead: None, behind: None, upstream: None });
            }
        }
    }
    local.sort_by(|a, b| a.name.cmp(&b.name));
    remote.sort_by(|a, b| a.name.cmp(&b.name));
    local.extend(remote);
    Ok(local)
}

fn validate_branch_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Branch name cannot be empty".to_owned());
    }
    if trimmed != name || name.starts_with('-') || !git2::Branch::name_is_valid(name).unwrap_or(false) {
        return Err(format!("'{name}' is not a valid branch name"));
    }
    Ok(())
}

pub(super) fn require_clean_state(repo: &Repository, action: &str) -> Result<(), String> {
    if repo.state() == RepositoryState::Clean {
        Ok(())
    } else {
        Err(format!("Finish the operation in progress before {action}"))
    }
}

pub(super) fn checkout_commit_tree(repo: &Repository, commit: &git2::Commit<'_>) -> Result<(), String> {
    let mut options = git2::build::CheckoutBuilder::new();
    options.safe();
    repo.checkout_tree(commit.as_object(), Some(&mut options)).map_err(|error| {
        if error.code() == git2::ErrorCode::Conflict {
            "Your local changes would be overwritten. Commit or stash them first".to_owned()
        } else {
            format!("Could not check out: {error}")
        }
    })
}

/// Switches to a local branch. A remote-tracking name such as `origin/feature` creates (or reuses)
/// the matching local branch. The checkout is "safe": it refuses instead of overwriting local changes.
pub fn checkout_branch(path: &str, name: &str) -> Result<RepositoryInfo, String> {
    let repo = open_repository(path)?;
    require_clean_state(&repo, "switching branches")?;
    let local_name = if repo.find_branch(name, BranchType::Local).is_ok() {
        name.to_owned()
    } else {
        let remote = repo
            .find_branch(name, BranchType::Remote)
            .map_err(|_| format!("Branch '{name}' was not found"))?;
        let short = name.split_once('/').map(|(_, rest)| rest).unwrap_or(name).to_owned();
        if repo.find_branch(&short, BranchType::Local).is_err() {
            let commit = remote
                .get()
                .peel_to_commit()
                .map_err(|error| format!("Could not read '{name}': {error}"))?;
            let mut created = repo
                .branch(&short, &commit, false)
                .map_err(|error| format!("Could not create '{short}': {error}"))?;
            created.set_upstream(Some(name)).ok();
        }
        short
    };
    let branch = repo
        .find_branch(&local_name, BranchType::Local)
        .map_err(|error| format!("Could not find '{local_name}': {error}"))?;
    let reference_name = branch
        .get()
        .name()
        .ok_or_else(|| "Branch name is not valid UTF-8".to_owned())?
        .to_owned();
    let commit = branch
        .get()
        .peel_to_commit()
        .map_err(|error| format!("Could not read '{local_name}': {error}"))?;
    checkout_commit_tree(&repo, &commit)?;
    repo.set_head(&reference_name)
        .map_err(|error| format!("Could not move HEAD: {error}"))?;
    repository_info(path)
}

/// Checks out a commit by id: HEAD detaches there and the work tree shows that commit.
pub fn checkout_commit(path: &str, commit_id: &str) -> Result<RepositoryInfo, String> {
    let repo = open_repository(path)?;
    require_clean_state(&repo, "switching to a commit")?;
    let commit = repo
        .revparse_single(commit_id)
        .and_then(|object| object.peel_to_commit())
        .map_err(|error| format!("Commit '{commit_id}' was not found: {error}"))?;
    checkout_commit_tree(&repo, &commit)?;
    repo.set_head_detached(commit.id())
        .map_err(|error| format!("Could not move HEAD: {error}"))?;
    repository_info(path)
}

/// Creates a branch from `from` (a branch name or commit id; HEAD when absent), optionally checking it out.
pub fn create_branch(path: &str, name: &str, from: Option<&str>, checkout: bool) -> Result<RepositoryInfo, String> {
    validate_branch_name(name)?;
    let repo = open_repository(path)?;
    if repo.find_branch(name, BranchType::Local).is_ok() {
        return Err(format!("Branch '{name}' already exists"));
    }
    let commit = match from.map(str::trim).filter(|value| !value.is_empty()) {
        Some(revision) => repo
            .revparse_single(revision)
            .and_then(|object| object.peel_to_commit())
            .map_err(|_| format!("Could not find '{revision}'"))?,
        None => repo
            .head()
            .and_then(|head| head.peel_to_commit())
            .map_err(|_| "Make a first commit before creating branches".to_owned())?,
    };
    repo.branch(name, &commit, false)
        .map_err(|error| format!("Could not create '{name}': {error}"))?;
    if checkout {
        return checkout_branch(path, name);
    }
    repository_info(path)
}

/// Deletes a local branch. The checked-out branch is never deleted; an unmerged branch needs `force`.
pub fn delete_branch(path: &str, name: &str, force: bool) -> Result<(), String> {
    let repo = open_repository(path)?;
    let mut branch = repo
        .find_branch(name, BranchType::Local)
        .map_err(|_| format!("Local branch '{name}' was not found"))?;
    if branch.is_head() {
        return Err("Cannot delete the checked-out branch".to_owned());
    }
    if !force {
        let tip = branch.get().target();
        let head = repo.head().ok().and_then(|head| head.target());
        let merged = match (tip, head) {
            (Some(tip), Some(head)) => tip == head || repo.graph_descendant_of(head, tip).unwrap_or(false),
            _ => false,
        };
        if !merged {
            return Err(format!("Branch '{name}' is not fully merged"));
        }
    }
    branch
        .delete()
        .map_err(|error| format!("Could not delete '{name}': {error}"))
}

pub fn rename_branch(path: &str, old_name: &str, new_name: &str) -> Result<(), String> {
    validate_branch_name(new_name)?;
    let repo = open_repository(path)?;
    let mut branch = repo
        .find_branch(old_name, BranchType::Local)
        .map_err(|_| format!("Local branch '{old_name}' was not found"))?;
    branch
        .rename(new_name, false)
        .map(|_| ())
        .map_err(|error| format!("Could not rename '{old_name}': {error}"))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod facts_tests;
