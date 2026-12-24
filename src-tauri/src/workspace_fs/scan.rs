use super::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

pub(super) fn ignored_search_directory(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | "coverage"
            | ".next"
            | ".turbo"
            | ".venv"
            | "venv"
    )
}


pub(super) fn is_ignored_relative(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .any(|component| ignored_search_directory(&component.as_os_str().to_string_lossy()))
}

/// `size` is the file size, or `None` for a folder.
pub(super) fn indexed_entry(root: &Path, path: PathBuf, name: String, size: Option<u64>) -> IndexedEntry {
    let path_string = path.to_string_lossy().into_owned();
    let relative = path
        .strip_prefix(root)
        .unwrap_or(&path)
        .to_string_lossy()
        .replace('\\', "/");
    let is_dir = size.is_none();
    IndexedEntry {
        key: path_key(&path_string),
        name_lower: name.to_lowercase(),
        relative_lower: relative.to_lowercase(),
        extension: path
            .extension()
            .filter(|_| !is_dir)
            .map(|value| value.to_string_lossy().to_ascii_lowercase()),
        is_dir,
        path: path_string,
        name,
        size,
    }
}

fn entry_name(path: &Path) -> String {
    path.file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Collects `start` (a folder inside `root`) and everything below it; `root` itself is
/// not an entry. Returns false when the search was superseded before the walk finished.
pub(super) fn collect_entries(
    root: &Path,
    start: &Path,
    out: &mut Vec<IndexedEntry>,
    superseded: &dyn Fn() -> bool,
) -> bool {
    let root_key = path_key(&root.to_string_lossy());
    let mut pending = vec![(start.to_path_buf(), 0usize)];
    let mut visited = HashSet::new();
    let mut directories = 0usize;
    let mut entries = 0usize;
    while let Some((directory, depth)) = pending.pop() {
        if superseded() {
            return false;
        }
        if depth > SEARCH_MAX_DEPTH || directories >= SEARCH_MAX_DIRECTORIES || entries >= SEARCH_MAX_ENTRIES {
            break;
        }
        let directory_key = path_key(&directory.to_string_lossy());
        let is_root = directory_key == root_key;
        if !visited.insert(directory_key) {
            continue;
        }
        directories += 1;
        if !is_root {
            out.push(indexed_entry(root, directory.clone(), entry_name(&directory), None));
        }
        let Ok(items) = fs::read_dir(&directory) else {
            continue;
        };
        for item in items.flatten() {
            entries += 1;
            if entries >= SEARCH_MAX_ENTRIES {
                break;
            }
            let name = item.file_name().to_string_lossy().into_owned();
            let Some(path) = child_entry_path(root, &item) else {
                continue;
            };
            let metadata = if is_link_like(&item) {
                fs::metadata(&path)
            } else {
                item.metadata()
            };
            let Ok(metadata) = metadata else {
                continue;
            };
            if metadata.is_dir() {
                if depth < SEARCH_MAX_DEPTH && !ignored_search_directory(&name) {
                    pending.push((path, depth + 1));
                }
                continue;
            }
            if metadata.is_file() {
                out.push(indexed_entry(root, path, name, Some(metadata.len())));
            }
        }
    }
    true
}

/// Canonical location of a changed path. A path that no longer exists is resolved
/// through its nearest existing ancestor, so a deleted file reached through a link
/// still maps to the location its entry is stored under.
pub(super) fn resolve_changed_path(raw: &Path) -> Option<PathBuf> {
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    let mut current = raw;
    loop {
        if let Ok(resolved) = crate::display_path::canonicalize(current) {
            return Some(
                missing
                    .iter()
                    .rev()
                    .fold(resolved, |path, part| path.join(part)),
            );
        }
        missing.push(current.file_name()?.to_os_string());
        current = current.parent()?;
    }
}

/// Applies changed paths to the index: drops everything under each changed path,
/// then re-adds what exists on disk. A path is resolved first, so anything reached
/// through a link that leaves the root is ignored. On supersession returns the index
/// of the first path that was not applied; re-applying a path is idempotent.
pub(super) fn apply_changes(
    root: &Path,
    root_key: &str,
    entries: &mut Vec<IndexedEntry>,
    changed: &[String],
    superseded: &dyn Fn() -> bool,
) -> Result<(), usize> {
    for (index, raw) in changed.iter().enumerate() {
        if superseded() {
            return Err(index);
        }
        let raw_key = path_key(raw);
        if !key_is_within(&raw_key, root_key) {
            continue;
        }
        // Entries are stored under resolved paths, so remove by the resolved location too.
        let resolved = resolve_changed_path(Path::new(raw));
        let resolved_key = resolved
            .as_ref()
            .map(|path| path_key(&path.to_string_lossy()));
        entries.retain(|entry| {
            !key_is_within(&entry.key, &raw_key)
                && !resolved_key
                    .as_ref()
                    .is_some_and(|key| key_is_within(&entry.key, key))
        });
        let Some(path) = resolved else {
            continue;
        };
        if !is_within_root(root, &path) {
            continue;
        }
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        if metadata.is_dir() {
            if !is_ignored_relative(root, &path) && !collect_entries(root, &path, entries, superseded) {
                return Err(index);
            }
        } else if metadata.is_file()
            && !path
                .parent()
                .is_some_and(|parent| is_ignored_relative(root, parent))
        {
            let name = entry_name(&path);
            entries.push(indexed_entry(root, path, name, Some(metadata.len())));
        }
    }
    Ok(())
}

