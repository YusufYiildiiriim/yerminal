//! The design sessions: which projects the agent opened design mode for. In memory only. Opening
//! a project again replaces its session; [`current`] is the one opened last (the page shows that).

use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// Sessions kept at once (the oldest is dropped).
const MAX_SESSIONS: usize = 16;

/// What `design_open` was asked to show: an app of the dock, a web address (the design area shows
/// it itself), or a program Yerminal starts for the design area.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum OpenTarget {
    App { app_id: String },
    Url { url: String },
    Command {
        command: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        args: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cwd: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Session {
    pub project_key: String,
    pub root: String,
    /// Client name of the bridge connection that opened the session.
    pub client: String,
    /// Process of that client, as the bridge read it from the OS.
    pub caller_pid: Option<u32>,
    /// The terminal the client runs in (found by walking its parent processes); `None` when it
    /// does not run in a yerminal terminal.
    pub terminal_id: Option<String>,
    pub target: Option<OpenTarget>,
}

/// Oldest first.
static ACTIVE: Mutex<Vec<Session>> = Mutex::new(Vec::new());

fn active() -> std::sync::MutexGuard<'static, Vec<Session>> {
    ACTIVE.lock().unwrap_or_else(|p| p.into_inner())
}

pub fn set(session: Session) {
    let mut all = active();
    all.retain(|s| s.project_key != session.project_key);
    all.push(session);
    if all.len() > MAX_SESSIONS {
        all.remove(0);
    }
}

/// The session opened last.
pub fn current() -> Option<Session> {
    active().last().cloned()
}

/// The session of project `key`.
pub fn current_for(key: &str) -> Option<Session> {
    active().iter().find(|s| s.project_key == key).cloned()
}

pub fn clear(key: &str) {
    active().retain(|s| s.project_key != key);
}
