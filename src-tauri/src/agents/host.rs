//! What the sub-agent feature needs from the running app. Implemented by `tauri::AppHandle`;
//! tests use a fake.

use std::sync::{Arc, Mutex};

use serde_json::Value;
use tauri::{Emitter, Manager};

use super::permission::{Level, PermissionArgs, PermissionEnv};
use super::registry::{AgentRegistry, Limits};
use crate::terminal::caller::{caller_for_pid, TerminalRoot};
use crate::terminal::{LineError, ScreenSource, SessionManager, SpawnOptions};

/// Terminal size a sub-agent starts with; the page resizes it once it shows the terminal.
pub const START_COLS: u16 = 120;
pub const START_ROWS: u16 = 30;

/// An agent profile ready to start: its id, its own arguments and the executable it runs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedProfile {
    pub id: String,
    pub args: Vec<String>,
    /// Put first on the command line when a model is chosen.
    pub model_args: Vec<String>,
    /// Flag that takes the task as its value; sub-agent starts only.
    pub prompt_flag: Option<String>,
    /// Flags per permission level.
    pub permission_args: PermissionArgs,
    /// Highest permission level a sub-agent of this profile may get.
    pub max_permission: Level,
    /// Flag that selects a model (`--model`).
    pub model_flag: Option<String>,
    /// Environment variables per permission level.
    pub permission_env: PermissionEnv,
    /// CLI arguments that pre-approve the sub-agent tools.
    pub approve_args: Vec<String>,
    pub executable: String,
}

/// A sub-agent terminal to start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartSpec {
    pub id: String,
    pub profile_id: String,
    pub cwd: String,
    pub env: Vec<(String, String)>,
    /// Every argument after the executable, the profile's own included.
    pub args: Vec<String>,
}

pub trait AgentHost: Clone + Send + Sync + 'static {
    fn registry(&self) -> Arc<AgentRegistry>;
    /// The agent-tree limits (the `[limits]` table of `agents.toml`).
    fn limits(&self) -> Limits {
        Limits::default()
    }
    /// The terminal the process `pid` runs in.
    fn terminal_of(&self, pid: u32) -> Option<String>;
    /// The profile `tool`; `Ok(None)` when there is none.
    fn resolve_profile(&self, tool: &str) -> Result<Option<ResolvedProfile>, String>;
    /// The folder the terminal started in.
    fn working_directory(&self, terminal: &str) -> Option<String>;
    /// `path` as an existing, canonical folder.
    fn resolve_directory(&self, path: &str) -> Result<String, String>;
    /// Whether the canonical folder `dir` is isolated enough for the `full` permission level.
    fn is_isolated_dir(&self, dir: &str) -> bool;
    fn start(&self, spec: &StartSpec) -> Result<(), String>;
    fn screen(&self, terminal: &str) -> Option<ScreenSource>;
    /// Closes the terminal the way the user closing it does: its process tree is killed.
    fn close(&self, terminal: &str) -> Result<(), String>;
    /// Types `text` into the terminal and submits it with Enter, as long as its agent program runs
    /// and shows no menu.
    fn write_line(&self, terminal: &str, text: &str) -> Result<(), LineError>;
    /// Queues a line to type into the terminal once its program can take it (see `terminal::attention`).
    fn queue_line(&self, terminal: &str, key: &str, line: &str);
    fn withdraw_line(&self, terminal: &str, key: &str);
    /// Whether the line last queued under `key` was typed into the terminal.
    fn line_typed(&self, terminal: &str, key: &str) -> bool;
    /// `Some(running)` for an open terminal, `None` when it is gone.
    fn is_running(&self, terminal: &str) -> Option<bool>;
    fn is_waiting(&self, terminal: &str) -> bool;
    /// Whether the program shows a menu (folder trust, permission, a question) that waits for a choice.
    fn is_confirming(&self, terminal: &str) -> bool;
    fn emit(&self, event: &str, payload: Value);
}

fn with_manager<T>(app: &tauri::AppHandle, work: impl FnOnce(&mut SessionManager) -> T) -> Option<T> {
    let manager = app.try_state::<Mutex<SessionManager>>()?;
    let mut guard = manager.lock().ok()?;
    Some(work(&mut guard))
}

impl AgentHost for tauri::AppHandle {
    fn registry(&self) -> Arc<AgentRegistry> {
        match self.try_state::<Arc<AgentRegistry>>() {
            Some(registry) => Arc::clone(&registry),
            None => Arc::new(AgentRegistry::new()),
        }
    }

    fn limits(&self) -> Limits {
        crate::terminal::load_agent_limits(self)
    }

    fn terminal_of(&self, pid: u32) -> Option<String> {
        let roots = with_manager(self, |m| m.session_roots())?;
        let roots: Vec<TerminalRoot> =
            roots.into_iter().map(|(id, pid, start_time)| TerminalRoot { id, pid, start_time }).collect();
        let caller = caller_for_pid(&roots, pid)?;
        with_manager(self, |m| m.remember_agent(&caller.terminal, &caller.agent));
        Some(caller.terminal)
    }

    fn resolve_profile(&self, tool: &str) -> Result<Option<ResolvedProfile>, String> {
        let Some(profile) = crate::terminal::find_agent_profile(self, tool)? else {
            return Ok(None);
        };
        let executable = crate::terminal::resolve_agent_program(&profile.command)?;
        Ok(Some(ResolvedProfile {
            id: profile.id,
            args: profile.args,
            model_args: profile.model_args,
            prompt_flag: profile.prompt_flag,
            permission_args: profile.permission_args.unwrap_or_default(),
            max_permission: profile.max_permission.unwrap_or(super::permission::DEFAULT_MAX),
            model_flag: profile.model_flag,
            permission_env: profile.permission_env,
            approve_args: profile.approve_args,
            executable,
        }))
    }

    fn working_directory(&self, terminal: &str) -> Option<String> {
        with_manager(self, |m| m.working_directory(terminal)).flatten()
    }

    fn resolve_directory(&self, path: &str) -> Result<String, String> {
        crate::terminal::resolve_agent_directory(path)
    }

    fn is_isolated_dir(&self, dir: &str) -> bool {
        super::permission::is_isolated(std::path::Path::new(dir))
    }

    fn start(&self, spec: &StartSpec) -> Result<(), String> {
        let options = SpawnOptions { env: spec.env.clone(), args: spec.args.clone() };
        let app = self.clone();
        with_manager(self, move |m| {
            m.create_sub_agent(app, spec.id.clone(), &spec.profile_id, &spec.cwd, START_COLS, START_ROWS, options)
        })
        .ok_or_else(|| "Terminal manager is unavailable".to_owned())?
        .map(|_| ())
    }

    fn screen(&self, terminal: &str) -> Option<ScreenSource> {
        with_manager(self, |m| m.screen_source(terminal)).flatten()
    }

    fn close(&self, terminal: &str) -> Result<(), String> {
        let manager = self.try_state::<Mutex<SessionManager>>().ok_or("Terminal manager is unavailable")?;
        crate::terminal::close_session(&manager, terminal)
    }

    fn write_line(&self, terminal: &str, text: &str) -> Result<(), LineError> {
        with_manager(self, |m| m.input(terminal)).ok_or("Terminal manager is unavailable".to_owned())??.write_line(text)
    }

    fn queue_line(&self, terminal: &str, key: &str, line: &str) {
        with_manager(self, |m| m.queue_line(terminal, key, line));
    }

    fn withdraw_line(&self, terminal: &str, key: &str) {
        with_manager(self, |m| m.withdraw_line(terminal, key));
    }

    fn line_typed(&self, terminal: &str, key: &str) -> bool {
        with_manager(self, |m| m.line_typed(terminal, key)).unwrap_or(false)
    }

    fn is_running(&self, terminal: &str) -> Option<bool> {
        with_manager(self, |m| m.is_running(terminal)).flatten()
    }

    fn is_waiting(&self, terminal: &str) -> bool {
        with_manager(self, |m| m.is_waiting(terminal)).unwrap_or(false)
    }

    fn is_confirming(&self, terminal: &str) -> bool {
        with_manager(self, |m| m.is_confirming(terminal)).unwrap_or(false)
    }

    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }
}
