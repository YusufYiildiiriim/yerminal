//! What the sub-agent feature reads from and queues on sessions, without reaching into them.

use std::sync::Arc;

use tauri::AppHandle;

use super::{validate_terminal_input, SessionManager, SpawnOptions, TerminalInfo, TerminalInput};
use crate::terminal::launch::{resolve_program, resolve_working_directory};
use crate::terminal::profiles::find_agent_profile;

/// The output history of a session and its terminal size, to render what it shows.
pub struct ScreenSource {
    pub data: String,
    pub cols: u16,
    pub rows: u16,
}

impl TerminalInput {
    /// Types `text` and submits it: Enter follows as its own write after a short pause (see
    /// `InputQueue::enqueue_line`). Every line the app types for an agent goes through here.
    pub fn write_line(&self, text: &str) -> Result<(), String> {
        validate_terminal_input(text)?;
        self.0.attention.observe_input(text);
        self.0.pty_input.enqueue_line(text)
    }
}

impl SessionManager {
    /// Starts a sub-agent terminal of the profile `profile_id`. `options.args` is the complete
    /// argument list: the caller already placed the profile's own arguments in it.
    #[allow(clippy::too_many_arguments)]
    pub fn create_sub_agent(
        &mut self,
        app: AppHandle,
        id: String,
        profile_id: &str,
        working_directory: &str,
        cols: u16,
        rows: u16,
        options: SpawnOptions,
    ) -> Result<TerminalInfo, String> {
        let profile = find_agent_profile(&app, profile_id)?
            .ok_or_else(|| format!("Unknown agent profile: {profile_id}"))?;
        self.reserve_start(&id)?;
        let cwd = resolve_working_directory(Some(working_directory.to_owned()))?;
        let executable = resolve_program(&profile.command)?;
        self.spawn_process(app, id, executable, options, profile.name, true, cwd, cols, rows)
    }

    /// The folder the session started in.
    pub fn working_directory(&self, id: &str) -> Option<String> {
        self.sessions.get(id).map(|session| session.working_directory.clone())
    }

    /// The kept output of the session and its current size; `None` when there is no such session.
    pub fn screen_source(&self, id: &str) -> Option<ScreenSource> {
        let session = self.sessions.get(id)?;
        let (cols, rows) = session
            .master
            .lock()
            .ok()
            .and_then(|master| master.get_size().ok())
            .map_or((120, 30), |size| (size.cols, size.rows));
        Some(ScreenSource { data: session.output.history_text(), cols, rows })
    }

    /// Whether the session's process still runs; `None` when there is no such session.
    pub fn is_running(&self, id: &str) -> Option<bool> {
        self.sessions.contains_key(id).then(|| self.process_root(id).running)
    }

    /// Whether the program in the session waits for input.
    pub fn is_waiting(&self, id: &str) -> bool {
        self.sessions.get(id).is_some_and(|session| session.attention.waiting())
    }

    /// Queues `line` (under `key`) to be typed into the session once its program waits for input.
    pub fn queue_line(&self, id: &str, key: &str, line: &str) -> bool {
        let Some(session) = self.sessions.get(id) else { return false };
        session.attention.queue_line(key, line);
        true
    }

    /// Drops the line queued under `key`, if it was not typed yet.
    pub fn withdraw_line(&self, id: &str, key: &str) {
        if let Some(session) = self.sessions.get(id) {
            session.attention.withdraw_line(key);
        }
    }

    /// Whether the line last queued under `key` was typed.
    pub fn line_typed(&self, id: &str, key: &str) -> bool {
        self.sessions.get(id).is_some_and(|session| session.attention.line_typed(key))
    }

    /// Sessions whose program waits for input and has queued lines, with those lines (taken).
    pub(in crate::terminal) fn deliverable_lines(&self) -> Vec<(TerminalInput, String)> {
        self.sessions
            .values()
            .filter_map(|session| Some((TerminalInput(Arc::clone(session)), session.attention.take_deliverable()?)))
            .collect()
    }
}

/// The executable an agent profile's `command` starts (searched on `PATH`, with `PATHEXT`).
pub fn resolve_agent_program(command: &str) -> Result<String, String> {
    resolve_program(command)
}

/// `path` as an existing, canonical folder.
pub fn resolve_agent_directory(path: &str) -> Result<String, String> {
    resolve_working_directory(Some(path.to_owned()))
        .map(|path| path.to_string_lossy().into_owned())
}
