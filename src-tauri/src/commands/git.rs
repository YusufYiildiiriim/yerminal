use crate::git_remote::RemoteState;
use crate::git::{BranchInfo, MergeOutcome, CommitFileChange, CommitFileContent, CommitInfo, FileChange, RepositoryInfo};

/// Git reads share a gate per repository (`GIT_REPO_READ_LIMIT` at once each) and one global cap.
/// A slow repository therefore never holds up reads of the others.
static GIT_READS: crate::git_gate::RepoReadGates =
    crate::git_gate::RepoReadGates::new(crate::git_gate::GIT_REPO_READ_LIMIT, crate::git_gate::GIT_READ_LIMIT);

/// How long a Git read may wait for its turn before it reports that Git is busy.
const GIT_READ_WAIT: std::time::Duration = std::time::Duration::from_secs(20);

/// The gate key for a repository path: its canonical form when it exists, so two spellings share a gate.
/// Runs on the blocking worker, since canonicalizing can stall on a network or removed drive.
fn repo_key(path: &str) -> String {
    crate::display_path::canonicalize(std::path::Path::new(path))
        .map(|resolved| resolved.to_string_lossy().into_owned())
        .unwrap_or_else(|_| path.to_owned())
}

/// Runs a Git read on a blocking worker, so the main thread never waits for git2.
async fn git_read<T: Send + 'static>(
    path: String,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let key = repo_key(&path);
        GIT_READS.run(&key, GIT_READ_WAIT, work)
    })
    .await
    .map_err(|error| error.to_string())?;
    outcome.map_err(str::to_owned)?
}

/// Runs a Git write on a blocking worker. Writes are user actions and are not queued behind reads.
async fn git_write<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_repository_info(path: String) -> Result<RepositoryInfo, String> {
    git_read(path.clone(), move || crate::git::repository_info(&path)).await
}

#[tauri::command]
pub(crate) async fn git_status(path: String) -> Result<Vec<FileChange>, String> {
    git_read(path.clone(), move || crate::git::status(&path)).await
}

#[tauri::command]
pub(crate) async fn git_stage_file(path: String, file_path: String) -> Result<(), String> {
    git_write(move || crate::git::stage_file(&path, &file_path)).await
}

#[tauri::command]
pub(crate) async fn git_unstage_file(path: String, file_path: String) -> Result<(), String> {
    git_write(move || crate::git::unstage_file(&path, &file_path)).await
}

#[tauri::command]
pub(crate) async fn git_stage_paths(path: String, file_paths: Vec<String>) -> Result<(), String> {
    git_write(move || crate::git::stage_paths(&path, &file_paths)).await
}

#[tauri::command]
pub(crate) async fn git_unstage_paths(path: String, file_paths: Vec<String>) -> Result<(), String> {
    git_write(move || crate::git::unstage_paths(&path, &file_paths)).await
}

#[tauri::command]
pub(crate) async fn git_discard_worktree_file(path: String, file_path: String) -> Result<(), String> {
    git_write(move || crate::git::discard_worktree_file(&path, &file_path)).await
}

#[tauri::command]
pub(crate) async fn git_discard_worktree_files(path: String, file_paths: Vec<String>) -> Result<(), String> {
    git_write(move || crate::git::discard_worktree_files(&path, &file_paths)).await
}

#[tauri::command]
pub(crate) async fn git_commit_staged(path: String, message: String) -> Result<String, String> {
    git_write(move || crate::git::commit_staged(&path, &message)).await
}

#[tauri::command]
pub(crate) async fn git_diff(path: String, file_path: String, staged: bool) -> Result<String, String> {
    git_read(path.clone(), move || crate::git::diff(&path, &file_path, staged)).await
}

#[tauri::command]
pub(crate) async fn git_history(path: String, skip: usize, limit: usize, branch: Option<String>, after: Option<String>, all: Option<bool>) -> Result<Vec<CommitInfo>, String> {
    if all == Some(true) {
        return git_read(path.clone(), move || crate::git::all_history(&path, after.as_deref(), skip, limit)).await;
    }
    git_read(path.clone(), move || match branch.as_deref().filter(|name| !name.is_empty()) {
        Some(name) => crate::git::branch_history(&path, name, after.as_deref(), skip, limit),
        None => crate::git::history(&path, after.as_deref(), skip, limit),
    }).await
}

#[tauri::command]
pub(crate) async fn git_outgoing_commits(path: String) -> Result<Vec<CommitInfo>, String> {
    git_read(path.clone(), move || crate::git::outgoing_commits(&path)).await
}

#[tauri::command]
pub(crate) async fn git_pushed_history(path: String, skip: usize, limit: usize) -> Result<crate::git::HistoryPage, String> {
    git_read(path.clone(), move || crate::git::pushed_history(&path, skip, limit)).await
}

#[tauri::command]
pub(crate) async fn git_branches(path: String) -> Result<Vec<BranchInfo>, String> {
    git_read(path.clone(), move || crate::git::branches(&path)).await
}

#[tauri::command]
pub(crate) async fn git_commit_files(path: String, commit_id: String) -> Result<Vec<CommitFileChange>, String> {
    git_read(path.clone(), move || crate::git::commit_files(&path, &commit_id)).await
}

#[tauri::command]
pub(crate) async fn git_commit_file_diff(
    path: String,
    commit_id: String,
    file_path: String,
) -> Result<String, String> {
    git_read(path.clone(), move || crate::git::commit_file_diff(&path, &commit_id, &file_path)).await
}

#[tauri::command]
pub(crate) async fn git_diff_versions(path: String, file_path: String, staged: bool) -> Result<crate::git::DiffVersions, String> {
    git_read(path.clone(), move || crate::git::diff_versions(&path, &file_path, staged)).await
}

#[tauri::command]
pub(crate) async fn git_commit_file_versions(
    path: String,
    commit_id: String,
    file_path: String,
) -> Result<crate::git::DiffVersions, String> {
    git_read(path.clone(), move || crate::git::commit_file_versions(&path, &commit_id, &file_path)).await
}

#[tauri::command]
pub(crate) async fn git_commit_file_content(
    path: String,
    commit_id: String,
    file_path: String,
) -> Result<CommitFileContent, String> {
    git_read(path.clone(), move || crate::git::commit_file_content(&path, &commit_id, &file_path)).await
}


#[tauri::command]
pub(crate) async fn git_remote_state(path: String) -> Result<RemoteState, String> {
    git_read(path.clone(), move || crate::git_remote::remote_state(&path)).await
}

#[tauri::command]
pub(crate) async fn git_fetch(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git_remote::fetch(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_pull(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git_remote::pull(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_push(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git_remote::push(&path))
        .await
        .map_err(|error| error.to_string())?
}

/// Adds a remote from a typed URL and publishes the current branch to it. A user action, so it is a write.
#[tauri::command]
pub(crate) async fn git_add_remote_publish(path: String, name: String, url: String) -> Result<String, String> {
    git_write(move || crate::git_remote::add_remote_and_publish(&path, &name, &url)).await
}

/// Whether the GitHub CLI is installed and signed in, and the account. Never signs in.
#[tauri::command]
pub(crate) async fn git_github_status() -> Result<crate::git_remote::GithubStatus, String> {
    tauri::async_runtime::spawn_blocking(crate::git_remote::github_status)
        .await
        .map_err(|error| error.to_string())
}

/// Creates a GitHub repository with `gh` from the typed name, then publishes the current branch to it.
#[tauri::command]
pub(crate) async fn git_create_github_repo(path: String, name: String, public: bool) -> Result<String, String> {
    git_write(move || crate::git_remote::create_github_repo(&path, &name, public)).await
}

#[tauri::command]
pub(crate) async fn git_checkout_branch(path: String, name: String) -> Result<RepositoryInfo, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::checkout_branch(&path, &name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_checkout_commit(path: String, commit_id: String) -> Result<RepositoryInfo, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::checkout_commit(&path, &commit_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_create_branch(
    path: String,
    name: String,
    from: Option<String>,
    checkout: bool,
) -> Result<RepositoryInfo, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::create_branch(&path, &name, from.as_deref(), checkout))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_delete_branch(path: String, name: String, force: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::delete_branch(&path, &name, force))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_rename_branch(path: String, old_name: String, new_name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::rename_branch(&path, &old_name, &new_name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_merge_branch(path: String, name: String) -> Result<MergeOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::merge_branch(&path, &name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_merge_abort(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || crate::git::merge_abort(&path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn git_merge_message(path: String) -> Result<String, String> {
    git_read(path.clone(), move || crate::git::merge_message(&path)).await
}

#[tauri::command]
pub(crate) async fn git_resolve_conflict(path: String, file_path: String, side: String) -> Result<(), String> {
    git_write(move || crate::git::resolve_conflict(&path, &file_path, &side)).await
}
