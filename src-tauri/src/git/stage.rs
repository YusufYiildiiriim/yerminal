use std::fs;
use git2::{IndexEntry, IndexTime, ObjectType, Repository, Status};
use std::path::{Path, PathBuf};
use super::paths::validated_worktree_path;
use super::repository::open_repository;

pub fn stage_file(path: &str, file_path: &str) -> Result<(), String> {
    stage_paths(path, &[file_path.to_owned()])
}

/// Stages many paths (added, modified or deleted) in one repository open and one index write.
/// Every path is validated and planned before the index is touched, so a refused path leaves
/// the index unchanged.
pub fn stage_paths(path: &str, file_paths: &[String]) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relatives = validated_relatives(&repo, file_paths)?;
    if relatives.is_empty() {
        return Ok(());
    }
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    let steps = relatives
        .iter()
        .map(|relative| plan_stage_step(&repo, &index, relative))
        .collect::<Result<Vec<_>, _>>()?;
    for step in steps {
        match step {
            StageStep::Add(relative) => index
                .add_path(&relative)
                .map_err(|error| format!("Could not stage file: {error}"))?,
            StageStep::Remove(relative) => index
                .remove_path(&relative)
                .map_err(|error| format!("Could not stage file deletion: {error}"))?,
        }
    }
    index
        .write()
        .map_err(|error| format!("Could not write Git index: {error}"))
}

/// One planned index change for a path. Planning reads only; applying writes the in-memory index.
enum StageStep {
    Add(PathBuf),
    Remove(PathBuf),
}

fn plan_stage_step(repo: &Repository, index: &git2::Index, relative: &Path) -> Result<StageStep, String> {
    let worktree_file = repo
        .workdir()
        .ok_or_else(|| "Git worktree is unavailable".to_owned())?
        .join(relative);
    match fs::symlink_metadata(&worktree_file) {
        Ok(metadata) if metadata.is_file() || metadata.file_type().is_symlink() => {
            Ok(StageStep::Add(relative.to_path_buf()))
        }
        Ok(_) => Err("Only individual files can be staged".to_owned()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if index.get_path(relative, 0).is_some() {
                Ok(StageStep::Remove(relative.to_path_buf()))
            } else {
                Err("File no longer exists; refresh Git Changes".to_owned())
            }
        }
        Err(error) => Err(format!("Could not inspect file: {error}")),
    }
}

pub fn unstage_file(path: &str, file_path: &str) -> Result<(), String> {
    unstage_paths(path, &[file_path.to_owned()])
}

/// Unstages many paths to their HEAD state (or removes them from the index on an unborn branch)
/// in one repository open and one index write. Like `stage_paths`, a refused path leaves the
/// index unchanged.
pub fn unstage_paths(path: &str, file_paths: &[String]) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relatives = validated_relatives(&repo, file_paths)?;
    if relatives.is_empty() {
        return Ok(());
    }
    let head = head_tree(&repo)?;
    // Reset each index entry by hand: `Repository::reset_default` treats
    // its paths as glob pathspecs, so `app/[id]/page.tsx` would also unstage
    // `app/i/page.tsx`.
    let steps = relatives
        .iter()
        .map(|relative| plan_unstage_step(head.as_ref(), relative))
        .collect::<Result<Vec<_>, _>>()?;
    let mut index = repo
        .index()
        .map_err(|error| format!("Could not open Git index: {error}"))?;
    for step in steps {
        match step {
            UnstageStep::Restore { relative, id, mode } => {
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
            UnstageStep::Remove(relative) => {
                if index.get_path(&relative, 0).is_some() {
                    index
                        .remove_path(&relative)
                        .map_err(|error| format!("Could not unstage file: {error}"))?;
                }
            }
        }
    }
    index
        .write()
        .map_err(|error| format!("Could not write Git index: {error}"))
}

/// The HEAD tree, read once per batch; None on an unborn branch.
fn head_tree(repo: &Repository) -> Result<Option<git2::Tree<'_>>, String> {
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
    head.map(|commit| {
        commit
            .tree()
            .map_err(|error| format!("Could not read HEAD tree: {error}"))
    })
    .transpose()
}

/// One planned index change for an unstaged path. Planning reads only; applying writes.
enum UnstageStep {
    Restore {
        relative: PathBuf,
        id: git2::Oid,
        mode: i32,
    },
    Remove(PathBuf),
}

fn plan_unstage_step(head: Option<&git2::Tree<'_>>, relative: &Path) -> Result<UnstageStep, String> {
    let Some(tree) = head else {
        return Ok(UnstageStep::Remove(relative.to_path_buf()));
    };
    match tree.get_path(relative) {
        Ok(entry) if entry.kind() == Some(ObjectType::Blob) => Ok(UnstageStep::Restore {
            relative: relative.to_path_buf(),
            id: entry.id(),
            mode: entry.filemode(),
        }),
        Ok(_) => Err("Only individual files can be unstaged".to_owned()),
        Err(error) if error.code() == git2::ErrorCode::NotFound => {
            Ok(UnstageStep::Remove(relative.to_path_buf()))
        }
        Err(error) => Err(format!("Could not read HEAD entry: {error}")),
    }
}

/// Validates every path, then sorts and dedups them. Any invalid path refuses the whole batch.
fn validated_relatives(repo: &Repository, file_paths: &[String]) -> Result<Vec<PathBuf>, String> {
    let mut relatives = file_paths
        .iter()
        .map(|file_path| validated_worktree_path(repo, file_path))
        .collect::<Result<Vec<_>, _>>()?;
    relatives.sort();
    relatives.dedup();
    Ok(relatives)
}

pub fn discard_worktree_file(path: &str, file_path: &str) -> Result<(), String> {
    discard_worktree_files(path, &[file_path.to_owned()])
}

/// Discards unstaged worktree changes for many paths in one repository open.
/// Phase 1 checks every path and builds a plan; phase 2 applies it. A refused
/// path therefore leaves the whole worktree untouched.
pub fn discard_worktree_files(path: &str, file_paths: &[String]) -> Result<(), String> {
    let repo = open_repository(path)?;
    let relatives = validated_relatives(&repo, file_paths)?;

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
