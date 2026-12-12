//! Desktop toast for a terminal that needs attention. Clicking it (while it is
//! still on screen) brings the main window forward and tells the frontend which
//! terminal to focus through `terminal-attention-activate`.

use std::sync::atomic::{AtomicI32, Ordering};

use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

const SESSION_KEY: &str = "sessionId";
const MAX_TITLE_CHARS: usize = 120;
const MAX_BODY_CHARS: usize = 240;

static NEXT_ID: AtomicI32 = AtomicI32::new(1);

pub fn show_attention_toast(
    app: &AppHandle,
    session_id: String,
    title: String,
    body: Option<String>,
) -> Result<(), String> {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed) & i32::MAX;
    let mut builder = app
        .notification()
        .builder()
        .id(id)
        .title(title.chars().take(MAX_TITLE_CHARS).collect::<String>())
        .extra(SESSION_KEY, session_id);
    if let Some(body) = body.filter(|body| !body.trim().is_empty()) {
        builder = builder.body(body.chars().take(MAX_BODY_CHARS).collect::<String>());
    }
    builder
        .show()
        .map_err(|error| format!("Could not show notification: {error}"))
}

/// Must run before the first toast is shown: toasts shown with no handler report no clicks.
pub fn register_attention_actions(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.notification().on_action(move |action| {
        if action.action_id() != "tap" {
            return;
        }
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        let session_id = action
            .notification()
            .and_then(|notification| notification.extra().get(SESSION_KEY))
            .and_then(|value| value.as_str())
            .map(str::to_owned);
        if let Some(session_id) = session_id {
            let _ = handle.emit("terminal-attention-activate", session_id);
        }
    });
}
