//! Follows the running sub-agents: whether each still runs or waits for input. A status change
//! emits `agent-status`; an exit without a report also queues a notice for the parent, and so
//! does a program that waits for a confirmation.

use std::time::Duration;

use super::host::AgentHost;
use super::notices;
use super::screen::{last_lines, MAX_LINES};
use super::service::{report_line, status_payload, STATUS_EVENT};

const TICK: Duration = Duration::from_secs(1);

/// Starts the watcher thread for the app.
pub fn spawn_watcher(app: tauri::AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        tick(&app);
    });
}

/// One pass over the sub-agents that have not exited.
pub fn tick<H: AgentHost>(host: &H) {
    let registry = host.registry();
    for id in registry.live_ids() {
        let running = host.is_running(&id).unwrap_or(false);
        let waiting = running && host.is_waiting(&id);
        notices::confirm(host, &id, waiting && host.is_confirming(&id));
        let final_text = if running {
            None
        } else {
            host.screen(&id).map(|source| last_lines(source.data.as_bytes(), source.cols, source.rows, MAX_LINES))
        };
        // Queued before the exit is recorded: a waiter it wakes reads it and withdraws the notice.
        let unreported = registry.find(&id).filter(|record| !running && record.report.is_none());
        if let Some(record) = &unreported {
            host.queue_line(&record.parent, &id, &report_line(record));
        }
        let Some(record) = registry.observe(&id, running, waiting, final_text) else {
            if let Some(record) = &unreported {
                host.withdraw_line(&record.parent, &id);
            }
            continue;
        };
        if unreported.is_some() && record.report.is_some() {
            // Its report arrived in between; the notice must not claim there is none.
            host.queue_line(&record.parent, &id, &report_line(&record));
        }
        host.emit(STATUS_EVENT, status_payload(&record));
    }
}
