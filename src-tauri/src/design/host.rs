//! What design mode needs from the running app. Implemented by `tauri::AppHandle`; tests use a fake.

use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::Value;
use tauri::{Emitter, Manager};

use super::launch::{LaunchError, LaunchSpec, Started};
use crate::terminal::SessionManager;

pub trait DesignHost: Clone + Send + Sync + 'static {
    /// The app data folder the design files live under.
    fn data_dir(&self) -> Result<PathBuf, String>;
    /// Tells the page something happened (`design-open`, `design-round-changed`, `design-highlight`).
    fn emit(&self, event: &str, payload: Value);
    /// Whether the app dock has an app with this id (ready-made or the user's own).
    fn app_exists(&self, id: &str) -> bool;
    /// The terminals that are open: id, shell process id and its start time.
    fn terminal_roots(&self) -> Vec<super::caller::TerminalRoot> {
        Vec::new()
    }
    /// Notes which agent program called from the terminal, to type lines only while it runs.
    fn remember_agent(&self, _caller: &super::caller::Caller) {}
    /// Types `text` into the terminal `id` and submits it with Enter.
    fn terminal_write_line(&self, _id: &str, _text: &str) -> Result<(), String> {
        Err("no terminals".to_owned())
    }
    /// Starts a program for the design area and waits for its window (see [`super::launch`]).
    fn launch(&self, _spec: &LaunchSpec) -> Result<Started, LaunchError> {
        Err(LaunchError::Unsupported("Starting programs is not available here".to_owned()))
    }
}

impl DesignHost for tauri::AppHandle {
    fn data_dir(&self) -> Result<PathBuf, String> {
        self.path().app_data_dir().map_err(|e| e.to_string())
    }

    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }

    fn terminal_roots(&self) -> Vec<super::caller::TerminalRoot> {
        let Some(manager) = self.try_state::<Mutex<SessionManager>>() else { return Vec::new() };
        let roots = manager.lock().map(|m| m.session_roots()).unwrap_or_default();
        roots
            .into_iter()
            .map(|(id, pid, start_time)| super::caller::TerminalRoot { id, pid, start_time })
            .collect()
    }

    fn remember_agent(&self, caller: &super::caller::Caller) {
        if let Some(manager) = self.try_state::<Mutex<SessionManager>>() {
            if let Ok(manager) = manager.lock() {
                manager.remember_agent(&caller.terminal, &caller.agent);
            }
        }
    }

    fn terminal_write_line(&self, id: &str, text: &str) -> Result<(), String> {
        let manager = self.try_state::<Mutex<SessionManager>>().ok_or("Terminal manager is unavailable")?;
        let input = manager.lock().map_err(|_| "Terminal manager is unavailable")?.input(id)?;
        input.write_line(text).map_err(|error| error.to_string())
    }

    fn app_exists(&self, id: &str) -> bool {
        match crate::app_panel_apps::load_for(self) {
            Ok(custom) => crate::app_panel_apps::list_all(&custom).iter().any(|a| a.id == id),
            Err(_) => false,
        }
    }

    fn launch(&self, spec: &LaunchSpec) -> Result<Started, LaunchError> {
        crate::app_panel::launch_for_design(spec)
    }
}
