//! The `[limits]` table of `agents.toml`.

use tauri::{AppHandle, Manager};

use super::read_agents_content;
use crate::agents::registry::Limits;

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
