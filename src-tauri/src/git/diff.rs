use git2::{DiffFormat, DiffOptions};
use std::path::Path;
use super::repository::open_repository;

/// libgit2 hands each patch line without its marker; put back "+", "-" or " " so the
/// patch text matches `git diff` and context lines are not read as changes.
fn push_patch_line(output: &mut String, line: &git2::DiffLine<'_>) {
    let origin = line.origin();
    if matches!(origin, '+' | '-' | ' ') {
        output.push(origin);
    }
    output.push_str(&String::from_utf8_lossy(line.content()));
}

/// Same limit as file previews: a patch that would exceed it is not built past it.
const MAX_PATCH_BYTES: usize = crate::workspace_fs::MAX_PREVIEW_BYTES as usize;

/// Prints a patch, stopping as soon as it would exceed `MAX_PATCH_BYTES`.
/// The error text contains "too large to preview", which the UI already treats as a size limit.
pub(super) fn print_patch(diff: &git2::Diff<'_>, what: &str) -> Result<String, String> {
    let mut output = String::new();
    let mut too_large = false;
    let printed = diff.print(DiffFormat::Patch, |_, _, line| {
        // One byte for the origin marker; the cap is checked before the line is added.
        if output.len() + line.content().len() + 1 > MAX_PATCH_BYTES {
            too_large = true;
            return false;
        }
        push_patch_line(&mut output, &line);
        true
    });
    if too_large {
        return Err("Diff is too large to preview (maximum 1 MiB)".to_owned());
    }
    printed.map_err(|error| format!("Could not read {what}: {error}"))?;
    Ok(output)
}

pub fn diff(path: &str, file_path: &str, staged: bool) -> Result<String, String> {
    if file_path.is_empty()
        || Path::new(file_path).is_absolute()
        || file_path.split(['/', '\\']).any(|part| part == "..")
    {
        return Err("Invalid repository-relative file path".to_owned());
    }
    let repo = open_repository(path)?;
    let mut options = DiffOptions::new();
    options
        .pathspec(file_path)
        .disable_pathspec_match(true)
        .include_untracked(!staged)
        .show_untracked_content(!staged)
        .context_lines(3);
    let diff = if staged {
        let head = repo.head().ok().and_then(|head| head.peel_to_tree().ok());
        repo.diff_tree_to_index(head.as_ref(), None, Some(&mut options))
    } else {
        repo.diff_index_to_workdir(None, Some(&mut options))
    }
    .map_err(|error| format!("Could not create diff: {error}"))?;
    print_patch(&diff, "diff")
}

#[cfg(test)]
mod tests;
