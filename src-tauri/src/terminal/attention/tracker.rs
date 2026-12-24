//! Decides when a terminal session "needs attention". Explicit signals notify
//! directly; without them a fallback heuristic notifies when a clear output
//! burst (busy) is followed by a long silence while a program is still running.
//! At most one notification per busy-to-waiting transition. Time is passed in so
//! tests can drive it.

use std::time::{Duration, Instant};

use super::signal::SignalKind;

/// Silence after a busy stretch before the heuristic notifies.
pub(crate) const IDLE_AFTER: Duration = Duration::from_secs(12);
/// A burst needs at least this much output...
const BUSY_MIN_BYTES: usize = 2 * 1024;
/// ...spread over at least this long, to count as busy.
const BUSY_MIN_SPAN: Duration = Duration::from_secs(2);
/// A pause this long between outputs starts a new burst.
const BURST_GAP: Duration = Duration::from_secs(3);
/// A bell this soon after a key press is the shell's feedback (tab completion, etc.).
const INPUT_BELL_GRACE: Duration = Duration::from_secs(1);

#[derive(Debug)]
pub(crate) struct AttentionTracker {
    /// Set once the session sends an explicit signal; turns the heuristic off for good.
    explicit_seen: bool,
    /// Whether the next transition may notify; cleared by a notification.
    armed: bool,
    busy: bool,
    /// The program is waiting for input: set by a busy-to-waiting transition (notified or not),
    /// cleared by user input, by a new busy stretch, or once a line was typed for it.
    waiting: bool,
    /// The program was waiting when the user began to type, and nothing was submitted to it since.
    paused: bool,
    /// The user typed without submitting while the program was not known to wait. That restarts the
    /// burst, so the end of the work is told by silence alone (see `settle_edit`).
    edited: bool,
    /// The program was neither busy nor waiting yet.
    starting: bool,
    burst_start: Option<Instant>,
    burst_bytes: usize,
    last_output: Option<Instant>,
    last_input: Option<Instant>,
}

impl Default for AttentionTracker {
    fn default() -> Self {
        Self {
            explicit_seen: false,
            armed: true,
            busy: false,
            waiting: false,
            paused: false,
            edited: false,
            starting: true,
            burst_start: None,
            burst_bytes: 0,
            last_output: None,
            last_input: None,
        }
    }
}

impl AttentionTracker {
    /// The user typed into the session: whatever comes next is a new transition.
    pub(crate) fn on_input(&mut self, now: Instant) {
        self.last_input = Some(now);
        self.waiting = false;
        self.paused = false;
        self.edited = false;
        self.armed = true;
        self.busy = false;
        self.burst_start = None;
        self.burst_bytes = 0;
    }

    /// The user pressed keys that submitted nothing: a program that waited has nothing to do yet.
    pub(crate) fn on_edit(&mut self, now: Instant) {
        let waited = self.waiting || self.paused;
        self.on_input(now);
        self.paused = waited;
        self.edited = !waited;
    }

    /// The text the user typed is gone without being submitted: the program waits as before.
    pub(crate) fn on_text_gone(&mut self) {
        self.waiting |= std::mem::take(&mut self.paused);
    }

    /// The app typed a line for the program. A busy one takes it up when it can and stays busy, so
    /// the end of its work is still noticed.
    pub(crate) fn on_line(&mut self, now: Instant) {
        if !self.busy {
            self.on_input(now);
        }
    }

    pub(crate) fn on_output(&mut self, now: Instant, bytes: usize) {
        if bytes == 0 {
            return;
        }
        let continues = self
            .last_output
            .is_some_and(|last| now.saturating_duration_since(last) < BURST_GAP);
        if !continues || self.burst_start.is_none() {
            self.burst_start = Some(now);
            self.burst_bytes = 0;
        }
        self.last_output = Some(now);
        self.burst_bytes = self.burst_bytes.saturating_add(bytes);
        let span = self
            .burst_start
            .map_or(Duration::ZERO, |start| now.saturating_duration_since(start));
        if !self.busy && self.burst_bytes >= BUSY_MIN_BYTES && span >= BUSY_MIN_SPAN {
            self.busy = true;
            self.starting = false;
            self.waiting = false;
            self.paused = false;
            self.edited = false;
            self.armed = true;
        }
    }

    /// An explicit signal arrived. Returns whether to notify.
    pub(crate) fn on_signal(&mut self, now: Instant, kind: SignalKind) -> bool {
        let echo_bell = kind == SignalKind::Bell
            && self
                .last_input
                .is_some_and(|input| now.saturating_duration_since(input) < INPUT_BELL_GRACE);
        if echo_bell {
            return false;
        }
        self.explicit_seen = true;
        self.take_transition()
    }

    /// Whether the heuristic would notify now if a program is still running.
    pub(crate) fn idle_due(&self, now: Instant) -> bool {
        !self.explicit_seen
            && self.armed
            && self.busy
            && self
                .last_output
                .is_some_and(|last| now.saturating_duration_since(last) >= IDLE_AFTER)
    }

    /// Runs the heuristic. `has_process` is only asked when the silence is due;
    /// a session with nothing running forgets the burst instead of notifying.
    pub(crate) fn poll(&mut self, now: Instant, has_process: impl FnOnce() -> bool) -> bool {
        if !self.idle_due(now) {
            return false;
        }
        if !has_process() {
            self.busy = false;
            return false;
        }
        self.take_transition()
    }

    pub(crate) fn starting(&self) -> bool {
        self.starting
    }

    pub(crate) fn mark_started(&mut self) {
        self.starting = false;
    }

    pub(crate) fn last_output(&self) -> Option<Instant> {
        self.last_output
    }

    /// Whether there was output, and then neither output nor input for `silence`.
    pub(crate) fn quiet_for(&self, now: Instant, silence: Duration) -> bool {
        self.last_output.is_some_and(|output| {
            let last = self.last_input.map_or(output, |input| input.max(output));
            now.saturating_duration_since(last) >= silence
        })
    }

    /// A program that never got busy and has been silent for [`IDLE_AFTER`] waits for input, too.
    /// This does not notify.
    pub(crate) fn settle_start(&mut self, now: Instant) {
        if self.starting && !self.busy && self.quiet_for(now, IDLE_AFTER) {
            self.waiting = true;
            self.starting = false;
        }
    }

    /// A program that fell silent after the user typed into it without submitting waits for input.
    /// This does not notify: the user was just there.
    pub(crate) fn settle_edit(&mut self, now: Instant) {
        if self.edited && self.quiet_for(now, IDLE_AFTER) {
            self.waiting = true;
            self.edited = false;
        }
    }

    /// Whether the program waits for input (see the `waiting` field).
    pub(crate) fn waiting(&self) -> bool {
        self.waiting
    }

    /// A line was typed for the waiting program; it is busy again until the next transition.
    pub(crate) fn clear_waiting(&mut self) {
        self.waiting = false;
    }

    fn take_transition(&mut self) -> bool {
        self.waiting = true;
        self.paused = false;
        self.edited = false;
        self.starting = false;
        let notify = self.armed;
        self.armed = false;
        self.busy = false;
        notify
    }
}

/// Whether `data` written to the PTY is the user acting, rather than xterm
/// answering a query (focus, cursor position, device attributes, colors) or
/// reporting the mouse.
pub(crate) fn is_user_input(data: &str) -> bool {
    if data.is_empty() {
        return false;
    }
    if data.starts_with("\x1b]") || data.starts_with("\x1bP") {
        return false;
    }
    let Some(csi) = data.strip_prefix("\x1b[") else {
        return true;
    };
    if csi == "I" || csi == "O" || csi.starts_with('<') || csi.starts_with('M') {
        return false;
    }
    // Cursor position (`12;40R`) and device attributes (`?1;2c`) answers.
    let parameters = csi.strip_suffix('R').or_else(|| csi.strip_suffix('c'));
    let report = parameters.is_some_and(|parameters| {
        !parameters.is_empty()
            && parameters
                .chars()
                .all(|character| character.is_ascii_digit() || matches!(character, ';' | '?' | '>'))
    });
    !report
}

#[cfg(test)]
mod tests;
