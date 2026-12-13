use std::fs;
use std::path::{Path, PathBuf};

use super::path::canonical_scoped_path;
use super::*;

/// True for entries that can point elsewhere: symlinks, and on Windows any
/// reparse point (junctions). Only these are resolved and checked against the root.
pub(super) fn is_link_like(item: &fs::DirEntry) -> bool {
    if item.file_type().is_ok_and(|file_type| file_type.is_symlink()) {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        item.metadata()
            .is_ok_and(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Path to list for one directory entry. Plain entries keep their own path, which
/// is already under the canonical directory, so they are not canonicalized (that
/// is one filesystem round-trip per entry). Links are resolved and must stay
/// inside the root, otherwise the entry is skipped.
pub(super) fn child_entry_path(root: &Path, item: &fs::DirEntry) -> Option<PathBuf> {
    if !is_link_like(item) {
        return Some(item.path());
    }
    match crate::display_path::canonicalize(&item.path()) {
        Ok(path) if is_within_root(root, &path) => Some(path),
        _ => None,
    }
}

pub fn list_directory(root: &str, path: &str) -> Result<Vec<WorkspaceEntry>, String> {
    let root = canonical_root(root)?;
    let requested_path = if path.trim().is_empty() {
        root.to_string_lossy().into_owned()
    } else {
        path.to_owned()
    };
    let directory = canonical_scoped_path(&root, &requested_path)?;
    if !directory.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }

    let iterator = match fs::read_dir(&directory) {
        Ok(iterator) => iterator,
        // The folder vanished between canonicalization and read_dir.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("Workspace item no longer exists: {error}"))
        }
        Err(error) => return Err(format!("Cannot read workspace folder: {error}")),
    };
    let mut entries = Vec::new();
    for item in iterator {
        let item = item.map_err(|error| format!("Cannot read workspace entry: {error}"))?;
        let Some(entry_path) = child_entry_path(&root, &item) else {
            continue;
        };
        let metadata = match fs::metadata(&entry_path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if !metadata.is_dir() && !metadata.is_file() {
            continue;
        }
        let name = item.file_name().to_string_lossy().into_owned();
        let extension = entry_path
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase());
        entries.push(WorkspaceEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            is_dir: metadata.is_dir(),
            size: if metadata.is_file() {
                Some(metadata.len())
            } else {
                None
            },
            extension,
        });
    }
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

