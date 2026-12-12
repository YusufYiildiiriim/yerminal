//! Background check for the idle heuristic: once a second, sessions whose busy
//! output went silent are asked whether a program still runs in them.

use std::{
    collections::HashSet,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager};

use super::{detect_idle, AttentionNotice};
use crate::terminal::resources::{roots_with_descendants, TerminalProcessRoot};
use crate::terminal::SessionManager;

const TICK: Duration = Duration::from_secs(1);

pub fn spawn_attention_monitor(app: AppHandle) {
    let spawned = thread::Builder::new()
        .name("terminal-attention".to_owned())
        .spawn(move || {
            let mut system: Option<System> = None;
            loop {
                thread::sleep(TICK);
                if detect_idle() {
                    check_idle_sessions(&app, &mut system);
                }
            }
        });
    if let Err(error) = spawned {
        eprintln!("Could not start terminal attention monitor: {error}");
    }
}

fn check_idle_sessions(app: &AppHandle, system: &mut Option<System>) {
    let Some(manager) = app.try_state::<Mutex<SessionManager>>() else {
        return;
    };
    let now = Instant::now();
    let candidates = match manager.lock() {
        Ok(manager) => manager.idle_candidates(now),
        Err(_) => return,
    };
    if candidates.is_empty() {
        return;
    }
    let shell_roots: Vec<TerminalProcessRoot> = candidates
        .iter()
        .filter(|candidate| !candidate.attention.program_root)
        .map(|candidate| TerminalProcessRoot {
            session_id: candidate.root.session_id.clone(),
            process_id: candidate.root.process_id,
            process_start_time: candidate.root.process_start_time,
            running: candidate.root.running,
        })
        .collect();
    let busy_shells = if shell_roots.is_empty() {
        HashSet::new()
    } else {
        if system.is_none() {
            *system = System::new().ok();
        }
        match system.as_mut() {
            Some(system) => roots_with_descendants(system, &shell_roots),
            None => HashSet::new(),
        }
    };
    for candidate in candidates {
        let session_id = candidate.root.session_id;
        let has_process = if candidate.attention.program_root {
            candidate.root.running
        } else {
            busy_shells.contains(&session_id)
        };
        if candidate.attention.poll_idle(now, has_process) {
            let notice = AttentionNotice { session_id, source: "idle", title: None, body: None };
            candidate.gate.emit_if_active(|| {
                let _ = app.emit("terminal-attention", notice);
            });
        }
    }
}
