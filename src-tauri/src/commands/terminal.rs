use std::sync::{Arc, Mutex};
use tauri::{ipc::Channel, Manager, State};
use crate::terminal::{
    AgentProfileDetail, AgentProfileInfo, SessionManager, ShellKind, TerminalInfo, TerminalOutputBatch,
    TerminalOutputSnapshot, TerminalResourceMonitor, TerminalResourceReport,
};

#[tauri::command(async)]
pub(crate) fn terminal_resource_usage(
    manager: State<'_, Mutex<SessionManager>>,
    monitor: State<'_, Mutex<TerminalResourceMonitor>>,
    session_ids: Vec<String>,
) -> Result<TerminalResourceReport, String> {
    // One call per tick: the requested sessions for the per-terminal stats and
    // every session for the all-terminals total share one process-table refresh.
    let (roots, all_roots) = {
        let manager = manager
            .lock()
            .map_err(|_| "Terminal manager is unavailable".to_owned())?;
        (manager.process_roots(&session_ids)?, manager.all_process_roots())
    };
    monitor
        .lock()
        .map_err(|_| "Terminal resource monitor is unavailable".to_owned())
        .map(|mut monitor| monitor.collect_report(roots, all_roots))
}

/// Local agent usage summary. `enabled` is the frontend's copy of the "Agent usage"
/// setting (stored in the webview's localStorage); the backend cannot read that
/// store, so it only gates on this flag: when it is false no log file is opened.
#[tauri::command]
pub(crate) async fn agent_usage_snapshot(
    app: tauri::AppHandle,
    cache: State<'_, Arc<Mutex<crate::agent_usage::AgentUsageCache>>>,
    enabled: bool,
) -> Result<crate::agent_usage::AgentUsageSnapshot, String> {
    let cache = cache.inner().clone();
    let home = app
        .path()
        .home_dir()
        .map_err(|_| "Home folder is unavailable".to_owned())?;
    let data_folder = crate::agent_usage::data_folder(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let roots = crate::agent_usage::UsageRoots::from_home(&home).with_data_folder(data_folder);
        crate::agent_usage::snapshot_with(&cache, enabled, &roots, chrono::Local::now())
    })
    .await
    .map_err(|_| "Agent usage task failed".to_owned())?
}

/// Adds yerminal's status line to the user's Claude settings, or takes it out again. `enabled` is true
/// only while the "Agent usage" setting is on and the user has allowed the change.
#[tauri::command(async)]
pub(crate) fn configure_claude_status_line(app: tauri::AppHandle, enabled: bool) -> crate::agent_usage::StatusLineReport {
    crate::agent_usage::configure(&app, enabled)
}

/// Attaches `on_output` as the session's output channel and returns the history
/// the webview must replay before the batches. `channel_id` identifies the sink
/// for detach and ack, so a late call from a replaced pane is ignored.
#[tauri::command(async)]
pub(crate) fn attach_terminal_output(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    on_output: Channel<TerminalOutputBatch>,
) -> Result<TerminalOutputSnapshot, String> {
    let token = on_output.id();
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .attach_output(&session_id, token, Arc::new(on_output))
}

#[tauri::command(async)]
pub(crate) fn detach_terminal_output(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    channel_id: u32,
) -> Result<(), String> {
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .detach_output(&session_id, channel_id);
    Ok(())
}

#[tauri::command(async)]
pub(crate) fn ack_terminal_output(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    channel_id: u32,
    bytes: usize,
) -> Result<(), String> {
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .ack_output(&session_id, channel_id, bytes);
    Ok(())
}

/// Used before a restored terminal starts: a missing folder is reported, not spawned.
#[tauri::command(async)]
pub(crate) fn check_terminal_directory(path: String) -> Result<(), String> {
    crate::terminal::validate_terminal_directory(&path)
}

#[tauri::command(async)]
pub(crate) fn create_terminal(
    app: tauri::AppHandle,
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    shell: ShellKind,
    working_directory: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<TerminalInfo, String> {
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .create(app, session_id, shell, working_directory, cols, rows)
}

#[tauri::command]
pub(crate) fn write_terminal(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    crate::terminal::write_to_session(&manager, &session_id, &data)
}

#[tauri::command]
pub(crate) fn resize_terminal(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .resize(&session_id, cols, rows)
}

#[tauri::command(async)]
pub(crate) fn close_terminal(
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
) -> Result<(), String> {
    crate::terminal::close_session(&manager, &session_id)
}

#[tauri::command(async)]
pub(crate) fn list_agent_profile_details(
    app: tauri::AppHandle,
) -> Result<Vec<AgentProfileDetail>, String> {
    crate::terminal::agent_profile_details(&app)
}

#[tauri::command(async)]
pub(crate) fn list_agent_profiles(app: tauri::AppHandle) -> Result<Vec<AgentProfileInfo>, String> {
    crate::terminal::agent_profile_list(&app)
}

#[tauri::command(async)]
pub(crate) fn create_agent_terminal(
    app: tauri::AppHandle,
    manager: State<'_, Mutex<SessionManager>>,
    session_id: String,
    profile_id: String,
    working_directory: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<TerminalInfo, String> {
    manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .create_agent(app, session_id, &profile_id, working_directory, cols, rows)
}

/// Mirrors the "Agent notifications" and "Detect idle agents" settings to the backend.
#[tauri::command]
pub(crate) fn configure_terminal_attention(enabled: bool, detect_idle: bool) {
    crate::terminal::configure_attention(enabled, detect_idle);
}

/// Shows the desktop toast for a terminal that needs attention. The frontend
/// decides whether to call it (setting on, terminal not in view).
#[tauri::command]
pub(crate) fn show_terminal_attention_toast(
    app: tauri::AppHandle,
    session_id: String,
    title: String,
    body: Option<String>,
) -> Result<(), String> {
    crate::terminal::show_attention_toast(&app, session_id, title, body)
}
