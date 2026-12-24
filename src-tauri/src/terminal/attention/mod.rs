//! "Needs attention" detection for terminal sessions. Works only from PTY
//! output and input; no AI tool configuration is read or changed.

mod inbox;
mod monitor;
mod signal;
mod toast;
mod tracker;

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, PoisonError,
    },
    time::Instant,
};

use serde::Serialize;

pub use monitor::spawn_attention_monitor;
pub use toast::{register_attention_actions, show_attention_toast};

use super::agent_chain::AgentProcesses;
use inbox::{Inbox, KeyedLines};
pub(crate) use inbox::NEWS_KEY;
use signal::AttentionSignalParser;
use tracker::{is_user_input, AttentionTracker};

static ENABLED: AtomicBool = AtomicBool::new(true);
static DETECT_IDLE: AtomicBool = AtomicBool::new(true);

/// Applies the user's settings; both default to on.
pub fn configure_attention(enabled: bool, detect_idle: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
    DETECT_IDLE.store(detect_idle, Ordering::Relaxed);
}

fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

fn detect_idle() -> bool {
    enabled() && DETECT_IDLE.load(Ordering::Relaxed)
}

/// Payload of the `terminal-attention` event.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttentionNotice {
    pub session_id: String,
    /// `signal` (the program asked) or `idle` (the heuristic).
    pub source: &'static str,
    pub title: Option<String>,
    pub body: Option<String>,
}

struct AttentionState {
    parser: AttentionSignalParser,
    tracker: AttentionTracker,
    inbox: Inbox,
}

/// Per-session detector shared by the output reader, the input path and the monitor.
pub(super) struct SessionAttention {
    /// The session runs a program directly (an agent profile), not a shell,
    /// so a running root already means a program is running.
    pub(super) program_root: bool,
    /// The agent program known to run in the session.
    pub(super) agent: AgentProcesses,
    state: Mutex<AttentionState>,
}

impl SessionAttention {
    pub(super) fn new(program_root: bool) -> Self {
        Self {
            program_root,
            agent: AgentProcesses::default(),
            state: Mutex::new(AttentionState {
                parser: AttentionSignalParser::default(),
                tracker: AttentionTracker::default(),
                inbox: Inbox::default(),
            }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, AttentionState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Feeds decoded output; returns a notice when an explicit signal should notify.
    pub(super) fn observe_output(&self, session_id: &str, text: &str) -> Option<AttentionNotice> {
        if text.is_empty() {
            return None;
        }
        let now = Instant::now();
        let mut state = self.state();
        let signals = state.parser.feed(text);
        state.tracker.on_output(now, text.len());
        let mut notice = None;
        for signal in signals {
            let notify = state.tracker.on_signal(now, signal.kind);
            if notify && notice.is_none() && enabled() {
                notice = Some(AttentionNotice {
                    session_id: session_id.to_owned(),
                    source: "signal",
                    title: signal.title,
                    body: signal.body,
                });
            }
        }
        notice
    }

    pub(super) fn observe_input(&self, data: &str) {
        if is_user_input(data) {
            self.state().tracker.on_input(Instant::now());
        }
    }

    pub(super) fn idle_due(&self, now: Instant) -> bool {
        self.state().tracker.idle_due(now)
    }

    pub(super) fn poll_idle(&self, now: Instant, has_process: bool) -> bool {
        self.state().tracker.poll(now, || has_process)
    }

    /// Whether the program in the session waits for input.
    pub(super) fn waiting(&self) -> bool {
        self.state().tracker.waiting()
    }

    /// Queues a line to type once the program waits for input (see [`inbox`]).
    pub(super) fn queue_line(&self, key: &str, line: &str) {
        self.state().inbox.queue(key, line);
    }

    pub(super) fn withdraw_line(&self, key: &str) {
        self.state().inbox.withdraw(key);
    }

    pub(super) fn line_typed(&self, key: &str) -> bool {
        self.state().inbox.typed(key)
    }

    /// Whether [`Self::take_deliverable`] would return lines.
    pub(super) fn has_deliverable(&self) -> bool {
        let state = self.state();
        state.tracker.waiting() && !state.inbox.is_empty()
    }

    /// The queued lines when the program waits for input; it then counts as busy.
    pub(super) fn take_deliverable(&self) -> Option<KeyedLines> {
        let mut state = self.state();
        if !state.tracker.waiting() {
            return None;
        }
        let lines = state.inbox.take()?;
        state.tracker.clear_waiting();
        Some(lines)
    }

    /// Queues taken lines again: they could not be submitted.
    pub(super) fn restore_lines(&self, lines: KeyedLines) {
        self.state().inbox.restore(lines);
    }
}

#[cfg(test)]
mod tests;
