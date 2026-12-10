use git2::{Repository, RepositoryState};
use std::path::Path;
use super::types::RepositoryInfo;

pub(crate) fn open_repository(path: &str) -> Result<Repository, String> {
    let path = crate::display_path::canonicalize(Path::new(path))
        .map_err(|error| format!("Cannot open folder: {error}"))?;
    Repository::discover(path).map_err(|error| format!("No Git repository found: {error}"))
}

pub fn repository_info(path: &str) -> Result<RepositoryInfo, String> {
    let repo = open_repository(path)?;
    let root = repo
        .workdir()
        .unwrap_or_else(|| repo.path())
        .to_string_lossy()
        .into_owned();
    let branch = head_label(&repo);
    let state = match repo.state() {
        RepositoryState::Clean => "clean",
        RepositoryState::Merge => "merge in progress",
        RepositoryState::Revert => "revert in progress",
        RepositoryState::RevertSequence => "revert sequence in progress",
        RepositoryState::CherryPick => "cherry-pick in progress",
        RepositoryState::CherryPickSequence => "cherry-pick sequence in progress",
        RepositoryState::Bisect => "bisect in progress",
        RepositoryState::Rebase => "rebase in progress",
        RepositoryState::RebaseInteractive => "interactive rebase in progress",
        RepositoryState::RebaseMerge => "rebase merge in progress",
        RepositoryState::ApplyMailbox => "mailbox apply in progress",
        RepositoryState::ApplyMailboxOrRebase => "mailbox apply or rebase in progress",
    }
    .to_owned();
    let (head_oid, upstream_oid) = head_and_upstream_oids(&repo);
    Ok(RepositoryInfo {
        root,
        branch,
        state,
        head_oid,
        upstream_oid,
    })
}

/// HEAD's commit and the commit of the checked-out branch's upstream, as hex ids.
fn head_and_upstream_oids(repo: &Repository) -> (Option<String>, Option<String>) {
    let Ok(head) = repo.head() else { return (None, None) };
    let head_oid = head.target().map(|oid| oid.to_string());
    let upstream_oid = if head.is_branch() {
        git2::Branch::wrap(head)
            .upstream()
            .ok()
            .and_then(|upstream| upstream.get().target())
            .map(|oid| oid.to_string())
    } else {
        None
    };
    (head_oid, upstream_oid)
}

/// Branch label for HEAD: the branch name (also for an unborn branch with no
/// commits yet), or "(detached HEAD)" when HEAD points directly at a commit.
fn head_label(repo: &Repository) -> String {
    const DETACHED: &str = "(detached HEAD)";
    if repo.head_detached().unwrap_or(false) {
        return DETACHED.to_owned();
    }
    let Ok(head) = repo.find_reference("HEAD") else {
        return DETACHED.to_owned();
    };
    match head.symbolic_target() {
        Some(target) => target
            .strip_prefix("refs/heads/")
            .unwrap_or(target)
            .to_owned(),
        None => DETACHED.to_owned(),
    }
}

#[cfg(test)]
mod tests;
