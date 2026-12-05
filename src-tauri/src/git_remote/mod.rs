//! Remote operations (fetch / pull / push) run through the system `git` executable so the user's
//! Git Credential Manager, SSH agent and global config work exactly as they do in a terminal.
//! Arguments are always passed as an array (no shell) and prompts on the terminal are disabled.

use crate::git::open_repository;
use git2::{BranchType, RepositoryState};
use serde::Serialize;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

mod github;
mod validate;
#[cfg(test)]
mod tests;

pub use github::{create_github_repo, github_status, github_status_with, GithubStatus};
pub use validate::{validate_remote_name, validate_remote_url, validate_repo_name};
#[cfg(test)]
use github::create_github_repo_with;

const FETCH_TIMEOUT: Duration = Duration::from_secs(120);
const PULL_TIMEOUT: Duration = Duration::from_secs(180);
const PUSH_TIMEOUT: Duration = Duration::from_secs(180);
const REMOTE_ADD_TIMEOUT: Duration = Duration::from_secs(30);
const REMOTE_NAME_MAX: usize = 64;
const REMOTE_URL_MAX: usize = 2048;
const GH_TIMEOUT: Duration = Duration::from_secs(120);
/// The GitHub CLI executable is missing. The Publish dialog shows this and falls back to a URL.
pub const GH_NOT_INSTALLED: &str = "GitHub CLI (gh) is not installed or is not on PATH";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteState {
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub has_remote: bool,
}

pub fn remote_state(path: &str) -> Result<RemoteState, String> {
    let repo = open_repository(path)?;
    let has_remote = repo
        .remotes()
        .map(|remotes| !remotes.is_empty())
        .unwrap_or(false);
    let mut state = RemoteState { branch: None, upstream: None, ahead: 0, behind: 0, has_remote };
    let Ok(head) = repo.head() else {
        return Ok(state);
    };
    if !head.is_branch() {
        return Ok(state);
    }
    let Some(name) = head.shorthand().map(str::to_owned) else {
        return Ok(state);
    };
    state.branch = Some(name.clone());
    if let Ok(branch) = repo.find_branch(&name, BranchType::Local) {
        if let Ok(upstream) = branch.upstream() {
            state.upstream = upstream.name().ok().flatten().map(str::to_owned);
            if let (Some(local), Some(remote)) = (branch.get().target(), upstream.get().target()) {
                if let Ok((ahead, behind)) = repo.graph_ahead_behind(local, remote) {
                    state.ahead = ahead as u32;
                    state.behind = behind as u32;
                }
            }
        }
    }
    Ok(state)
}

/// Runs `git <args>` in `workdir`, killing it after `timeout`. Returns the trimmed combined output.
pub fn run_git(workdir: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    run_program("git", workdir, args, timeout)
}

/// Runs `program <args>` in `workdir` with terminal prompts disabled, killing it after `timeout`.
/// Returns the trimmed combined output. `gh` and `git` share this runner.
pub(super) fn run_program(program: &str, workdir: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(workdir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            if program == "gh" {
                GH_NOT_INSTALLED.to_owned()
            } else {
                "Git is not installed or is not on PATH".to_owned()
            }
        } else {
            format!("Could not start git: {error}")
        }
    })?;
    let mut stdout = child.stdout.take();
    let mut stderr = child.stderr.take();
    let out_reader = thread::spawn(move || {
        let mut buffer = String::new();
        if let Some(stream) = stdout.as_mut() {
            let mut bytes = Vec::new();
            let _ = stream.read_to_end(&mut bytes);
            buffer = String::from_utf8_lossy(&bytes).into_owned();
        }
        buffer
    });
    let err_reader = thread::spawn(move || {
        let mut buffer = String::new();
        if let Some(stream) = stderr.as_mut() {
            let mut bytes = Vec::new();
            let _ = stream.read_to_end(&mut bytes);
            buffer = String::from_utf8_lossy(&bytes).into_owned();
        }
        buffer
    });

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{program} {} timed out after {} seconds",
                        args.first().copied().unwrap_or(""),
                        timeout.as_secs()
                    ));
                }
                thread::sleep(Duration::from_millis(40));
            }
            Err(error) => return Err(format!("Could not wait for git: {error}")),
        }
    };
    let out = out_reader.join().unwrap_or_default();
    let err = err_reader.join().unwrap_or_default();
    let combined = [out.trim(), err.trim()]
        .iter()
        .filter(|part| !part.is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join("\n");
    if status.success() {
        Ok(combined)
    } else if combined.is_empty() {
        Err(format!("{program} {} failed", args.first().copied().unwrap_or("")))
    } else {
        Err(combined)
    }
}

pub(super) fn workdir_of(path: &str) -> Result<std::path::PathBuf, String> {
    let repo = open_repository(path)?;
    repo.workdir()
        .map(Path::to_path_buf)
        .ok_or_else(|| "This repository has no working directory".to_owned())
}

pub fn fetch(path: &str) -> Result<String, String> {
    let workdir = workdir_of(path)?;
    if !remote_state(path)?.has_remote {
        return Err("This repository has no remote configured".to_owned());
    }
    let output = run_git(&workdir, &["fetch", "--all", "--prune"], FETCH_TIMEOUT)?;
    Ok(if output.is_empty() { "Already up to date".to_owned() } else { output })
}

pub fn pull(path: &str) -> Result<String, String> {
    let workdir = workdir_of(path)?;
    let state = remote_state(path)?;
    if state.branch.is_none() {
        return Err("Check out a branch before pulling".to_owned());
    }
    if state.upstream.is_none() {
        return Err("This branch has no upstream yet. Publish it first".to_owned());
    }
    match run_git(&workdir, &["pull", "--no-rebase", "--no-edit"], PULL_TIMEOUT) {
        Ok(output) => Ok(if output.is_empty() { "Already up to date".to_owned() } else { output }),
        Err(message) => {
            let merging = open_repository(path)
                .map(|repo| repo.state() == RepositoryState::Merge)
                .unwrap_or(false);
            if merging {
                Ok("Pull stopped with merge conflicts. Resolve them in Git Changes".to_owned())
            } else {
                Err(message)
            }
        }
    }
}

pub fn push(path: &str) -> Result<String, String> {
    let workdir = workdir_of(path)?;
    let state = remote_state(path)?;
    let Some(branch) = state.branch.clone() else {
        return Err("Check out a branch before pushing".to_owned());
    };
    if branch.starts_with('-') {
        return Err("Invalid branch name".to_owned());
    }
    if state.upstream.is_some() {
        let output = run_git(&workdir, &["push"], PUSH_TIMEOUT)?;
        return Ok(if output.is_empty() { "Pushed".to_owned() } else { output });
    }
    let repo = open_repository(path)?;
    let remotes = repo
        .remotes()
        .map_err(|error| format!("Could not list remotes: {error}"))?;
    let remote = if remotes.iter().flatten().any(|name| name == "origin") {
        "origin".to_owned()
    } else {
        remotes
            .iter()
            .flatten()
            .next()
            .map(str::to_owned)
            .ok_or_else(|| "This repository has no remote configured".to_owned())?
    };
    publish(&workdir, &branch, &remote)
}

/// Pushes `branch` to `remote` and sets that remote branch as the upstream.
pub(super) fn publish(workdir: &Path, branch: &str, remote: &str) -> Result<String, String> {
    let output = run_git(workdir, &["push", "--set-upstream", remote, branch], PUSH_TIMEOUT)?;
    Ok(if output.is_empty() { format!("Published {branch} to {remote}") } else { output })
}

/// Adds `name` as a remote and publishes the current branch to it in one step. Both values are validated first and
/// reach git as separate arguments (no shell). If the push fails, the remote stays configured, so the next Publish
/// pushes through the normal path instead of adding the remote again.
pub fn add_remote_and_publish(path: &str, name: &str, url: &str) -> Result<String, String> {
    validate_remote_name(name)?;
    validate_remote_url(url)?;
    publish_new_remote(path, name, url)
}

fn publish_new_remote(path: &str, name: &str, url: &str) -> Result<String, String> {
    let workdir = workdir_of(path)?;
    let state = remote_state(path)?;
    let Some(branch) = state.branch else {
        return Err("Check out a branch before publishing".to_owned());
    };
    if branch.starts_with('-') {
        return Err("Invalid branch name".to_owned());
    }
    run_git(&workdir, &["remote", "add", name, url], REMOTE_ADD_TIMEOUT)?;
    publish(&workdir, &branch, name)
        .map_err(|message| format!("Remote {name} was added, but publishing failed: {message}"))
}
