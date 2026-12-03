use git2::{BranchType, Repository, RepositoryState};
use super::branches::{checkout_commit_tree, require_clean_state};
use super::conflicts::conflicted_paths;
use super::repository::open_repository;
use super::status::status;
use super::types::MergeOutcome;

fn finish_merge_commit(repo: &mut Repository, fallback_message: &str) -> Result<(), String> {
    let mut merge_heads = Vec::new();
    repo.mergehead_foreach(|oid| {
        merge_heads.push(*oid);
        true
    })
    .map_err(|error| format!("Could not read merge heads: {error}"))?;
    let message = repo
        .message()
        .ok()
        .map(|message| message.trim().to_owned())
        .filter(|message| !message.is_empty())
        .unwrap_or_else(|| fallback_message.to_owned());
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    let tree_id = index
        .write_tree()
        .map_err(|error| format!("Could not write merged tree: {error}"))?;
    let tree = repo
        .find_tree(tree_id)
        .map_err(|error| format!("Could not read merged tree: {error}"))?;
    let signature = repo.signature().map_err(|error| {
        format!("Configure user.name and user.email before merging: {error}")
    })?;
    let head = repo
        .head()
        .and_then(|head| head.peel_to_commit())
        .map_err(|error| format!("Could not read HEAD commit: {error}"))?;
    let mut parents = vec![head];
    for oid in merge_heads {
        parents.push(
            repo.find_commit(oid)
                .map_err(|error| format!("Could not read merged commit: {error}"))?,
        );
    }
    let parents: Vec<&git2::Commit<'_>> = parents.iter().collect();
    repo.commit(Some("HEAD"), &signature, &signature, &message, &tree, &parents)
        .map_err(|error| format!("Could not create merge commit: {error}"))?;
    repo.cleanup_state()
        .map_err(|error| format!("Could not finish the merge: {error}"))
}

/// Merges a local or remote-tracking branch into the checked-out branch. Fast-forwards when possible,
/// otherwise creates a merge commit. On conflicts the repository is left in the merge state so the
/// conflicts can be resolved (or the merge aborted).
pub fn merge_branch(path: &str, name: &str) -> Result<MergeOutcome, String> {
    let mut repo = open_repository(path)?;
    require_clean_state(&repo, "merging")?;
    if repo.head_detached().unwrap_or(false) {
        return Err("Switch to a branch before merging".to_owned());
    }
    if status(path)?.iter().any(|change| change.staged) {
        return Err("Commit or unstage your staged changes before merging".to_owned());
    }
    let branch = repo
        .find_branch(name, BranchType::Local)
        .or_else(|_| repo.find_branch(name, BranchType::Remote))
        .map_err(|_| format!("Branch '{name}' was not found"))?;
    let their_commit = branch
        .get()
        .peel_to_commit()
        .map_err(|error| format!("Could not read '{name}': {error}"))?;
    let annotated = repo
        .reference_to_annotated_commit(branch.get())
        .map_err(|error| format!("Could not prepare merge: {error}"))?;
    let (analysis, _) = repo
        .merge_analysis(&[&annotated])
        .map_err(|error| format!("Could not analyse merge: {error}"))?;

    if analysis.is_up_to_date() {
        return Ok(MergeOutcome { result: "upToDate".to_owned(), conflicts: Vec::new() });
    }
    if analysis.is_fast_forward() {
        checkout_commit_tree(&repo, &their_commit)?;
        repo.head()
            .and_then(|mut head| head.set_target(their_commit.id(), &format!("merge {name}: fast-forward")))
            .map_err(|error| format!("Could not fast-forward: {error}"))?;
        return Ok(MergeOutcome { result: "fastForward".to_owned(), conflicts: Vec::new() });
    }
    if !analysis.is_normal() {
        return Err(format!("Cannot merge '{name}' into this branch"));
    }

    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.safe().allow_conflicts(true).conflict_style_merge(true);
    repo.merge(&[&annotated], None, Some(&mut checkout)).map_err(|error| {
        if error.code() == git2::ErrorCode::Conflict {
            "Your local changes would be overwritten. Commit or stash them first".to_owned()
        } else {
            format!("Could not merge '{name}': {error}")
        }
    })?;
    let conflicts = conflicted_paths(&repo)?;
    if !conflicts.is_empty() {
        return Ok(MergeOutcome { result: "conflicts".to_owned(), conflicts });
    }
    drop(annotated);
    drop(their_commit);
    drop(branch);
    finish_merge_commit(&mut repo, &format!("Merge branch '{name}'"))?;
    Ok(MergeOutcome { result: "merged".to_owned(), conflicts: Vec::new() })
}

/// Cancels a merge in progress and restores the checked-out branch to its pre-merge state.
pub fn merge_abort(path: &str) -> Result<(), String> {
    let repo = open_repository(path)?;
    if repo.state() != RepositoryState::Merge {
        return Err("There is no merge in progress".to_owned());
    }
    let head = repo
        .head()
        .and_then(|head| head.peel_to_commit())
        .map_err(|error| format!("Could not read HEAD commit: {error}"))?;
    repo.reset(head.as_object(), git2::ResetType::Hard, None)
        .map_err(|error| format!("Could not restore the branch: {error}"))?;
    repo.cleanup_state()
        .map_err(|error| format!("Could not clear the merge state: {error}"))
}

/// The prepared merge message (`MERGE_MSG`) while a merge is in progress, otherwise empty.
pub fn merge_message(path: &str) -> Result<String, String> {
    let repo = open_repository(path)?;
    if repo.state() != RepositoryState::Merge {
        return Ok(String::new());
    }
    Ok(repo.message().unwrap_or_default().trim().to_owned())
}

#[cfg(test)]
mod tests;
