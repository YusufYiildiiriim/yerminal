//! What the sub-agent feature reads from and queues on sessions, without reaching into them.

use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use super::{validate_terminal_input, SessionManager, SpawnOptions, TerminalInfo, TerminalInput, TerminalSession};
use crate::terminal::agent_chain::AgentProcess;
use crate::terminal::attention::{input_box, shows_menu};
use crate::terminal::input::{one_line, Line, LineError};
use crate::terminal::launch::{resolve_program, resolve_working_directory};
use crate::terminal::profiles::find_agent_profile;

/// The output history of a session and its terminal size, to render what it shows.
pub struct ScreenSource {
    pub data: String,
    pub cols: u16,
    pub rows: u16,
}

/// Longest wait for a line to be written; one that is still queued then (a terminal that reads
/// nothing) counts as accepted.
const LINE_TIMEOUT: Duration = Duration::from_secs(5);
/// Longest wait for the first screen of a program before a line is typed into it.
const START_TIMEOUT: Duration = Duration::from_secs(15);
const START_POLL: Duration = Duration::from_millis(250);

impl TerminalSession {
    /// Whether an agent program is there to read a line. A session that runs a program directly
    /// needs only that program; in a shell the agent must have called the app and still run.
    fn agent_ready(&self) -> Result<(), LineError> {
        let running = self.child.lock().is_ok_and(|mut child| matches!(child.try_wait(), Ok(None)));
        if running && (self.attention.program_root || self.attention.agent.alive()) {
            Ok(())
        } else {
            Err(LineError::NotRunning)
        }
    }

    fn screen_source(&self) -> ScreenSource {
        let size = self.master.lock().ok().and_then(|master| master.get_size().ok());
        let (cols, rows) = size.map_or((120, 30), |size| (size.cols, size.rows));
        ScreenSource { data: self.output.history_text(), cols, rows }
    }

    /// Whether the program shows a menu right now.
    fn check_menu(&self) -> bool {
        let now = Instant::now();
        let source = self.screen_source();
        let shown = shows_menu(source.data.as_bytes(), source.cols, source.rows);
        self.attention.note_menu(now, shown);
        shown
    }

    /// Whether a line can be typed now: an agent program is there and shows no menu.
    fn line_ready(&self) -> Result<(), LineError> {
        self.agent_ready()?;
        if self.check_menu() { Err(LineError::Confirming) } else { Ok(()) }
    }

    /// Waits until the first screen of a started program is there: it may be a question.
    fn wait_for_start(&self) {
        let deadline = Instant::now() + START_TIMEOUT;
        while !self.attention.start_settled(Instant::now()) && Instant::now() < deadline && self.agent_ready().is_ok() {
            std::thread::sleep(START_POLL);
        }
    }
}

impl TerminalInput {
    /// Types `text` and submits it: Enter follows as its own write after a short pause (see
    /// `InputQueue::enqueue_line`). Every line the app types for an agent goes through here. The
    /// agent program and its screen are checked right before the text and again right before Enter,
    /// so the line never runs as a shell command or picks a choice of a menu. Line breaks and other
    /// control characters in `text` become spaces. Blocks until the line is written; for a program that still starts, until its first screen is there.
    pub fn write_line(&self, text: &str) -> Result<(), LineError> {
        validate_terminal_input(text)?;
        self.0.agent_ready()?;
        self.0.wait_for_start();
        self.0.line_ready()?;
        self.0.attention.observe_line();
        let session = Arc::downgrade(&self.0);
        let guard = move |_| session.upgrade().map_or(Err(LineError::NotRunning), |session| session.line_ready());
        let (done, outcome) = mpsc::channel();
        self.0.pty_input.enqueue_line(Line::guarded(&one_line(text), guard, done))?;
        match outcome.recv_timeout(LINE_TIMEOUT) {
            Ok(outcome) => outcome,
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(()),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                Err(LineError::Failed("The terminal stopped taking input".to_owned()))
            }
        }
    }

    /// Notes whether the program shows a menu.
    pub(in crate::terminal) fn check_menu(&self) {
        if self.0.agent_ready().is_ok() {
            self.0.check_menu();
        } else {
            self.0.attention.note_menu(Instant::now(), false);
        }
    }

    /// Looks whether the text the user typed is still in the input box. A menu hides the box.
    pub(in crate::terminal) fn check_draft(&self) {
        if self.0.line_ready().is_err() {
            return;
        }
        let now = Instant::now();
        let source = self.0.screen_source();
        self.0.attention.note_box(now, input_box(source.data.as_bytes(), source.cols, source.rows));
    }

    /// Types the queued lines as one line. What could not be submitted stays queued.
    pub(in crate::terminal) fn deliver_queued(&self) {
        if self.0.line_ready().is_err() {
            return;
        }
        let Some(lines) = self.0.attention.take_deliverable() else { return };
        let text = lines.iter().map(|(_, line)| line.as_str()).collect::<Vec<_>>().join(" ");
        if self.write_line(&text).is_err() {
            self.0.attention.restore_lines(lines);
        }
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
        mut options: SpawnOptions,
    ) -> Result<TerminalInfo, String> {
        let profile = find_agent_profile(&app, profile_id)?
            .ok_or_else(|| format!("Unknown agent profile: {profile_id}"))?;
        self.reserve_start(&id)?;
        let cwd = resolve_working_directory(Some(working_directory.to_owned()))?;
        let executable = resolve_program(&profile.command)?;
        options.args = crate::agent_usage::with_status_line(&app, &profile.command, &executable, &cwd, options.args);
        self.spawn_process(app, id, executable, options, profile.name, true, cwd, cols, rows)
    }

    /// The folder the session started in.
    pub fn working_directory(&self, id: &str) -> Option<String> {
        self.sessions.get(id).map(|session| session.working_directory.clone())
    }

    /// The kept output of the session and its current size; `None` when there is no such session.
    pub fn screen_source(&self, id: &str) -> Option<ScreenSource> {
        self.sessions.get(id).map(|session| session.screen_source())
    }

    /// Whether the session's process still runs; `None` when there is no such session.
    pub fn is_running(&self, id: &str) -> Option<bool> {
        self.sessions.contains_key(id).then(|| self.process_root(id).running)
    }

    /// Whether the program in the session waits for input.
    pub fn is_waiting(&self, id: &str) -> bool {
        self.sessions.get(id).is_some_and(|session| session.attention.waiting())
    }

    /// Whether the program in the session shows a menu that waits for a choice.
    pub fn is_confirming(&self, id: &str) -> bool {
        self.sessions.get(id).is_some_and(|session| session.attention.confirming())
    }

    /// Queues `line` (under `key`) to be typed into the session once its program can take it.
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

    /// Sessions whose screen should be checked for a menu.
    pub(in crate::terminal) fn menu_checks(&self, now: Instant) -> Vec<TerminalInput> {
        let sessions = self.sessions.values().inspect(|session| session.attention.settle(now));
        sessions
            .filter(|session| session.attention.menu_due(now))
            .map(|session| TerminalInput(Arc::clone(session)))
            .collect()
    }

    /// Sessions with a queued line that waits for text the user may not have submitted.
    pub(in crate::terminal) fn draft_checks(&self, now: Instant) -> Vec<TerminalInput> {
        self.sessions
            .values()
            .filter(|session| session.attention.draft_due(now))
            .map(|session| TerminalInput(Arc::clone(session)))
            .collect()
    }

    /// Sessions whose program can take queued lines now.
    pub(in crate::terminal) fn deliverable(&self) -> Vec<TerminalInput> {
        self.sessions
            .values()
            .filter(|session| session.attention.has_deliverable())
            .map(|session| TerminalInput(Arc::clone(session)))
            .collect()
    }

    /// Notes which agent program runs in the session, from a call it just made.
    pub fn remember_agent(&self, id: &str, agent: &[AgentProcess]) {
        if let Some(session) = self.sessions.get(id) {
            session.attention.agent.learn(agent);
            session.attention.mark_started();
        }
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

#[cfg(test)]
mod tests;
