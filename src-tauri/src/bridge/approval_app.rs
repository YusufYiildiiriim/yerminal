//! The app side of `add_app`: the approval window and its Tauri commands. Kept thin; the logic is
//! in `approval` (tested without a running app).

use std::time::Duration;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use super::approval::{
    apply_add, approval_window_only, AddError, ApprovalHost, ApprovalRequest, Approvals, ValidAdd, APPROVAL_CHANGED_EVENT,
    APPROVAL_WINDOW, APPS_CHANGED_EVENT,
};
use crate::app_panel_apps::{self as apps, AppInfo};

/// The one request slot of the running app.
static APPROVALS: Approvals = Approvals::new();

/// How long opening waits for a window of an earlier request to finish closing.
const CLOSING_WAIT: Duration = Duration::from_millis(1500);

impl ApprovalHost for tauri::AppHandle {
    fn approvals(&self) -> &Approvals {
        &APPROVALS
    }

    fn approval_changed(&self) {
        let _ = self.emit(APPROVAL_CHANGED_EVENT, ());
    }

    fn open_approval_window(&self, id: &str) -> Result<(), String> {
        // The window of the previous request is destroyed before its slot is freed, but the
        // destroy itself runs on the event loop; never reuse it (its close would cancel this request).
        let started = std::time::Instant::now();
        while self.get_webview_window(APPROVAL_WINDOW).is_some() {
            if started.elapsed() > CLOSING_WAIT {
                return Err("the previous approval window did not close".to_owned());
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let window = WebviewWindowBuilder::new(self, APPROVAL_WINDOW, WebviewUrl::App("index.html#bridge-approval".into()))
            .title("Add app - yerminal")
            .inner_size(480.0, 460.0)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .always_on_top(true)
            .center()
            .focused(true)
            .build()
            .map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        // Closed by hand: the request is cancelled. After an answer this is a no-op.
        let app = self.clone();
        let id = id.to_owned();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) && APPROVALS.resolve(&id, false).is_ok() {
                app.approval_changed();
            }
        });
        Ok(())
    }

    fn close_approval_window(&self) {
        if let Some(window) = self.get_webview_window(APPROVAL_WINDOW) {
            let _ = window.destroy();
        }
    }

    fn save_app(&self, add: &ValidAdd) -> Result<(AppInfo, Vec<AppInfo>), AddError> {
        let mut saved = None;
        let mut duplicate = false;
        let all = apps::mutate(self, |list| match apply_add(list, add, apps::seed()) {
            Ok(app) => {
                saved = Some(app);
                Ok(())
            }
            Err(AddError::Duplicate) => {
                duplicate = true;
                Err("That app is already in the list".to_owned())
            }
            Err(AddError::Other(message)) => Err(message),
        });
        let all = match all {
            Ok(all) => all,
            Err(_) if duplicate => return Err(AddError::Duplicate),
            Err(message) => return Err(AddError::Other(message)),
        };
        let saved = saved.ok_or_else(|| AddError::Other("The app was not saved".to_owned()))?;
        let info = all
            .iter()
            .find(|a| a.id == saved.id)
            .cloned()
            .ok_or_else(|| AddError::Other("The saved app is missing from the list".to_owned()))?;
        Ok((info, all))
    }

    fn apps_changed(&self, apps: &[AppInfo]) {
        let _ = self.emit(APPS_CHANGED_EVENT, apps);
    }
}

/// The request waiting for the user, for the approval window.
#[tauri::command]
pub fn bridge_approval_current(window: tauri::WebviewWindow) -> Result<Option<ApprovalRequest>, String> {
    approval_window_only(window.label())?;
    Ok(APPROVALS.current())
}

/// The user's answer from the approval window.
#[tauri::command]
pub fn bridge_approval_resolve(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    id: String,
    approved: bool,
) -> Result<(), String> {
    approval_window_only(window.label())?;
    APPROVALS.resolve(&id, approved)?;
    app.approval_changed();
    Ok(())
}
