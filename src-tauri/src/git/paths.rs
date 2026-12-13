use git2::Repository;
use std::path::{Component, Path, PathBuf};

pub(super) fn validated_worktree_path(repo: &Repository, file_path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(file_path);
    let components: Vec<_> = relative.components().collect();
    if components.is_empty()
        || components
            .iter()
            .any(|component| !matches!(component, Component::Normal(_)))
    {
        return Err("Invalid repository-relative file path".to_owned());
    }
    if components
        .iter()
        .any(|component| is_git_directory_alias(&component.as_os_str().to_string_lossy()))
    {
        return Err("Git metadata files cannot be changed from Git Changes".to_owned());
    }

    let workdir = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?;
    let root = crate::display_path::canonicalize(workdir)
        .map_err(|error| format!("Could not resolve Git worktree: {error}"))?;
    let mut parent = root.clone();
    for component in components.iter().take(components.len().saturating_sub(1)) {
        if let Component::Normal(part) = component {
            parent.push(part);
        }
        if parent.exists() {
            parent = crate::display_path::canonicalize(&parent)
                .map_err(|error| format!("Could not resolve file path: {error}"))?;
            if !parent.starts_with(&root) {
                return Err("File path escapes the Git worktree".to_owned());
            }
            if !parent.is_dir() {
                return Err("A parent component is not a directory".to_owned());
            }
        }
    }

    Ok(relative.to_path_buf())
}

/// True for names Windows resolves to the `.git` directory: any case, with
/// trailing dots/spaces (`.git.`, `.git `) stripped by Win32, or the 8.3
/// short name `GIT~1`, including NTFS stream forms (`.git::$INDEX_ALLOCATION`,
/// `.git:x`) where everything from the first `:` names a stream of the same
/// directory. Git's own `core.protectNTFS` rejects the same names on every
/// platform, so they are refused everywhere.
pub(super) fn is_git_directory_alias(name: &str) -> bool {
    let base = name.split(':').next().unwrap_or(name);
    let trimmed = base.trim_end_matches(['.', ' ']);
    trimmed.eq_ignore_ascii_case(".git") || trimmed.eq_ignore_ascii_case("git~1")
}

pub(super) fn is_repo_relative_path(file_path: &str) -> bool {
    !file_path.is_empty()
        && !Path::new(file_path).is_absolute()
        && !file_path.split(['/', '\\']).any(|part| part == "..")
}
