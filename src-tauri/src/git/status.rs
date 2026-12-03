use git2::{Status, StatusOptions};
use std::path::Path;
use super::repository::open_repository;
use super::types::FileChange;

pub fn status(path: &str) -> Result<Vec<FileChange>, String> {
    let repo = open_repository(path)?;
    let mut options = StatusOptions::new();
    options
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .include_ignored(false)
        .renames_head_to_index(true)
        .renames_index_to_workdir(true);
    let statuses = repo
        .statuses(Some(&mut options))
        .map_err(|error| format!("Could not read Git status: {error}"))?;
    let mut changes = Vec::with_capacity(statuses.len());
    for entry in statuses.iter() {
        let status = entry.status();
        // `StatusEntry::path` is the old side of a rename; report the new path
        // so the entry can be diffed, staged and opened at its current location.
        let renamed_path = if status.contains(Status::INDEX_RENAMED) {
            entry
                .head_to_index()
                .and_then(|delta| delta.new_file().path().map(Path::to_path_buf))
        } else if status.contains(Status::WT_RENAMED) {
            entry
                .index_to_workdir()
                .and_then(|delta| delta.new_file().path().map(Path::to_path_buf))
        } else {
            None
        };
        let path = match renamed_path {
            Some(renamed_path) => renamed_path.to_string_lossy().replace('\\', "/"),
            None => match entry.path() {
                Some(path) => path.to_owned(),
                None => continue,
            },
        };
        let path = path.as_str();
        let staged = status.intersects(
            Status::INDEX_NEW
                | Status::INDEX_MODIFIED
                | Status::INDEX_DELETED
                | Status::INDEX_RENAMED
                | Status::INDEX_TYPECHANGE,
        );
        let unstaged = status.intersects(
            Status::WT_NEW
                | Status::WT_MODIFIED
                | Status::WT_DELETED
                | Status::WT_RENAMED
                | Status::WT_TYPECHANGE,
        );
        let conflicted = status.contains(Status::CONFLICTED);
        let kind = if conflicted {
            "conflicted"
        } else if status.contains(Status::WT_NEW) && !staged {
            "untracked"
        } else if status.intersects(Status::INDEX_DELETED | Status::WT_DELETED) {
            "deleted"
        } else if status.intersects(Status::INDEX_RENAMED | Status::WT_RENAMED) {
            "renamed"
        } else if status.intersects(Status::INDEX_NEW | Status::WT_NEW) {
            "added"
        } else if status.intersects(
            Status::INDEX_MODIFIED
                | Status::WT_MODIFIED
                | Status::INDEX_TYPECHANGE
                | Status::WT_TYPECHANGE,
        ) {
            "modified"
        } else {
            "changed"
        };
        changes.push(FileChange {
            path: path.to_owned(),
            kind: kind.to_owned(),
            staged: staged && !conflicted,
            unstaged: unstaged && !conflicted,
        });
    }
    changes.sort_by(|left, right| left.path.cmp(&right.path));
    Ok(changes)
}

#[cfg(test)]
mod tests;
