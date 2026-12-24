use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::AppHandle;

use super::attention::SessionAttention;
use super::history::TerminalOutputSnapshot;
use super::job::ProcessJob;
use super::input::InputQueue;
use super::launch::{resolve_program, resolve_shell, resolve_working_directory};
use super::output::{OutputSink, SessionOutput};
use super::profiles::find_agent_profile;
use super::reader::{spawn_output_reader, OutputGate};
use super::resources::{read_process_start_time, TerminalProcessRoot};
use super::{ShellKind, TerminalInfo};

mod agent;
mod idle;
mod reap;
#[cfg(test)]
use reap::reap_all_bounded;
pub use agent::{resolve_agent_directory, resolve_agent_program, ScreenSource};
pub use reap::{close_session, reap_all_on_exit, PendingKill};

pub(super) struct TerminalSession {
    pub(super) process_id: Option<u32>,
    pub(super) process_start_time: Option<u64>,
    pub(super) shell: String,
    pub(super) working_directory: String,
    pub(super) pty_input: InputQueue,
    pub(super) master: Mutex<Box<dyn MasterPty + Send>>,
    pub(super) child: Mutex<Box<dyn Child + Send + Sync>>,
    pub(super) output: Arc<SessionOutput>,
    pub(super) output_gate: Arc<OutputGate>,
    pub(super) attention: Arc<SessionAttention>,
    pub(super) job: Option<ProcessJob>,
}

impl TerminalSession {
    /// Kills every process started from this terminal, not only the shell.
    /// Non-blocking, so it may run before the manager lock is released.
    pub(super) fn terminate_tree(&self) {
        if let Some(job) = &self.job {
            job.terminate();
        }
    }
}

pub const MAX_TERMINAL_INPUT_BYTES: usize = 64 * 1024;

/// Environment variable every terminal gets: its own session id (for diagnostics only; the bridge
/// finds a caller's terminal through the process tree, never through this value).
pub const SESSION_ID_ENV: &str = "YERMINAL_SESSION_ID";

/// Environment variable with the bridge endpoint this Yerminal serves, so an agent or MCP helper
/// started in a terminal connects to this instance. Left out when the platform has no endpoint.
pub const BRIDGE_ENV: &str = "YERMINAL_BRIDGE";

/// Variables every terminal process starts with, before the caller's own (which come after and
/// win on a clash).
pub(super) fn session_env(id: &str, bridge_endpoint: &str) -> Vec<(String, String)> {
    let mut env = vec![
        ("TERM".to_owned(), "xterm-256color".to_owned()),
        ("COLORTERM".to_owned(), "truecolor".to_owned()),
        (SESSION_ID_ENV.to_owned(), id.to_owned()),
    ];
    if !bridge_endpoint.is_empty() {
        env.push((BRIDGE_ENV.to_owned(), bridge_endpoint.to_owned()));
    }
    env
}

/// What a start adds to a program: environment variables and arguments after its own.
#[derive(Debug, Clone, Default)]
pub struct SpawnOptions {
    pub env: Vec<(String, String)>,
    pub args: Vec<String>,
}

fn validate_terminal_input(data: &str) -> Result<(), String> {
    if data.len() > MAX_TERMINAL_INPUT_BYTES {
        return Err("Terminal input chunk is too large".to_owned());
    }
    Ok(())
}

/// Writes `data` to a session behind the shared manager mutex. The session
/// handle is taken under the lock and the guard is dropped before the
/// (potentially blocking) PTY write, so one stalled terminal cannot freeze
/// every other terminal command.
pub fn write_to_session(
    manager: &Mutex<SessionManager>,
    session_id: &str,
    data: &str,
) -> Result<(), String> {
    validate_terminal_input(data)?;
    let input = manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .input(session_id)?;
    input.write(data)
}

/// Write handle for one terminal session that does not borrow the
/// `SessionManager`, so the global manager lock is not held while writing.
pub struct TerminalInput(Arc<TerminalSession>);

impl TerminalInput {
    pub fn write(&self, data: &str) -> Result<(), String> {
        validate_terminal_input(data)?;
        self.0.attention.observe_input(data);
        self.0.pty_input.enqueue(data.as_bytes())
    }
}

/// Ids closed before their create ran. Create and close are async commands, so the
/// IPC order is not kept; a tombstone makes the late create refuse to start.
const MAX_EARLY_CLOSES: usize = 64;

#[derive(Default)]
pub struct SessionManager {
    sessions: HashMap<String, Arc<TerminalSession>>,
    early_closes: Vec<String>,
}

impl SessionManager {
    /// Checked under the manager lock before a process is spawned. Consumes the tombstone.
    fn reserve_start(&mut self, id: &str) -> Result<(), String> {
        match self.early_closes.iter().position(|closed| closed == id) {
            Some(index) => {
                self.early_closes.remove(index);
                Err("Terminal session was closed before it started".to_owned())
            }
            None => Ok(()),
        }
    }

    pub fn create(
        &mut self,
        app: AppHandle,
        id: String,
        shell: ShellKind,
        working_directory: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        if let Some(info) = self.existing_info(&id) {
            return Ok(info);
        }
        self.reserve_start(&id)?;
        let cwd = resolve_working_directory(working_directory)?;
        let executable = resolve_shell(shell)?;
        self.spawn_process(
            app,
            id,
            executable,
            SpawnOptions::default(),
            shell.label().to_owned(),
            false,
            cwd,
            cols,
            rows,
        )
    }

    pub fn create_agent(
        &mut self,
        app: AppHandle,
        id: String,
        profile_id: &str,
        working_directory: Option<String>,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        self.create_agent_with(app, id, profile_id, working_directory, cols, rows, SpawnOptions::default())
    }

    /// [`Self::create_agent`] with `options` added to the profile's environment and arguments.
    /// A sub-agent's id is never started again once its session is gone.
    #[allow(clippy::too_many_arguments)]
    pub fn create_agent_with(
        &mut self,
        app: AppHandle,
        id: String,
        profile_id: &str,
        working_directory: Option<String>,
        cols: u16,
        rows: u16,
        options: SpawnOptions,
    ) -> Result<TerminalInfo, String> {
        if let Some(info) = self.existing_info(&id) {
            return Ok(info);
        }
        if crate::agents::is_sub_agent(&app, &id) && options.args.is_empty() {
            return Err("This sub-agent has ended; start a new one".to_owned());
        }
        let profile = find_agent_profile(&app, profile_id)?
            .ok_or_else(|| format!("Unknown agent profile: {profile_id}"))?;
        if let Some(info) = self.existing_info(&id) {
            return Ok(info);
        }
        self.reserve_start(&id)?;
        let cwd = resolve_working_directory(working_directory)?;
        let executable = resolve_program(&profile.command)?;
        let mut args = profile.args;
        args.extend(options.args);
        let args = crate::agent_usage::with_status_line(&app, &profile.command, &executable, &cwd, args);
        self.spawn_process(
            app,
            id,
            executable,
            SpawnOptions { env: options.env, args },
            profile.name,
            true,
            cwd,
            cols,
            rows,
        )
    }

    /// Returns the running session registered under `id`. A session whose
    /// process has exited is reaped instead, so `create` spawns a fresh one
    /// rather than reattaching the UI to a dead terminal.
    fn existing_info(&mut self, id: &str) -> Option<TerminalInfo> {
        // Only a reported exit status proves the process is gone; a wait error
        // or a poisoned lock keeps the session rather than killing a live shell.
        let exited = self.sessions.get(id).is_some_and(|session| {
            session
                .child
                .lock()
                .map(|mut child| matches!(child.try_wait(), Ok(Some(_))))
                .unwrap_or(false)
        });
        if exited {
            self.remove_and_reap(id);
            return None;
        }
        self.sessions.get(id).map(|session| TerminalInfo {
            id: id.to_owned(),
            shell: session.shell.clone(),
            working_directory: session.working_directory.clone(),
        })
    }

    /// Makes `sink` the session's only output channel and returns the history
    /// it must replay first. Output after the snapshot goes to the sink only.
    pub fn attach_output(
        &self,
        id: &str,
        token: u32,
        sink: Arc<dyn OutputSink>,
    ) -> Result<TerminalOutputSnapshot, String> {
        Ok(self.session(id)?.output.attach(token, sink))
    }

    /// Detaches the sink identified by `token`. A sink that was already replaced,
    /// or a session that is gone, is left alone.
    pub fn detach_output(&self, id: &str, token: u32) {
        if let Some(session) = self.sessions.get(id) {
            session.output.detach(token);
        }
    }

    pub fn ack_output(&self, id: &str, token: u32, bytes: usize) {
        if let Some(session) = self.sessions.get(id) {
            session.output.ack(token, bytes);
        }
    }

    fn spawn_process(
        &mut self,
        app: AppHandle,
        id: String,
        executable: String,
        options: SpawnOptions,
        label: String,
        program_root: bool,
        cwd: PathBuf,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        if id.is_empty()
            || id.len() > 64
            || !id
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '-')
        {
            return Err("Invalid terminal session identifier".to_owned());
        }
        if self.sessions.contains_key(&id) {
            return Err("Terminal session identifier already exists".to_owned());
        }
        let pty = native_pty_system();
        let pair = pty
            .openpty(PtySize {
                rows: rows.clamp(2, 300),
                cols: cols.clamp(2, 500),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("Could not create terminal: {error}"))?;

        let mut command = CommandBuilder::new(&executable);
        command.args(options.args);
        command.cwd(&cwd);
        for (key, value) in session_env(&id, &crate::bridge::endpoint()) {
            command.env(key, value);
        }
        for (key, value) in options.env {
            command.env(key, value);
        }
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| format!("Could not open terminal output: {error}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| format!("Could not open terminal input: {error}"))?;
        // Dropped (and its thread ends) if spawning the process fails below.
        let pty_input = InputQueue::spawn(writer)?;
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| format!("Could not start {executable}: {error}"))?;
        let process_id = child.process_id();
        // Every process the shell starts from now on joins this job; a missing
        // job only loses the tree kill, so it never fails the start.
        let job = ProcessJob::for_session(process_id);
        let process_start_time = process_id.and_then(read_process_start_time);
        drop(pair.slave);

        let working_directory = cwd.to_string_lossy().into_owned();
        let output = SessionOutput::new(&id);
        let output_gate = Arc::new(OutputGate::new());
        let attention = Arc::new(SessionAttention::new(program_root));
        let session = Arc::new(TerminalSession {
            process_id,
            process_start_time,
            shell: label.clone(),
            working_directory: working_directory.clone(),
            pty_input,
            master: Mutex::new(pair.master),
            child: Mutex::new(child),
            output: Arc::clone(&output),
            output_gate: Arc::clone(&output_gate),
            attention: Arc::clone(&attention),
            job,
        });
        self.sessions.insert(id.clone(), Arc::clone(&session));
        if let Err(error) = spawn_output_reader(app, id.clone(), reader, output, output_gate, attention) {
            self.remove_and_reap(&id);
            return Err(error);
        }

        Ok(TerminalInfo {
            id,
            shell: label,
            working_directory,
        })
    }

    pub(crate) fn process_roots(
        &self,
        session_ids: &[String],
    ) -> Result<Vec<TerminalProcessRoot>, String> {
        if session_ids.len() > 128 {
            return Err("Too many terminal sessions requested".to_owned());
        }
        Ok(session_ids.iter().map(|id| self.process_root(id)).collect())
    }

    /// Process roots of every session this manager owns, for the all-terminals total.
    pub(crate) fn all_process_roots(&self) -> Vec<TerminalProcessRoot> {
        self.sessions.keys().map(|id| self.process_root(id)).collect()
    }

    fn process_root(&self, id: &str) -> TerminalProcessRoot {
        let Some(session) = self.sessions.get(id) else {
            return TerminalProcessRoot {
                session_id: id.to_owned(),
                process_id: None,
                process_start_time: None,
                running: false,
            };
        };
        let running = session
            .child
            .lock()
            .map(|mut child| matches!(child.try_wait(), Ok(None)))
            .unwrap_or(false);
        TerminalProcessRoot {
            session_id: id.to_owned(),
            process_id: session.process_id,
            process_start_time: session.process_start_time,
            running,
        }
    }

    /// Shell process of every session: `(id, process id, start time)`. Sessions without a known
    /// start time are left out (a bare process id cannot be trusted).
    pub(crate) fn session_roots(&self) -> Vec<(String, u32, u64)> {
        self.sessions
            .iter()
            .filter_map(|(id, s)| Some((id.clone(), s.process_id?, s.process_start_time?)))
            .collect()
    }

    /// Looks up a session's input handle so callers can release the manager
    /// lock before performing the (potentially blocking) PTY write.
    pub fn input(&self, id: &str) -> Result<TerminalInput, String> {
        self.session(id).map(TerminalInput)
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        validate_terminal_input(data)?;
        self.input(id)?.write(data)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = self.session(id)?;
        let master = session
            .master
            .lock()
            .map_err(|_| "Terminal resize is unavailable".to_owned())?;
        master
            .resize(PtySize {
                rows: rows.clamp(2, 300),
                cols: cols.clamp(2, 500),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("Could not resize terminal: {error}"))
    }

    /// Removes the session and returns its child for reaping. The caller kills and
    /// waits on the handle after releasing the manager lock.
    pub fn close(&mut self, id: &str) -> Result<Option<PendingKill>, String> {
        let Some(session) = self.sessions.remove(id) else {
            // Not started yet (its create may still be in flight or queued behind this close).
            if self.early_closes.len() >= MAX_EARLY_CLOSES {
                self.early_closes.remove(0);
            }
            self.early_closes.push(id.to_owned());
            return Ok(None);
        };
        Ok(Some(Self::shut_down_streams(session)))
    }

    /// Removes every session and returns their children for reaping; see `close`.
    pub fn close_all(&mut self) -> Vec<PendingKill> {
        self.sessions
            .drain()
            .map(|(_, session)| Self::shut_down_streams(session))
            .collect()
    }

    /// Closes the cheap, non-blocking parts of a session under the manager lock.
    fn shut_down_streams(session: Arc<TerminalSession>) -> PendingKill {
        // Silence the reader first: the id may be reused by a new session.
        session.output_gate.deactivate();
        session.output.close();
        session.pty_input.shutdown();
        PendingKill::new(session)
    }

    /// Closes `id` and reaps its child in the background. For call sites that
    /// already run under the manager lock and have no caller to hand the handle to.
    fn remove_and_reap(&mut self, id: &str) {
        if let Ok(Some(pending)) = self.close(id) {
            pending.reap_in_background(id);
        }
    }

    fn session(&self, id: &str) -> Result<Arc<TerminalSession>, String> {
        self.sessions
            .get(id)
            .cloned()
            .ok_or_else(|| "Terminal session was not found".to_owned())
    }
}

#[cfg(test)]
mod tests;
