use std::fs;
use git2::{Oid, Repository};
use std::path::Path;
use super::commit_files::find_commit;
use super::paths::{is_repo_relative_path, validated_worktree_path};
use super::repository::open_repository;
use super::types::DiffVersions;

enum Side {
    Absent,
    Text(String),
    Binary,
    TooLarge,
}

fn classify_bytes(bytes: &[u8]) -> Side {
    if bytes.len() as u64 > crate::workspace_fs::MAX_PREVIEW_BYTES {
        return Side::TooLarge;
    }
    if bytes.contains(&0) {
        return Side::Binary;
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => Side::Text(text.to_owned()),
        Err(_) => Side::Binary,
    }
}

fn blob_side(repo: &Repository, oid: Oid) -> Result<Side, String> {
    let blob = repo
        .find_blob(oid)
        .map_err(|error| format!("Could not read file content: {error}"))?;
    if blob.size() as u64 > crate::workspace_fs::MAX_PREVIEW_BYTES {
        return Ok(Side::TooLarge);
    }
    Ok(classify_bytes(blob.content()))
}

fn tree_side(repo: &Repository, tree: Option<&git2::Tree>, file_path: &str) -> Result<Side, String> {
    let Some(tree) = tree else {
        return Ok(Side::Absent);
    };
    match tree.get_path(Path::new(file_path)) {
        Ok(entry) if entry.kind() == Some(git2::ObjectType::Blob) => blob_side(repo, entry.id()),
        Ok(_) => Ok(Side::Binary),
        Err(_) => Ok(Side::Absent),
    }
}

fn index_side(repo: &Repository, file_path: &str) -> Result<Side, String> {
    let index = repo
        .index()
        .map_err(|error| format!("Could not read Git index: {error}"))?;
    match index.get_path(Path::new(file_path), 0) {
        Some(entry) => blob_side(repo, entry.id),
        None => Ok(Side::Absent),
    }
}

fn worktree_side(repo: &Repository, file_path: &str) -> Result<Side, String> {
    let relative = validated_worktree_path(repo, file_path)?;
    let workdir = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?;
    let full = workdir.join(relative);
    // A symlink inside the worktree may point at any file on disk; never read through it.
    match fs::symlink_metadata(&full) {
        Ok(link) if link.file_type().is_symlink() => {
            return Err("Symbolic links cannot be previewed in Git Changes".to_owned());
        }
        Ok(_) => {}
        Err(_) => return Ok(Side::Absent),
    }
    let metadata = match fs::metadata(&full) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(Side::Absent),
    };
    if !metadata.is_file() {
        return Ok(Side::Binary);
    }
    if metadata.len() > crate::workspace_fs::MAX_PREVIEW_BYTES {
        return Ok(Side::TooLarge);
    }
    let bytes = fs::read(&full).map_err(|error| format!("Could not read file: {error}"))?;
    Ok(classify_bytes(&bytes))
}

fn versions_from_sides(original: Side, modified: Side) -> DiffVersions {
    let binary = matches!(original, Side::Binary) || matches!(modified, Side::Binary);
    let too_large = matches!(original, Side::TooLarge) || matches!(modified, Side::TooLarge);
    let text = |side: Side| match side {
        Side::Text(text) => text,
        _ => String::new(),
    };
    DiffVersions {
        original: text(original),
        modified: text(modified),
        binary,
        too_large,
    }
}

/// Unstaged compares the index with the worktree; staged compares HEAD with the index.
pub fn diff_versions(path: &str, file_path: &str, staged: bool) -> Result<DiffVersions, String> {
    if !is_repo_relative_path(file_path) {
        return Err("Invalid repository-relative file path".to_owned());
    }
    let repo = open_repository(path)?;
    let (original, modified) = if staged {
        let head = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
        (
            tree_side(&repo, head.as_ref(), file_path)?,
            index_side(&repo, file_path)?,
        )
    } else {
        (index_side(&repo, file_path)?, worktree_side(&repo, file_path)?)
    };
    Ok(versions_from_sides(original, modified))
}

/// A commit's file compared with its first parent (an empty side for a root commit).
pub fn commit_file_versions(
    path: &str,
    commit_id: &str,
    file_path: &str,
) -> Result<DiffVersions, String> {
    if !is_repo_relative_path(file_path) {
        return Err("Invalid repository-relative file path".to_owned());
    }
    let repo = open_repository(path)?;
    let commit = find_commit(&repo, commit_id)?;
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
    Ok(versions_from_sides(
        tree_side(&repo, parent_tree.as_ref(), file_path)?,
        tree_side(&repo, Some(&commit_tree), file_path)?,
    ))
}

#[cfg(test)]
mod tests;
