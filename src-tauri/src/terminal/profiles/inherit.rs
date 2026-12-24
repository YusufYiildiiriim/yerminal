//! What a user profile takes over from the bundled profile it matches.

use super::AgentProfile;

/// Other names a built-in profile answers to. `agy` is the Antigravity CLI command and the name the
/// agents MCP server offers; the bundled profile id is `antigravity`.
pub(super) const PROFILE_ALIASES: &[(&str, &str)] = &[("agy", "antigravity")];

/// Prompt flags recognized at the end of a user's `args`, besides the bundled `prompt_flag`.
const PROMPT_FLAGS: &[&str] = &["-i", "--prompt-interactive"];

/// Keys present in a user's entry whose parsed value cannot tell "empty" from "missing".
#[derive(Clone, Default)]
pub(super) struct Written {
    approve_args: bool,
    model_args: bool,
    env_edits: bool,
    env_auto: bool,
    env_full: bool,
}

impl Written {
    pub(super) fn of(entry: &toml::Value) -> Self {
        let env = entry.get("permission_env");
        Self {
            approve_args: entry.get("approve_args").is_some(),
            model_args: entry.get("model_args").is_some(),
            env_edits: env.and_then(|env| env.get("edits")).is_some(),
            env_auto: env.and_then(|env| env.get("auto")).is_some(),
            env_full: env.and_then(|env| env.get("full")).is_some(),
        }
    }
}

/// A user profile takes what it does not write itself from the bundled profile with the same id (an
/// alias such as `agy` is followed), otherwise from the one with the same `command`. `models` is
/// only taken over on an id match, and `max_permission` never.
pub(super) fn inherit_from_builtin(profiles: &mut [AgentProfile], builtin: &[AgentProfile]) {
    for profile in profiles.iter_mut() {
        let id = if builtin.iter().any(|known| known.id == profile.id) {
            profile.id.as_str()
        } else {
            PROFILE_ALIASES
                .iter()
                .find(|(alias, _)| *alias == profile.id)
                .map_or(profile.id.as_str(), |(_, id)| *id)
        };
        let by_id = builtin.iter().find(|known| known.id == id);
        let Some(bundled) =
            by_id.or_else(|| builtin.iter().find(|known| known.command == profile.command))
        else {
            continue;
        };
        take_prompt_flag(profile, bundled);
        take_permissions(profile, bundled);
        if by_id.is_some() && profile.models.is_empty() {
            profile.models = bundled.models.clone();
        }
        if profile.model_flag.is_none() {
            profile.model_flag = bundled.model_flag.clone();
        }
        // A subcommand the user's arguments already start with is not added a second time.
        if !profile.written.model_args && !profile.args.starts_with(&bundled.model_args) {
            profile.model_args = bundled.model_args.clone();
        }
        if profile.level_notes.is_none() {
            profile.level_notes = bundled.level_notes.clone();
        }
        if !profile.written.approve_args {
            profile.approve_args = bundled.approve_args.clone();
        }
    }
}

/// A prompt flag ending the user's `args` has no value there: it becomes the `prompt_flag`. Only
/// for tools whose bundled profile takes the task through a flag.
fn take_prompt_flag(profile: &mut AgentProfile, bundled: &AgentProfile) {
    let Some(flag) = &bundled.prompt_flag else {
        return;
    };
    let trailing = profile
        .args
        .pop_if(|last| last == flag || PROMPT_FLAGS.contains(&last.as_str()));
    if profile.prompt_flag.is_none() {
        profile.prompt_flag = trailing.or_else(|| Some(flag.clone()));
    }
}

/// Per level: an own flag list (also an empty one, "unsupported") is kept, together with the
/// level's environment as the user has it.
fn take_permissions(profile: &mut AgentProfile, bundled: &AgentProfile) {
    let own = profile.permission_args.clone().unwrap_or_default();
    if own.edits.is_none() && !profile.written.env_edits {
        profile.permission_env.edits = bundled.permission_env.edits.clone();
    }
    if own.auto.is_none() && !profile.written.env_auto {
        profile.permission_env.auto = bundled.permission_env.auto.clone();
    }
    if own.full.is_none() && !profile.written.env_full {
        profile.permission_env.full = bundled.permission_env.full.clone();
    }
    if let Some(mut merged) = bundled.permission_args.clone() {
        merged.edits = own.edits.or(merged.edits);
        merged.auto = own.auto.or(merged.auto);
        merged.full = own.full.or(merged.full);
        profile.permission_args = Some(merged);
    }
}
