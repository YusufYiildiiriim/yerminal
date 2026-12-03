use std::fs;
use git2::Repository;
use super::paths::validated_worktree_path;
use super::repository::open_repository;

pub(super) fn conflicted_paths(repo: &Repository) -> Result<Vec<String>, String> {
    let index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    let mut paths = Vec::new();
    let conflicts = index
        .conflicts()
        .map_err(|error| format!("Could not read conflicts: {error}"))?;
    for conflict in conflicts {
        let conflict = conflict.map_err(|error| format!("Could not read conflict: {error}"))?;
        let entry = conflict.our.or(conflict.their).or(conflict.ancestor);
        if let Some(entry) = entry {
            paths.push(String::from_utf8_lossy(&entry.path).replace('\\', "/"));
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}

/// Resolves one conflicted file. `ours` and `theirs` take that side's version (or its deletion);
/// `merged` accepts the file as edited and refuses while conflict markers remain.
pub fn resolve_conflict(path: &str, file_path: &str, side: &str) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relative = validated_worktree_path(&repo, file_path)?;
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    let wanted = relative.to_string_lossy().replace('\\', "/");
    let conflict = index
        .conflicts()
        .map_err(|error| format!("Could not read conflicts: {error}"))?
        .filter_map(Result::ok)
        .find(|conflict| {
            [&conflict.our, &conflict.their, &conflict.ancestor]
                .into_iter()
                .flatten()
                .any(|entry| String::from_utf8_lossy(&entry.path).replace('\\', "/") == wanted)
        })
        .ok_or_else(|| "This file has no merge conflict".to_owned())?;
    let worktree_file = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?
        .join(&relative);

    match side {
        "ours" | "theirs" => {
            let entry = if side == "ours" { conflict.our } else { conflict.their };
            match entry {
                Some(entry) => {
                    let blob = repo
                        .find_blob(entry.id)
                        .map_err(|error| format!("Could not read the {side} version: {error}"))?;
                    fs::write(&worktree_file, blob.content())
                        .map_err(|error| format!("Could not write the file: {error}"))?;
                    index
                        .add_path(&relative)
                        .map_err(|error| format!("Could not stage the file: {error}"))?;
                }
                None => {
                    // That side deleted the file.
                    if worktree_file.exists() {
                        fs::remove_file(&worktree_file)
                            .map_err(|error| format!("Could not remove the file: {error}"))?;
                    }
                    index
                        .remove_path(&relative)
                        .map_err(|error| format!("Could not stage the deletion: {error}"))?;
                }
            }
        }
        "merged" => {
            if worktree_file.exists() {
                let text = fs::read(&worktree_file)
                    .map_err(|error| format!("Could not read the file: {error}"))?;
                let text = String::from_utf8_lossy(&text);
                if text.lines().any(|line| line.starts_with("<<<<<<< ") || line == "=======" || line.starts_with(">>>>>>> ")) {
                    return Err("Conflict markers are still in the file".to_owned());
                }
                index
                    .add_path(&relative)
                    .map_err(|error| format!("Could not stage the file: {error}"))?;
            } else {
                index
                    .remove_path(&relative)
                    .map_err(|error| format!("Could not stage the deletion: {error}"))?;
            }
        }
        other => return Err(format!("Unknown conflict resolution '{other}'")),
    }
    index
        .write()
        .map_err(|error| format!("Could not write Git index: {error}"))
}

#[cfg(test)]
mod tests;
