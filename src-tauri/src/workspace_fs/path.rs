use std::fs;
use std::path::{Component, Path, PathBuf};


pub(super) fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let path = crate::display_path::canonicalize(Path::new(root))
        .map_err(|error| format!("Cannot open workspace folder: {error}"))?;
    if !path.is_dir() {
        return Err("Workspace root is not a folder".to_owned());
    }
    Ok(path)
}

pub(super) fn same_component(left: &Component<'_>, right: &Component<'_>) -> bool {
    let left = left.as_os_str().to_string_lossy();
    let right = right.as_os_str().to_string_lossy();
    #[cfg(windows)]
    {
        left.eq_ignore_ascii_case(&right)
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

pub(super) fn is_within_root(root: &Path, path: &Path) -> bool {
    let mut root_parts = root.components();
    let mut path_parts = path.components();
    loop {
        match (root_parts.next(), path_parts.next()) {
            (None, _) => return true,
            (Some(_), None) => return false,
            (Some(root_part), Some(path_part)) if same_component(&root_part, &path_part) => {}
            _ => return false,
        }
    }
}

pub(super) fn canonical_scoped_path(root: &Path, requested_path: &str) -> Result<PathBuf, String> {
    let candidate = match crate::display_path::canonicalize(Path::new(requested_path)) {
        Ok(path) => path,
        // A missing item is not an access failure: the explorer silently drops
        // entries reported with this marker instead of showing an error banner
        // ("Workspace item no longer exists"). Access failures such as
        // permission errors keep the generic message and the Retry button.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("Workspace item no longer exists: {error}"))
        }
        Err(error) => return Err(format!("Cannot access workspace item: {error}")),
    };
    if !is_within_root(root, &candidate) {
        return Err("Workspace item is outside the included folder".to_owned());
    }
    Ok(candidate)
}

pub(super) fn candidate_parent(root: &Path, candidate: &Path) -> Result<PathBuf, String> {
    let parent = match candidate.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_string_lossy().into_owned(),
        _ => return Ok(root.to_path_buf()),
    };
    let parent = canonical_scoped_path(root, &parent)?;
    if !parent.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }
    Ok(parent)
}

pub(super) fn validate_new_entry_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed != name
        || trimmed == "."
        || trimmed == ".."
        || trimmed.ends_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || name.contains('\0')
    {
        return Err("Invalid workspace item name".to_owned());
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed);
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.iter().any(|reserved| reserved.eq_ignore_ascii_case(stem)) {
        return Err("Invalid workspace item name".to_owned());
    }
    Ok(())
}

pub(super) fn write_target_path(
    root: &Path,
    requested_path: &str,
    content: &str,
    expected_content: &str,
) -> Result<PathBuf, String> {
    match canonical_scoped_path(root, requested_path) {
        Ok(file_path) => Ok(file_path),
        Err(error) => {
            // Only brand-new, empty file creation may skip the canonicalized
            // path: the target does not exist yet, so validate its parent.
            if !content.is_empty() || !expected_content.is_empty() || fs::metadata(requested_path).is_ok() {
                return Err(error);
            }
            let candidate = Path::new(requested_path);
            let name = candidate
                .file_name()
                .ok_or_else(|| "Invalid workspace file name".to_owned())?
                .to_string_lossy()
                .into_owned();
            validate_new_entry_name(&name)?;
            let parent = candidate_parent(root, candidate)?;
            Ok(parent.join(name))
        }
    }
}

