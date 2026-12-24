//! What a sub-agent start adds up to: every argument after the executable, and the environment of
//! its permission level.
//!
//! Order: `model_args` (only with a model; it may be a subcommand, so it comes first), the
//! profile's `args`, `model_flag` with the model, `approve_args`, the permission flags,
//! `prompt_flag` and the task.
//!
//! Quoted values (JSON) arrive unchanged, also through an npm `.cmd` shim. For a shim, a profile
//! value must not hold `%VAR%`, nor `& | < > ^` between embedded double quotes: `cmd.exe` reads
//! `\"` as the end of the quoting.

use super::host::ResolvedProfile;
use super::permission::{self, Level, NotAllowed, PermissionError};
use super::spawn::{task_args, TaskError};
use super::AgentError;

/// Most bytes of a model name.
pub const MAX_MODEL_BYTES: usize = 64;

/// Whether `args` already choose a model: `flag`, `--model` or `-m`, alone or as `flag=value`.
fn pins_model(args: &[String], flag: &str) -> bool {
    [flag, "--model", "-m"].iter().any(|name| {
        args.iter().any(|arg| arg.strip_prefix(name).is_some_and(|rest| rest.is_empty() || rest.starts_with('=')))
    })
}

/// Refuses a model `profile` cannot be started with. The name goes to the program as it is; any
/// well-formed one passes, listed in the profile or not.
pub fn check_model(profile: &ResolvedProfile, model: &str) -> Result<(), AgentError> {
    let well_formed = (1..=MAX_MODEL_BYTES).contains(&model.len())
        && !model.starts_with('-')
        && model.chars().all(|c| c.is_ascii_alphanumeric() || "._:/@-".contains(c));
    if !well_formed {
        return Err(AgentError::BadRequest(format!(
            "`model` must be 1 to {MAX_MODEL_BYTES} characters of A-Z a-z 0-9 . _ : / @ - and must not start with `-`"
        )));
    }
    let Some(flag) = &profile.model_flag else {
        return Err(AgentError::BadRequest(format!(
            "The agent profile `{}` has no `model_flag`, so its model cannot be chosen; leave `model` out",
            profile.id
        )));
    };
    if pins_model(&profile.args, flag) {
        return Err(AgentError::BadRequest(format!(
            "The agent profile `{}` already fixes its model in `args`; leave `model` out",
            profile.id
        )));
    }
    Ok(())
}

/// The flags that give a sub-agent of `profile` the level `level` (those of `edits` for an `auto`
/// it lacks); refused when the profile cannot or may not.
pub fn permission_flags(profile: &ResolvedProfile, level: Level) -> Result<Vec<String>, AgentError> {
    permission::args_for(level, &profile.permission_args, profile.max_permission).map_err(|error| match error {
        PermissionError::Unsupported => AgentError::PermissionUnsupported(format!(
            "The agent profile `{}` has no flags for the permission level `{}`",
            profile.id,
            level.as_str()
        )),
        PermissionError::AboveCeiling => AgentError::PermissionNotAllowed(
            NotAllowed::Ceiling,
            format!(
                "The agent profile `{}` allows at most the permission level `{}`; set `max_permission` to raise it",
                profile.id,
                profile.max_permission.as_str()
            ),
        ),
    })
}

/// The variables `profile` sets for `level`, after the same fallback; `ask` has none.
pub fn permission_env(profile: &ResolvedProfile, level: Level) -> Vec<(String, String)> {
    let variables = match profile.permission_args.effective(level) {
        Level::Ask => return Vec::new(),
        Level::Edits => &profile.permission_env.edits,
        Level::Auto => &profile.permission_env.auto,
        Level::Full => &profile.permission_env.full,
    };
    variables.iter().map(|(name, value)| (name.clone(), value.clone())).collect()
}

/// Every argument of the start, in the order above; all of them count toward the length limit.
pub fn arguments(
    profile: &ResolvedProfile,
    model: Option<&str>,
    permission_flags: Vec<String>,
    task: &str,
) -> Result<Vec<String>, AgentError> {
    let mut args = Vec::new();
    if model.is_some() {
        args.extend(profile.model_args.iter().cloned());
    }
    args.extend(profile.args.iter().cloned());
    if let (Some(flag), Some(model)) = (&profile.model_flag, model) {
        args.extend([flag.clone(), model.to_owned()]);
    }
    args.extend(profile.approve_args.iter().cloned());
    args.extend(permission_flags);
    args.extend(profile.prompt_flag.iter().cloned());
    let task = task_args(&profile.executable, &args, task).map_err(|error| match error {
        TaskError::Empty => AgentError::BadRequest("The task is empty".to_owned()),
        TaskError::TooLong { length, limit } => {
            AgentError::TaskTooLong(format!("The command line would be {length} characters; at most {limit} fit"))
        }
    })?;
    args.extend(task);
    Ok(args)
}
