use std::fs;
use git2::{IndexEntry, IndexTime, Repository, Status};
use std::path::{Path, PathBuf};
use super::paths::validated_worktree_path;
use super::repository::open_repository;

pub fn stage_file(path: &str, file_path: &str) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relative = validated_worktree_path(&repo, file_path)?;
    let worktree_file = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?
        .join(&relative);
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;

    match fs::symlink_metadata(&worktree_file) {
        Ok(metadata) if metadata.is_file() || metadata.file_type().is_symlink() => index
            .add_path(&relative)
            .map_err(|error| format!("Could not stage file: {error}"))?,
        Ok(_) => return Err("Only individual files can be staged".to_owned()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if index.get_path(&relative, 0).is_some() {
                index
                    .remove_path(&relative)
                    .map_err(|error| format!("Could not stage file deletion: {error}"))?;
            } else {
                return Err("File no longer exists; refresh Git Changes".to_owned());
            }
        }
        Err(error) => return Err(format!("Could not inspect file: {error}")),
    }

    index
        .write()
        .map_err(|error| format!("Could not write Git index: {error}"))
}

pub fn unstage_file(path: &str, file_path: &str) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relative = validated_worktree_path(&repo, file_path)?;
    let head = match repo.head() {
        Ok(head) => Some(
            head.peel_to_commit()
                .map_err(|error| format!("Could not read HEAD commit: {error}"))?,
        ),
        Err(error)
            if error.code() == git2::ErrorCode::UnbornBranch
                || error.code() == git2::ErrorCode::NotFound =>
        {
            None
        }
        Err(error) => return Err(format!("Could not read HEAD: {error}")),
    };

    // Reset the single index entry by hand: `Repository::reset_default` treats
    // its paths as glob pathspecs, so `app/[id]/page.tsx` would also unstage
    // `app/i/page.tsx`.
    let head_entry = match head {
        Some(head) => {
            let tree = head
                .tree()
                .map_err(|error| format!("Could not read HEAD tree: {error}"))?;
            match tree.get_path(&relative) {
                Ok(entry) if entry.kind() == Some(git2::ObjectType::Blob) => {
                    Some((entry.id(), entry.filemode()))
                }
                Ok(_) => return Err("Only individual files can be unstaged".to_owned()),
                Err(error) if error.code() == git2::ErrorCode::NotFound => None,
                Err(error) => return Err(format!("Could not read HEAD entry: {error}")),
            }
        }
        None => None,
    };
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    match head_entry {
        Some((id, mode)) => {
            let path = relative.to_string_lossy().replace('\\', "/").into_bytes();
            // The index stores the low 32 bits of the size, as git does
            // (`sd_size = (unsigned int)st_size`); the zeroed stat data makes
            // the next status re-hash the file either way.
            let file_size = repo
                .find_blob(id)
                .map(|blob| (blob.size() as u64 & u64::from(u32::MAX)) as u32)
                .unwrap_or(0);
            index
                .add(&IndexEntry {
                    ctime: IndexTime::new(0, 0),
                    mtime: IndexTime::new(0, 0),
                    dev: 0,
                    ino: 0,
                    mode: mode as u32,
                    uid: 0,
                    gid: 0,
                    file_size,
                    id,
                    flags: path.len().min(0xfff) as u16,
                    flags_extended: 0,
                    path,
                })
                .map_err(|error| format!("Could not unstage file: {error}"))?;
        }
        None => {
            if index.get_path(&relative, 0).is_some() {
                index
                    .remove_path(&relative)
                    .map_err(|error| format!("Could not unstage file: {error}"))?;
            }
        }
    }
    index
        .write()
        .map_err(|error| format!("Could not write Git index: {error}"))
}

pub fn discard_worktree_file(path: &str, file_path: &str) -> Result<(), String> {
    discard_worktree_files(path, &[file_path.to_owned()])
}

/// Discards unstaged worktree changes for many paths in one repository open.
/// Phase 1 checks every path and builds a plan; phase 2 applies it. A refused
/// path therefore leaves the whole worktree untouched.
pub fn discard_worktree_files(path: &str, file_paths: &[String]) -> Result<(), String> {
    let repo = open_repository(path)?;
    let mut relatives = file_paths
        .iter()
        .map(|file_path| validated_worktree_path(&repo, file_path))
        .collect::<Result<Vec<_>, _>>()?;
    relatives.sort();
    relatives.dedup();

    let steps = relatives
        .iter()
        .map(|relative| plan_discard_step(&repo, relative))
        .collect::<Result<Vec<_>, _>>()?;
    for step in steps.iter().flatten() {
        apply_discard_step(&repo, step)?;
    }
    Ok(())
}

/// One planned change to the worktree. Planning reads only; applying writes.
enum DiscardStep {
    Restore(PathBuf),
    Remove(PathBuf),
}

fn plan_discard_step(repo: &Repository, relative: &Path) -> Result<Option<DiscardStep>, String> {
    let worktree_file = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?
        .join(relative);
    let index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;

    if index.get_path(relative, 0).is_some() {
        return Ok(Some(DiscardStep::Restore(relative.to_path_buf())));
    }
    match fs::symlink_metadata(&worktree_file) {
        Ok(metadata) if metadata.file_type().is_file() || metadata.file_type().is_symlink() => {
            // Only delete files Git itself reports as untracked; ignored
            // files (e.g. `.env`) are never shown in Git Changes. Conflicted
            // paths are not WT_NEW, so they are refused here as well.
            let file_status = repo
                .status_file(relative)
                .map_err(|error| format!("Could not read file status: {error}"))?;
            if !file_status.contains(Status::WT_NEW) || file_status.contains(Status::IGNORED) {
                return Err("Only untracked files can be discarded this way".to_owned());
            }
            Ok(Some(DiscardStep::Remove(worktree_file)))
        }
        Ok(_) => Err("Only individual files can be discarded".to_owned()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Could not inspect file: {error}")),
    }
}

fn apply_discard_step(repo: &Repository, step: &DiscardStep) -> Result<(), String> {
    match step {
        DiscardStep::Restore(relative) => {
            let mut options = git2::build::CheckoutBuilder::new();
            options
                .force()
                .disable_pathspec_match(true)
                .path(relative);
            repo.checkout_index(None, Some(&mut options))
                .map_err(|error| format!("Could not restore working tree file: {error}"))
        }
        DiscardStep::Remove(worktree_file) => fs::remove_file(worktree_file)
            .map_err(|error| format!("Could not discard untracked file: {error}")),
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod batch_tests;
