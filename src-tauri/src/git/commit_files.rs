use git2::{Delta, DiffOptions, Oid, Patch, Repository};
use std::path::Path;
use super::diff::print_patch;
use super::paths::is_repo_relative_path;
use super::repository::open_repository;
use super::types::{CommitFileChange, CommitFileContent};

pub fn commit_files(path: &str, commit_id: &str) -> Result<Vec<CommitFileChange>, String> {
    let repo = open_repository(path)?;
    let commit = find_commit(&repo, commit_id)?;
    let diff = commit_diff(&repo, &commit, None)?;
    let mut files = Vec::new();
    for (index, delta) in diff.deltas().enumerate() {
        let Some(path) = delta.new_file().path().or_else(|| delta.old_file().path()) else {
            continue;
        };
        let kind = match delta.status() {
            Delta::Added => "added",
            Delta::Deleted => "deleted",
            Delta::Renamed => "renamed",
            Delta::Copied => "copied",
            Delta::Typechange => "typechanged",
            _ => "modified",
        };
        // Binary files and unreadable patches report no line counts.
        let (additions, deletions) = match Patch::from_diff(&diff, index) {
            Ok(Some(patch)) => {
                let (_, additions, deletions) = patch
                    .line_stats()
                    .map_err(|error| format!("Could not count changed lines: {error}"))?;
                (additions, deletions)
            }
            _ => (0, 0),
        };
        files.push(CommitFileChange {
            path: path.to_string_lossy().into_owned(),
            kind: kind.to_owned(),
            additions,
            deletions,
        });
    }
    files.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(files)
}

pub fn commit_file_diff(path: &str, commit_id: &str, file_path: &str) -> Result<String, String> {
    if !is_repo_relative_path(file_path) {
        return Err("Invalid repository-relative file path".to_owned());
    }
    let repo = open_repository(path)?;
    let commit = find_commit(&repo, commit_id)?;
    let diff = commit_diff(&repo, &commit, Some(file_path))?;
    print_patch(&diff, "commit diff")
}

pub fn commit_file_content(
    path: &str,
    commit_id: &str,
    file_path: &str,
) -> Result<CommitFileContent, String> {
    if !is_repo_relative_path(file_path) {
        return Err("Invalid repository-relative file path".to_owned());
    }
    let repo = open_repository(path)?;
    let commit = find_commit(&repo, commit_id)?;
    let commit_tree = commit
        .tree()
        .map_err(|error| format!("Could not read commit tree: {error}"))?;
    let requested_path = Path::new(file_path);

    let short_id = commit.id().to_string();
    let short_id = &short_id[..short_id.len().min(8)];
    let (tree, source_label) = if commit_tree.get_path(requested_path).is_ok() {
        (commit_tree, format!("Commit {short_id} snapshot"))
    } else {
        let parent = commit
            .parent(0)
            .map_err(|_| "The file does not exist in this commit or its parent".to_owned())?;
        let parent_tree = parent
            .tree()
            .map_err(|error| format!("Could not read parent commit tree: {error}"))?;
        if parent_tree.get_path(requested_path).is_err() {
            return Err("The file does not exist in this commit or its parent".to_owned());
        }
        (
            parent_tree,
            format!("Parent of {short_id} · deleted in commit"),
        )
    };

    let entry = tree
        .get_path(requested_path)
        .map_err(|error| format!("Could not find file in commit tree: {error}"))?;
    let object = entry
        .to_object(&repo)
        .map_err(|error| format!("Could not read commit file: {error}"))?;
    let blob = object
        .peel_to_blob()
        .map_err(|_| "This commit entry is not a regular text file".to_owned())?;
    if blob.size() as u64 > crate::workspace_fs::MAX_PREVIEW_BYTES {
        return Err("File is too large to preview (maximum 1 MiB)".to_owned());
    }
    let bytes = blob.content();
    if bytes.contains(&0) {
        return Err("Binary file preview is unavailable".to_owned());
    }
    let content = String::from_utf8(bytes.to_vec())
        .map_err(|_| "This file is not valid UTF-8 text".to_owned())?;
    Ok(CommitFileContent {
        content,
        source_label,
    })
}

pub(super) fn find_commit<'repo>(
    repo: &'repo Repository,
    commit_id: &str,
) -> Result<git2::Commit<'repo>, String> {
    let oid = Oid::from_str(commit_id).map_err(|error| format!("Invalid commit ID: {error}"))?;
    repo.find_commit(oid)
        .map_err(|error| format!("Could not read commit {commit_id}: {error}"))
}

fn commit_diff<'repo>(
    repo: &'repo Repository,
    commit: &git2::Commit<'repo>,
    file_path: Option<&str>,
) -> Result<git2::Diff<'repo>, String> {
    let commit_tree = commit
        .tree()
        .map_err(|error| format!("Could not read commit tree: {error}"))?;
    let parent_tree = if commit.parent_count() == 0 {
        None
    } else {
        Some(
            commit
                .parent(0)
                .and_then(|parent| parent.tree())
                .map_err(|error| format!("Could not read parent commit tree: {error}"))?,
        )
    };
    let mut options = DiffOptions::new();
    options.context_lines(3);
    if let Some(file_path) = file_path {
        options.pathspec(file_path).disable_pathspec_match(true);
    }
    repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&commit_tree), Some(&mut options))
        .map_err(|error| format!("Could not create commit diff: {error}"))
}

#[cfg(test)]
mod tests;
