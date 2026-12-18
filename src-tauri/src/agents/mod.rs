//! Sub-agent terminals: an agent running in a terminal starts other agents in new terminals
//! through the bridge (`agent_*` methods), follows them and reads their reports. One level deep:
//! a sub-agent cannot start its own sub-agents.

pub mod host;
pub mod permission;
pub mod registry;
pub mod screen;
pub mod service;
pub mod spawn;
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
    LimitReached,
    TaskTooLong(String),
    NotASubAgent,
    NestedNotAllowed,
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
