pub mod agent_usage;
pub mod agents;
pub mod app_panel;
pub mod app_panel_apps;
pub mod app_panel_rescue;
pub mod bridge;
pub mod design;
pub mod display_path;
pub mod git;
pub mod git_gate;
pub mod git_remote;
pub mod terminal;
pub mod workspace_fs;
pub mod workspace_watch;

mod settings_guard;
mod commands;
#[cfg(test)]
mod tests;

use std::sync::{Arc, Mutex};
use tauri::Manager;
use commands::*;
use terminal::{SessionManager, TerminalResourceMonitor};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app_panel::install_panic_release();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(Mutex::new(SessionManager::default()))
        .manage(Mutex::new(TerminalResourceMonitor::default()))
        .manage(workspace_watch::WorkspaceWatchState::default())
        .manage(settings_guard::watch::PendingState::default())
        .manage(Arc::new(Mutex::new(agent_usage::AgentUsageCache::default())))
        .manage(Arc::new(agents::registry::AgentRegistry::new()))
        .invoke_handler(tauri::generate_handler![
            check_terminal_directory,
            create_terminal,
            create_agent_terminal,
            list_agent_profiles,
            list_agent_profile_details,
            write_terminal,
            resize_terminal,
            close_terminal,
            terminal_resource_usage,
            configure_terminal_attention,
            show_terminal_attention_toast,
            agent_usage_snapshot,
            configure_claude_status_line,
            app_panel::app_panel_open,
            app_panel_apps::app_panel_apps_list,
            app_panel_apps::app_panel_app_pick,
            app_panel_apps::app_panel_app_register,
            app_panel_apps::app_panel_app_update,
            app_panel_apps::app_panel_app_remove,
            bridge::bridge_status,
            bridge::approval_app::bridge_approval_current,
            bridge::approval_app::bridge_approval_resolve,
            design::commands::design_submit_round,
            design::commands::design_rounds,
            design::commands::design_round_approve,
            design::commands::design_session_current,
            design::commands::design_index_upsert,
            design::commands::design_scan,
            design::commands::design_element_at,
            design::commands::design_element_box,
            design::commands::design_launched_stop,
            design::page_meta::design_page_meta,
            design::skill::design_skill_get,
            design::skill::design_skill_set,
            design::skill::design_skill_clear,
            app_panel::app_panel_place,
            app_panel::app_panel_close,
            app_panel::app_panel_close_all,
            app_panel::app_panel_activate,
            app_panel::app_panel_set_visible,
            app_panel::app_panel_set_mode,
            app_panel::app_panel_snapshot,
            app_panel::app_panel_state,
            app_panel::app_panel_app_icon,
            attach_terminal_output,
            detach_terminal_output,
            ack_terminal_output,
            git_repository_info,
            git_status,
            git_stage_file,
            git_unstage_file,
            git_stage_paths,
            git_unstage_paths,
            git_discard_worktree_file,
            git_discard_worktree_files,
            git_commit_staged,
            git_diff,
            git_history,
            git_outgoing_commits,
            git_pushed_history,
            git_branches,
            git_remote_state,
            git_fetch,
            git_pull,
            git_push,
            git_add_remote_publish,
            git_github_status,
            git_create_github_repo,
            git_checkout_branch,
            git_checkout_commit,
            git_create_branch,
            git_delete_branch,
            git_rename_branch,
            git_merge_branch,
            git_merge_abort,
            git_merge_message,
            git_resolve_conflict,
            git_commit_files,
            git_commit_file_diff,
            git_commit_file_content,
            git_diff_versions,
            git_commit_file_versions,
            list_workspace_directory,
            search_workspace_files,
            read_workspace_text_file,
            read_workspace_image_file,
            write_workspace_text_file,
            create_workspace_directory,
            watch_workspace_roots,
            settings_guard::watch::settings_guard_pending,
            settings_guard::watch::settings_guard_resolve
        ])
        .setup(|_app| {
            // Windows a dead yerminal left hidden or clipped are given back (own thread: a hung browser must not delay start).
            let handle = _app.handle().clone();
            std::thread::spawn(move || app_panel::rescue_orphans(&handle));
            // Toast clicks are only reported for toasts shown after a handler exists.
            terminal::register_attention_actions(_app.handle());
            terminal::spawn_attention_monitor(_app.handle().clone());
            // Follows the sub-agent terminals (status events, exit notices for their parents).
            agents::watcher::spawn_watcher(_app.handle().clone());
            // Local IPC bridge for the MCP helpers; runs without it when the endpoint is taken.
            bridge::start(_app.handle().clone());
            // Settings guard: questions for files changed outside the app, then watch the settings folders.
            settings_guard::watch::startup_check(_app.handle());
            settings_guard::watch::start(_app.handle().clone());
            // Linux: X11 docks read the window icon at runtime (dev runs have no .desktop file).
            #[cfg(target_os = "linux")]
            if let (Some(icon), Some(window)) = (_app.default_window_icon().cloned(), _app.get_webview_window("main")) {
                let _ = window.set_icon(icon);
            }
            #[cfg(debug_assertions)]
            app_panel::debug_autoopen(_app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && should_close_sessions(event) {
                // The main window is being destroyed: give hosted app windows back to the desktop (they stay open).
                app_panel::release_all();
                design::launch::stop_all();
                close_all_sessions(window.app_handle());
                // A waiting approval must not keep the app alive without its main window (closing it cancels).
                if let Some(approval) = window.app_handle().get_webview_window(bridge::approval::APPROVAL_WINDOW) {
                    let _ = approval.destroy();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build yerminal")
        .run(|app, event| {
            // Safety net for exits that do not destroy the window first.
            if let tauri::RunEvent::Exit = event {
                app_panel::release_all();
                design::launch::stop_all();
                close_all_sessions(app);
            }
        });
}

/// Whether a window event means the terminals should be shut down. Only
/// `Destroyed` qualifies: `CloseRequested` fires before the frontend's
/// unsaved-changes guard, which may still cancel the close.
fn should_close_sessions(event: &tauri::WindowEvent) -> bool {
    matches!(event, tauri::WindowEvent::Destroyed)
}

fn close_all_sessions(app: &tauri::AppHandle) {
    if let Some(manager) = app.try_state::<Mutex<SessionManager>>() {
        // Children are reaped after the lock is released, bounded in total.
        if let Ok(pending) = manager.lock().map(|mut manager| manager.close_all()) {
            terminal::reap_all_on_exit(pending);
        }
    }
}
