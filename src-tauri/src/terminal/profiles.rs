use std::fs;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Clone, Deserialize)]
pub struct AgentProfile {
    pub id: String,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Flag that takes a sub-agent's task as its value (`--prompt`). Without it the task is the
    /// last positional argument. Only sub-agent starts pass it; the profile's own start does not.
    #[serde(default)]
    pub prompt_flag: Option<String>,
}

#[derive(Deserialize)]
struct AgentConfig {
    agents: Vec<AgentProfile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfileInfo {
    pub id: String,
    pub name: String,
}

pub fn load_agent_profiles(app: &AppHandle) -> Result<Vec<AgentProfile>, String> {
    let config_directory = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Could not locate app configuration folder: {error}"))?;
    load_agent_profiles_from(&config_directory)
}

/// Guarded read of `agents.toml` in `config_directory`: a file changed outside the app (and not
/// yet approved) is not applied, the last known good content is used instead.
pub(crate) fn load_agent_profiles_from(
    config_directory: &std::path::Path,
) -> Result<Vec<AgentProfile>, String> {
    use crate::settings_guard::{guarded_write, last_good_if_changed};
    fs::create_dir_all(config_directory)
        .map_err(|error| format!("Could not create app configuration folder: {error}"))?;
    let path = config_directory.join("agents.toml");
    let content = match last_good_if_changed(config_directory, "agents.toml")
        .and_then(|bytes| String::from_utf8(bytes).ok())
    {
        Some(good) => good,
        None => {
            if !path.exists() {
                guarded_write(
                    config_directory,
                    "agents.toml",
                    include_str!("../../agents.toml").as_bytes(),
                )
                .map_err(|error| format!("Could not create default agent profiles: {error}"))?;
            }
            fs::read_to_string(path)
                .map_err(|error| format!("Could not read agent profiles: {error}"))?
        }
    };
    let mut profiles = toml::from_str::<AgentConfig>(&content)
        .map_err(|error| format!("Could not parse agent profiles: {error}"))?
        .agents;
    // Built-in profiles that the user's file lacks are added (in memory; the file is not changed).
    // A profile with the same id as the user's own is never replaced.
    let builtin = toml::from_str::<AgentConfig>(include_str!("../../agents.toml"))
        .map_err(|error| format!("Could not parse bundled agent profiles: {error}"))?
        .agents;
    for profile in builtin {
        if !profiles.iter().any(|known| known.id == profile.id) {
            profiles.push(profile);
        }
    }
    if profiles.len() > 20
        || profiles.iter().any(|profile| {
            profile.id.is_empty()
                || profile.id.len() > 64
                || profile.command.is_empty()
                || profile.args.len() > 32
                || profile.prompt_flag.as_deref().is_some_and(|flag| flag.is_empty() || flag.len() > 64)
        })
    {
        return Err(
            "Agent profiles exceed the supported limits or contain an invalid profile".to_owned(),
        );
    }
    Ok(profiles)
}

/// Other names a built-in profile answers to. `agy` is the Antigravity CLI command and the name the
/// agents MCP server offers; the bundled profile id is `antigravity`.
const PROFILE_ALIASES: &[(&str, &str)] = &[("agy", "antigravity")];

/// The profile named `tool` (built-ins merged), used by every start path. An exact id wins (so a
/// user profile whose id is an alias is used as is); otherwise a known alias is followed.
pub fn find_agent_profile(app: &AppHandle, tool: &str) -> Result<Option<AgentProfile>, String> {
    let config_directory = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Could not locate app configuration folder: {error}"))?;
    find_agent_profile_in(&config_directory, tool)
}

pub(crate) fn find_agent_profile_in(
    config_directory: &std::path::Path,
    tool: &str,
) -> Result<Option<AgentProfile>, String> {
    let profiles = load_agent_profiles_from(config_directory)?;
    let target = if profiles.iter().any(|profile| profile.id == tool) {
        tool
    } else {
        PROFILE_ALIASES
            .iter()
            .find(|(alias, _)| *alias == tool)
            .map_or(tool, |(_, id)| *id)
    };
    Ok(profiles.into_iter().find(|profile| profile.id == target))
}

pub fn agent_profile_list(app: &AppHandle) -> Result<Vec<AgentProfileInfo>, String> {
    load_agent_profiles(app).map(|profiles| {
        profiles
            .into_iter()
            .map(|profile| AgentProfileInfo {
                id: profile.id,
                name: profile.name,
            })
            .collect()
    })
}

#[cfg(test)]
mod tests;
