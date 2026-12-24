//! "Needs attention" detection for terminal sessions. Works only from PTY
//! output and input; no AI tool configuration is read or changed.

mod draft;
mod inbox;
mod input_box;
mod menu;
mod monitor;
mod signal;
mod toast;
mod tracker;

use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, PoisonError,
    },
    time::{Duration, Instant},
};

use serde::Serialize;

pub use monitor::spawn_attention_monitor;
pub use toast::{register_attention_actions, show_attention_toast};

use super::agent_chain::AgentProcesses;
use draft::Draft;
use inbox::{Inbox, KeyedLines};
pub(crate) use inbox::{CONFIRM_KEY, NEWS_KEY};
use input_box::InputBox;
pub(super) use input_box::input_box;
use menu::MenuWatch;
pub(super) use menu::shows_menu;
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

/// Silence after which the first screen of a program counts as complete.
const START_QUIET: Duration = Duration::from_secs(3);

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
    menu: MenuWatch,
    draft: Draft,
}

impl AttentionState {
    /// Whether a line can be typed without picking a menu choice or submitting the user's draft.
    fn takes_lines(&self) -> bool {
        !self.tracker.starting() && !self.menu.shown() && self.draft.is_empty()
    }

    fn resume_waiting(&mut self) {
        if self.draft.is_empty() {
            self.tracker.on_text_gone();
        }
    }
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
                menu: MenuWatch::default(),
                draft: Draft::default(),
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

    /// The user wrote to the session. Keys pressed in a menu pick a choice and are no draft.
    pub(super) fn observe_input(&self, data: &str) {
        if is_user_input(data) {
            let mut state = self.state();
            let now = Instant::now();
            if state.menu.shown() || state.draft.observe(now, data) {
                state.tracker.on_input(now);
            } else {
                state.tracker.on_edit(now);
                state.resume_waiting();
            }
        }
    }

    /// The app types a line into the session.
    pub(super) fn observe_line(&self) {
        self.state().tracker.on_line(Instant::now());
    }

    pub(super) fn idle_due(&self, now: Instant) -> bool {
        self.state().tracker.idle_due(now)
    }

    pub(super) fn poll_idle(&self, now: Instant, has_process: bool) -> bool {
        self.state().tracker.poll(now, || has_process)
    }

    /// Whether the program in the session waits for input or shows a menu.
    pub(super) fn waiting(&self) -> bool {
        let state = self.state();
        state.tracker.waiting() || state.menu.shown()
    }

    /// Whether the program shows a menu, where Enter would pick a choice (see [`menu`]).
    pub(super) fn confirming(&self) -> bool {
        self.state().menu.shown()
    }

    /// Whether the screen should be checked for a menu now.
    pub(super) fn menu_due(&self, now: Instant) -> bool {
        let state = self.state();
        state.menu.due(now, state.tracker.last_output(), self.program_root && state.tracker.starting())
    }

    pub(super) fn note_menu(&self, now: Instant, shown: bool) {
        self.state().menu.note(now, shown);
    }

    /// Whether only text the user may not have submitted keeps a queued line back, and the screen
    /// should be asked about it now.
    pub(super) fn draft_due(&self, now: Instant) -> bool {
        let state = self.state();
        !state.inbox.is_empty() && !state.menu.shown() && state.draft.due(now)
    }

    /// Notes the input box a screen taken at `now` shows.
    pub(super) fn note_box(&self, now: Instant, shown: InputBox) {
        let mut state = self.state();
        state.draft.note_box(now, shown);
        state.resume_waiting();
    }

    /// A program that started and showed little, or into which the user typed without submitting,
    /// waits for input once it is silent.
    pub(super) fn settle(&self, now: Instant) {
        let mut state = self.state();
        if self.program_root && !state.menu.shown() {
            state.tracker.settle_start(now);
        }
        state.tracker.settle_edit(now);
    }

    /// Whether a line can be typed: a program that still starts may be about to show a menu.
    pub(super) fn start_settled(&self, now: Instant) -> bool {
        let state = self.state();
        !self.program_root || !state.tracker.starting() || state.menu.shown() || state.tracker.quiet_for(now, START_QUIET)
    }

    /// The program called the app, so its first screen is behind it.
    pub(super) fn mark_started(&self) {
        self.state().tracker.mark_started();
    }

    /// Queues a line to type once the program can take it (see [`inbox`]).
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
        state.takes_lines() && if state.tracker.waiting() { !state.inbox.is_empty() } else { state.inbox.has_news() }
    }

    /// The queued lines the program can take now: all of them when it waits for input (it then
    /// counts as busy), else only news. None while it shows a menu or the user is typing.
    pub(super) fn take_deliverable(&self) -> Option<KeyedLines> {
        let mut state = self.state();
        if !state.takes_lines() {
            return None;
        }
        if !state.tracker.waiting() {
            return state.inbox.take_news();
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
