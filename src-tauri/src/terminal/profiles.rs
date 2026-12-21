use std::fs;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::agents::permission::{Level, PermissionArgs, DEFAULT_MAX};
use crate::agents::registry::Limits;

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
    /// Flags a sub-agent start adds per permission level (`edits`, `full`). A user profile without
    /// them inherits the bundled profile's flags of the same id.
    #[serde(default)]
    pub permission_args: Option<PermissionArgs>,
    /// Highest permission level a sub-agent of this profile may get (default `edits`). Never
    /// inherited from a bundled profile.
    #[serde(default)]
    pub max_permission: Option<Level>,
    /// Model names the tool accepts. Inherited from the bundled profile when empty.
    #[serde(default)]
    pub models: Vec<String>,
    /// Flag that selects a model (`--model`). Inherited from the bundled profile when absent.
    #[serde(default)]
    pub model_flag: Option<String>,
    /// Short notes describing what each permission level does. Inherited when absent.
    #[serde(default)]
    pub level_notes: Option<LevelNotes>,
}

/// Human-readable notes per permission level, shown in the help panel.
#[derive(Clone, Default, Deserialize, Serialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct LevelNotes {
    pub ask: Option<String>,
    pub edits: Option<String>,
    pub full: Option<String>,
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

/// Flags per permission level as shown to the UI (empty list = no flags).
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct PermissionFlags {
    pub ask: Vec<String>,
    pub edits: Vec<String>,
    pub full: Vec<String>,
}

/// Full description of a profile for the help panel.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfileDetail {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub prompt_flag: Option<String>,
    pub max_permission: Level,
    pub permission_args: PermissionFlags,
    pub supported: Vec<Level>,
    pub can_main: bool,
    pub can_sub: bool,
    pub config_path: String,
    pub models: Vec<String>,
    pub model_flag: Option<String>,
    pub level_notes: Option<LevelNotes>,
}

/// Pure mapping of profiles to their details. `ask` needs no flags, so it is always supported;
/// `edits` and `full` are supported only with non-empty flags.
pub fn details_from(profiles: &[AgentProfile], config_path: &str) -> Vec<AgentProfileDetail> {
    profiles
        .iter()
        .map(|profile| {
            let flags = |list: Option<&Vec<String>>| list.cloned().unwrap_or_default();
            let permission = profile.permission_args.as_ref();
            let edits = flags(permission.and_then(|p| p.edits.as_ref()));
            let full = flags(permission.and_then(|p| p.full.as_ref()));
            let mut supported = vec![Level::Ask];
            if !edits.is_empty() {
                supported.push(Level::Edits);
            }
            if !full.is_empty() {
                supported.push(Level::Full);
            }
            AgentProfileDetail {
                id: profile.id.clone(),
                name: profile.name.clone(),
                command: profile.command.clone(),
                args: profile.args.clone(),
                prompt_flag: profile.prompt_flag.clone(),
                max_permission: profile.max_permission.unwrap_or(DEFAULT_MAX),
                can_sub: supported.len() > 1,
                permission_args: PermissionFlags { ask: Vec::new(), edits, full },
                supported,
                can_main: true,
                config_path: config_path.to_owned(),
                models: profile.models.clone(),
                model_flag: profile.model_flag.clone(),
                level_notes: profile.level_notes.clone(),
            }
        })
        .collect()
}

pub fn agent_profile_details(app: &AppHandle) -> Result<Vec<AgentProfileDetail>, String> {
    let config_directory = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("Could not locate app configuration folder: {error}"))?;
    let profiles = load_agent_profiles_from(&config_directory)?;
    let path = config_directory.join("agents.toml");
    Ok(details_from(&profiles, &path.to_string_lossy()))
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
    let content = read_agents_content(config_directory)?;
    let (mut profiles, warnings) = parse_user_profiles(&content);
    for warning in &warnings {
        eprintln!("[agent-profiles] {warning}");
    }
    // Built-in profiles that the user's file lacks are added (in memory; the file is not changed).
    // A profile with the same id as the user's own is never replaced.
    let builtin = toml::from_str::<AgentConfig>(include_str!("../../agents.toml"))
        .map_err(|error| format!("Could not parse bundled agent profiles: {error}"))?
        .agents;
    inherit_permission_args(&mut profiles, &builtin);
    for profile in builtin {
        if !profiles.iter().any(|known| known.id == profile.id) {
            profiles.push(profile);
        }
    }
    Ok(profiles)
}

/// The agent-tree limits of the user's `agents.toml`; defaults when it cannot be read.
pub fn load_agent_limits(app: &AppHandle) -> Limits {
    let Ok(config_directory) = app.path().app_config_dir() else {
        return Limits::default();
    };
    match read_agents_content(&config_directory) {
        Ok(content) => {
            let (limits, warnings) = parse_limits(&content);
            for warning in &warnings {
                eprintln!("[agent-profiles] {warning}");
            }
            limits
        }
        Err(_) => Limits::default(),
    }
}

/// The `[limits]` table of an `agents.toml` text. A missing table, or a value that is not an
/// integer of at least 1 (a boolean for `close_cascade`), leaves the default for that value.
pub(crate) fn parse_limits(content: &str) -> (Limits, Vec<String>) {
    let mut limits = Limits::default();
    let mut warnings = Vec::new();
    let Ok(table) = content.parse::<toml::Table>() else {
        return (limits, warnings);
    };
    let Some(section) = table.get("limits") else {
        return (limits, warnings);
    };
    let Some(section) = section.as_table() else {
        warnings.push("`limits` must be a table; using default limits".to_owned());
        return (limits, warnings);
    };
    let mut count = |name: &str, target: &mut usize| match section.get(name) {
        None => {}
        Some(toml::Value::Integer(value)) if *value >= 1 => *target = *value as usize,
        Some(_) => warnings.push(format!("`limits.{name}` must be an integer of at least 1; using the default")),
    };
    count("max_depth", &mut limits.max_depth);
    count("max_live_per_parent", &mut limits.max_live_per_parent);
    count("max_live_total", &mut limits.max_live_total);
    count("max_ended_per_parent", &mut limits.max_ended_per_parent);
    match section.get("close_cascade") {
        None => {}
        Some(toml::Value::Boolean(value)) => limits.close_cascade = *value,
        Some(_) => warnings.push("`limits.close_cascade` must be true or false; using the default".to_owned()),
    }
    (limits, warnings)
}

/// The text of `agents.toml` (guarded; the bundled file is written when none exists).
fn read_agents_content(config_directory: &std::path::Path) -> Result<String, String> {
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
    Ok(content)
}

/// A user profile takes `permission_args`, `models`, `model_flag` and `level_notes` from the bundled
/// profile with the same id (an alias such as `agy` is followed), but only where its own value is
/// missing (empty list or `None`). `max_permission` is never taken over.
fn inherit_permission_args(profiles: &mut [AgentProfile], builtin: &[AgentProfile]) {
    for profile in profiles.iter_mut() {
        let id = if builtin.iter().any(|known| known.id == profile.id) {
            profile.id.as_str()
        } else {
            PROFILE_ALIASES
                .iter()
                .find(|(alias, _)| *alias == profile.id)
                .map_or(profile.id.as_str(), |(_, id)| *id)
        };
        if let Some(bundled) = builtin.iter().find(|known| known.id == id) {
            if profile.permission_args.is_none() {
                profile.permission_args = bundled.permission_args.clone();
            }
            if profile.models.is_empty() {
                profile.models = bundled.models.clone();
            }
            if profile.model_flag.is_none() {
                profile.model_flag = bundled.model_flag.clone();
            }
            if profile.level_notes.is_none() {
                profile.level_notes = bundled.level_notes.clone();
            }
        }
    }
}

/// Maximum number of profiles accepted from the user's file.
const MAX_PROFILES: usize = 64;

/// Why a profile is unusable, or `None`. Only the id and command matter for starting an agent: the
/// display `name` may hold any text (parentheses included).
fn profile_problem(profile: &AgentProfile) -> Option<String> {
    if profile.id.is_empty() || profile.id.len() > 64 {
        return Some("`id` must be 1 to 64 bytes long".to_owned());
    }
    if profile.command.is_empty() {
        return Some("`command` must not be empty".to_owned());
    }
    if profile.args.len() > 32 {
        return Some("`args` may hold at most 32 items".to_owned());
    }
    if profile.prompt_flag.as_deref().is_some_and(|flag| flag.is_empty() || flag.len() > 64) {
        return Some("`prompt_flag` must be 1 to 64 bytes long".to_owned());
    }
    if let Some(permission) = &profile.permission_args {
        let lists = [&permission.edits, &permission.full];
        if lists.iter().any(|list| list.as_ref().is_some_and(|list| list.len() > 32)) {
            return Some("`permission_args` lists may hold at most 32 items".to_owned());
        }
    }
    if profile.models.len() > 32 {
        return Some("`models` may hold at most 32 items".to_owned());
    }
    if profile.models.iter().any(|model| {
        model.is_empty() || model.len() > 64 || model.chars().any(char::is_whitespace)
    }) {
        return Some("each `models` entry must be 1 to 64 bytes long without whitespace".to_owned());
    }
    if profile.model_flag.as_deref().is_some_and(|flag| flag.is_empty() || flag.len() > 64) {
        return Some("`model_flag` must be 1 to 64 bytes long".to_owned());
    }
    None
}

/// Parses `[[agents]]` entries one by one. Invalid entries are skipped and described in the
/// returned warnings; a syntax error in the whole file yields no profiles and one warning.
pub(crate) fn parse_user_profiles(content: &str) -> (Vec<AgentProfile>, Vec<String>) {
    let mut warnings = Vec::new();
    let table = match content.parse::<toml::Table>() {
        Ok(table) => table,
        Err(error) => {
            warnings.push(format!(
                "agents.toml could not be parsed, using built-in profiles only: {error}"
            ));
            return (Vec::new(), warnings);
        }
    };
    let entries = match table.get("agents") {
        None => return (Vec::new(), warnings),
        Some(toml::Value::Array(entries)) => entries,
        Some(_) => {
            warnings.push(
                "`agents` must be an array of [[agents]] tables; using built-in profiles only"
                    .to_owned(),
            );
            return (Vec::new(), warnings);
        }
    };
    let mut profiles: Vec<AgentProfile> = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let label = entry
            .get("id")
            .and_then(toml::Value::as_str)
            .map_or_else(|| format!("#{index}"), |id| format!("#{index} (id \"{id}\")"));
        let profile = match entry.clone().try_into::<AgentProfile>() {
            Ok(profile) => profile,
            Err(error) => {
                warnings.push(format!("skipped [[agents]] entry {label}: {}", error.message()));
                continue;
            }
        };
        if let Some(problem) = profile_problem(&profile) {
            warnings.push(format!("skipped [[agents]] entry {label}: {problem}"));
        } else if profiles.iter().any(|known| known.id == profile.id) {
            warnings.push(format!("skipped [[agents]] entry {label}: duplicate id"));
        } else if profiles.len() >= MAX_PROFILES {
            warnings.push(format!(
                "skipped [[agents]] entry {label}: more than {MAX_PROFILES} profiles"
            ));
        } else {
            profiles.push(profile);
        }
    }
    (profiles, warnings)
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
