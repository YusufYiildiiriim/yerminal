//! GitHub CLI (`gh`) status and repository creation. The `gh` call is injected so tests can fake it.

use serde::Serialize;
use super::{publish, remote_state, run_program, workdir_of, validate_repo_name, GH_NOT_INSTALLED, GH_TIMEOUT};

/// A `gh` call: the arguments only. The real one runs `gh` in the repository, tests pass a fake.
type GhRunner<'a> = &'a dyn Fn(&[&str]) -> Result<String, String>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubStatus {
    pub installed: bool,
    pub logged_in: bool,
    /// The signed-in account, when `gh api user` could be read.
    pub login: Option<String>,
}

pub fn github_status() -> GithubStatus {
    let home = std::env::temp_dir();
    github_status_with(&|args: &[&str]| run_program("gh", &home, args, GH_TIMEOUT))
}

/// Reads `gh auth status` and the login. Never signs in; a missing login is reported as `None`.
pub fn github_status_with(gh: GhRunner) -> GithubStatus {
    match gh(&["auth", "status"]) {
        Err(message) if message == GH_NOT_INSTALLED => GithubStatus { installed: false, logged_in: false, login: None },
        Err(_) => GithubStatus { installed: true, logged_in: false, login: None },
        Ok(_) => {
            let login = gh(&["api", "user", "--jq", ".login"])
                .ok()
                .map(|login| login.trim().to_owned())
                .filter(|login| !login.is_empty());
            GithubStatus { installed: true, logged_in: true, login }
        }
    }
}

/// Creates a GitHub repository from the current repository with `gh`, adds it as `origin`, then publishes the branch.
/// Private unless `public`. Validated first; `gh` receives an argument array only.
pub fn create_github_repo(path: &str, name: &str, public: bool) -> Result<String, String> {
    let workdir = workdir_of(path)?;
    let gh = |args: &[&str]| run_program("gh", &workdir, args, GH_TIMEOUT);
    create_github_repo_with(path, name, public, &gh)
}

pub(super) fn create_github_repo_with(path: &str, name: &str, public: bool, gh: GhRunner) -> Result<String, String> {
    validate_repo_name(name)?;
    let workdir = workdir_of(path)?;
    let state = remote_state(path)?;
    let Some(branch) = state.branch else {
        return Err("Check out a branch before publishing".to_owned());
    };
    if branch.starts_with('-') {
        return Err("Invalid branch name".to_owned());
    }
    if state.has_remote {
        return Err("This repository already has a remote".to_owned());
    }
    let source = workdir
        .to_str()
        .ok_or_else(|| "The repository path is not valid text".to_owned())?
        .to_owned();
    let visibility = if public { "--public" } else { "--private" };
    gh(&["repo", "create", name, visibility, "--source", &source, "--remote", "origin"])?;
    publish(&workdir, &branch, "origin").map_err(|message| {
        format!("Repository created on GitHub and origin added, but publishing failed: {message}")
    })?;
    Ok(format!("Created {name} on GitHub and published {branch}"))
}
