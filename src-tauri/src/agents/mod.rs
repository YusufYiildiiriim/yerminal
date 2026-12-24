//! Sub-agent terminals: an agent running in a terminal starts other agents in new terminals
//! through the bridge (`agent_*` methods), follows them and reads their reports. Sub-agents may
//! start their own, up to the `[limits]` of `agents.toml`.

pub mod command;
pub mod host;
pub mod notices;
pub mod permission;
pub mod registry;
pub mod screen;
pub mod service;
pub mod spawn;
pub mod typed;
pub mod watcher;

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) mod fake;

use std::sync::Arc;

use tauri::Manager;

use registry::AgentRegistry;

/// Why a sub-agent operation failed; the bridge maps each to an error code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentError {
    NotInTerminal,
    NotFound,
    /// The sub-agent's program is not running any more, so nothing can be typed for it.
    AgentEnded,
    /// The sub-agent's program shows a menu, where typing could pick a choice.
    NeedsConfirmation,
    LimitReached(String),
    TaskTooLong(String),
    NotASubAgent,
    /// The agent tree would be deeper than allowed (message).
    DepthLimit(String),
    UnknownProfile(String),
    /// The profile has no flags for the asked permission level (message).
    PermissionUnsupported(String),
    /// The asked permission level is not allowed here (why, message).
    PermissionNotAllowed(permission::NotAllowed, String),
    BadRequest(String),
    Internal(String),
}

/// Whether the terminal `id` was started as a sub-agent in this run.
pub fn is_sub_agent(app: &tauri::AppHandle, id: &str) -> bool {
    app.try_state::<Arc<AgentRegistry>>().is_some_and(|registry| registry.is_sub_agent(id))
}
