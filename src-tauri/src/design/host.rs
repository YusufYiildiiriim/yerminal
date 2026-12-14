//! What design mode needs from the running app. Implemented by `tauri::AppHandle`; tests use a fake.

use std::path::PathBuf;

use serde_json::Value;
use tauri::{Emitter, Manager};

pub trait DesignHost: Clone + Send + Sync + 'static {
    /// The app data folder the design files live under.
    fn data_dir(&self) -> Result<PathBuf, String>;
    /// Tells the page something happened (`design-open`, `design-round-changed`, `design-highlight`).
    fn emit(&self, event: &str, payload: Value);
    /// Whether the app dock has an app with this id (ready-made or the user's own).
    fn app_exists(&self, id: &str) -> bool;
}

impl DesignHost for tauri::AppHandle {
    fn data_dir(&self) -> Result<PathBuf, String> {
        self.path().app_data_dir().map_err(|e| e.to_string())
    }

    fn emit(&self, event: &str, payload: Value) {
        let _ = Emitter::emit(self, event, payload);
    }

    fn app_exists(&self, id: &str) -> bool {
        match crate::app_panel_apps::load_for(self) {
            Ok(custom) => crate::app_panel_apps::list_all(&custom).iter().any(|a| a.id == id),
            Err(_) => false,
        }
    }
}
