//! Batching and flow control for one session's PTY output.
//!
//! Decoded text goes into the session history (for replay on attach) and, while
//! a sink is attached, into a pending batch. A flusher thread is the only sender:
//! it sends a batch when it reaches `MAX_BATCH_BYTES`, when `FLUSH_INTERVAL` has
//! passed since its first byte, or at end of output. Unacknowledged bytes for the
//! attached sink above `HIGH_WATERMARK_BYTES` pause the PTY reader until they fall
//! to `LOW_WATERMARK_BYTES`. With no sink, output goes to history only.

use std::{
    io::{ErrorKind, Read},
    sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::ipc::Channel;

use super::history::{TerminalOutputHistory, TerminalOutputSnapshot};
use super::reader::Utf8ChunkDecoder;

/// Output held for at most this long before it is sent to the sink.
pub const FLUSH_INTERVAL: Duration = Duration::from_millis(12);
/// A batch is sent as soon as it reaches this many bytes.
pub const MAX_BATCH_BYTES: usize = 64 * 1024;
/// Unacknowledged bytes above this pause the PTY reader.
pub const HIGH_WATERMARK_BYTES: usize = 1024 * 1024;
/// A paused reader resumes once unacknowledged bytes drop to this level.
pub const LOW_WATERMARK_BYTES: usize = 256 * 1024;

const READ_BUFFER_BYTES: usize = 8 * 1024;

/// One message on the output channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputBatch {
    /// Bytes of `data`; the frontend acknowledges exactly this many.
    pub bytes: usize,
    pub data: String,
    /// True for the final message of a session: end of output, sent after the tail.
    pub exited: bool,
}

/// Receives batches for one attached output. A sink that fails is dropped.
pub trait OutputSink: Send + Sync {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String>;
}

impl OutputSink for Channel<TerminalOutputBatch> {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String> {
        self.send(batch).map_err(|error| error.to_string())
    }
}

/// A batch taken for delivery, with the sink it belongs to.
pub(super) struct Outgoing {
    pub(super) token: u32,
    pub(super) sink: Arc<dyn OutputSink>,
    pub(super) batch: TerminalOutputBatch,
}

struct Attached {
    token: u32,
    sink: Arc<dyn OutputSink>,
}

/// Lock-protected output state. Time is passed in so tests can drive it.
pub(super) struct OutputState {
    session_id: String,
    history: TerminalOutputHistory,
    sink: Option<Attached>,
    pending: String,
    /// When the first byte of `pending` arrived; `None` exactly when `pending` is empty.
    pending_since: Option<Instant>,
    /// Bytes handed to the sink (pending or in flight) that it has not acknowledged.
    unacked: usize,
    paused: bool,
    sending: bool,
    eof: bool,
    /// The exit message is owed to the sink: end of output has been reached and
    /// the tail is out, but the message is not yet delivered or dropped.
    exit_pending: bool,
    closed: bool,
    flusher_started: bool,
}

impl OutputState {
    pub(super) fn new(session_id: &str) -> Self {
        Self {
            session_id: session_id.to_owned(),
            history: TerminalOutputHistory::default(),
            sink: None,
            pending: String::new(),
            pending_since: None,
            unacked: 0,
            paused: false,
            sending: false,
            eof: false,
            exit_pending: false,
            closed: false,
            flusher_started: false,
        }
    }

    /// Records one decoded piece in history and, with a sink attached, in the
    /// pending batch. Returns true when the flusher should wake.
    pub(super) fn push(&mut self, now: Instant, data: String) -> bool {
        if data.is_empty() || self.closed {
            return false;
        }
        let mut wake = false;
        if self.sink.is_some() {
            if self.pending.is_empty() {
                self.pending_since = Some(now);
                wake = true;
            }
            self.pending.push_str(&data);
            self.unacked = self.unacked.saturating_add(data.len());
            if self.unacked > HIGH_WATERMARK_BYTES {
                self.paused = true;
            }
            if self.pending.len() >= MAX_BATCH_BYTES {
                wake = true;
            }
        }
        self.history.append(self.session_id.clone(), data);
        wake
    }

    /// Installs `sink` as the only output sink and returns the history
    /// snapshot. Pending output is dropped: the snapshot already holds it.
    pub(super) fn attach(&mut self, token: u32, sink: Arc<dyn OutputSink>) -> TerminalOutputSnapshot {
        let mut snapshot = self.history.snapshot();
        snapshot.exited = self.eof;
        self.sink = Some(Attached { token, sink });
        self.clear_flow();
        snapshot
    }

    pub(super) fn detach(&mut self, token: u32) {
        if self.sink_token() == Some(token) {
            self.sink = None;
            self.clear_flow();
        }
    }

    /// Acknowledgements from a sink that is no longer attached are ignored.
    pub(super) fn ack(&mut self, token: u32, bytes: usize) {
        if self.sink_token() != Some(token) {
            return;
        }
        self.unacked = self.unacked.saturating_sub(bytes);
        if self.unacked <= LOW_WATERMARK_BYTES {
            self.paused = false;
        }
    }

    pub(super) fn close(&mut self) {
        self.closed = true;
        self.sink = None;
        self.clear_flow();
    }

    /// Takes the pending batch if it is due (size limit, interval, or `force`).
    /// At most `MAX_BATCH_BYTES` are taken, cut on a character boundary.
    pub(super) fn take_due(&mut self, now: Instant, force: bool) -> Option<Outgoing> {
        if self.pending.is_empty() {
            return None;
        }
        let interval_passed = self
            .pending_since
            .is_some_and(|since| now.duration_since(since) >= FLUSH_INTERVAL);
        if !(force || interval_passed || self.pending.len() >= MAX_BATCH_BYTES) {
            return None;
        }
        let attached = self.sink.as_ref()?;
        let mut cut = self.pending.len().min(MAX_BATCH_BYTES);
        while !self.pending.is_char_boundary(cut) {
            cut -= 1;
        }
        let rest = self.pending.split_off(cut);
        let data = std::mem::replace(&mut self.pending, rest);
        self.pending_since = (!self.pending.is_empty()).then_some(now);
        self.sending = true;
        Some(Outgoing {
            token: attached.token,
            sink: Arc::clone(&attached.sink),
            batch: TerminalOutputBatch {
                bytes: data.len(),
                exited: false,
                data,
            },
        })
    }

    /// Takes the exit message once the tail is out. With no sink attached nothing
    /// is owed, so the obligation is dropped.
    pub(super) fn take_exit(&mut self) -> Option<Outgoing> {
        if !self.exit_pending || !self.eof || !self.pending.is_empty() || self.sending {
            return None;
        }
        self.exit_pending = false;
        let attached = self.sink.as_ref()?;
        self.sending = true;
        Some(Outgoing {
            token: attached.token,
            sink: Arc::clone(&attached.sink),
            batch: TerminalOutputBatch {
                bytes: 0,
                data: String::new(),
                exited: true,
            },
        })
    }

    /// Marks end of output: the tail is flushed, then the exit message is sent.
    pub(super) fn end_of_output(&mut self) {
        self.eof = true;
        self.exit_pending = true;
    }

    /// Records the outcome of a delivery. A failed delivery drops the sink it went to,
    /// unless that sink has already been replaced.
    pub(super) fn finish_send(&mut self, token: u32, delivered: bool) {
        self.sending = false;
        if !delivered && self.sink_token() == Some(token) {
            self.sink = None;
            self.clear_flow();
        }
    }

    #[cfg(test)]
    pub(super) fn is_paused(&self) -> bool {
        self.paused
    }

    #[cfg(test)]
    pub(super) fn pending_bytes(&self) -> usize {
        self.pending.len()
    }

    fn sink_token(&self) -> Option<u32> {
        self.sink.as_ref().map(|attached| attached.token)
    }

    fn clear_flow(&mut self) {
        self.pending.clear();
        self.pending_since = None;
        self.unacked = 0;
        self.paused = false;
    }

    fn flush_deadline(&self) -> Option<Instant> {
        self.pending_since.map(|since| since + FLUSH_INTERVAL)
    }

    /// The flusher stops once nothing more can be sent.
    fn is_finished(&self) -> bool {
        self.closed || (self.eof && self.pending.is_empty() && !self.exit_pending)
    }

    /// `finish` may return: the tail has been sent, or the output closed.
    fn is_drained(&self) -> bool {
        self.closed || (self.pending.is_empty() && !self.sending && !self.exit_pending)
    }

    fn pauses_reader(&self) -> bool {
        self.paused && !self.closed
    }
}

/// Shared output of one session: state behind one lock, and condition variables
/// for the flusher thread, a paused reader, and a waiting `finish`.
pub struct SessionOutput {
    state: Mutex<OutputState>,
    flusher: Condvar,
    flow: Condvar,
    drained: Condvar,
}

impl SessionOutput {
    pub(super) fn new(session_id: &str) -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::new(OutputState::new(session_id)),
            flusher: Condvar::new(),
            flow: Condvar::new(),
            drained: Condvar::new(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, OutputState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts the thread that sends due batches. Idempotent: a session has exactly
    /// one flusher, since two would send batches concurrently. It stops when the
    /// output closes, or ends and nothing is pending.
    pub(super) fn spawn_flusher(self: &Arc<Self>) -> Result<(), String> {
        {
            let mut state = self.lock();
            if state.flusher_started {
                return Ok(());
            }
            state.flusher_started = true;
        }
        let output = Arc::clone(self);
        let spawned = thread::Builder::new()
            .name("pty-output-flush".to_owned())
            .spawn(move || output.run_flusher());
        spawned.map(|_| ()).map_err(|error| {
            self.lock().flusher_started = false;
            format!("Could not start terminal output flusher: {error}")
        })
    }

    fn run_flusher(&self) {
        loop {
            let outgoing = {
                let mut state = self.lock();
                loop {
                    if state.is_finished() {
                        return;
                    }
                    let now = Instant::now();
                    let force = state.eof;
                    if let Some(outgoing) = state.take_due(now, force).or_else(|| state.take_exit()) {
                        break outgoing;
                    }
                    // Taking the exit with no sink attached may have finished the output.
                    if state.is_finished() {
                        self.drained.notify_all();
                        return;
                    }
                    state = match state.flush_deadline() {
                        Some(deadline) => {
                            self.flusher
                                .wait_timeout(state, deadline.saturating_duration_since(now))
                                .unwrap_or_else(PoisonError::into_inner)
                                .0
                        }
                        None => self
                            .flusher
                            .wait(state)
                            .unwrap_or_else(PoisonError::into_inner),
                    };
                }
            };
            // Sent without the lock: a sink may block, and the lock is shared with
            // acks, attach and close.
            let delivered = outgoing.sink.deliver(outgoing.batch).is_ok();
            self.lock().finish_send(outgoing.token, delivered);
            self.notify_all();
        }
    }

    fn notify_all(&self) {
        self.flusher.notify_all();
        self.flow.notify_all();
        self.drained.notify_all();
    }

    pub(super) fn attach(&self, token: u32, sink: Arc<dyn OutputSink>) -> TerminalOutputSnapshot {
        let snapshot = self.lock().attach(token, sink);
        self.notify_all();
        snapshot
    }

    pub(super) fn detach(&self, token: u32) {
        self.lock().detach(token);
        self.notify_all();
    }

    pub(super) fn ack(&self, token: u32, bytes: usize) {
        self.lock().ack(token, bytes);
        self.flow.notify_all();
    }

    pub(super) fn close(&self) {
        self.lock().close();
        self.notify_all();
    }

    /// The kept output history as one string, for reading a session without attaching to it.
    pub(super) fn history_text(&self) -> String {
        self.lock().history.snapshot().events.into_iter().map(|event| event.data).collect()
    }

    pub(super) fn push(&self, data: String) {
        let wake = self.lock().push(Instant::now(), data);
        if wake {
            self.flusher.notify_one();
        }
    }

    /// Blocks the reader while the sink is over the high watermark.
    pub(super) fn wait_until_flowing(&self) {
        let mut state = self.lock();
        while state.pauses_reader() {
            state = self.flow.wait(state).unwrap_or_else(PoisonError::into_inner);
        }
    }

    /// Marks the end of output and returns once the tail has been sent, or the output closed.
    pub(super) fn finish(&self) {
        let mut state = self.lock();
        state.end_of_output();
        self.flusher.notify_all();
        while !state.is_drained() {
            state = self
                .drained
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    #[cfg(test)]
    pub(super) fn is_paused(&self) -> bool {
        self.lock().is_paused()
    }
}

/// Reads until EOF, pushing decoded text into `output`, then flushes the tail
/// and calls `on_end`.
#[cfg(test)]
pub(super) fn run_reader_loop(reader: &mut dyn Read, output: &SessionOutput, on_end: impl FnOnce()) {
    run_reader_loop_observed(reader, output, |_| {}, on_end);
}

/// `run_reader_loop` that also shows each decoded chunk to `observe` (read only).
pub(super) fn run_reader_loop_observed(
    reader: &mut dyn Read,
    output: &SessionOutput,
    mut observe: impl FnMut(&str),
    on_end: impl FnOnce(),
) {
    let mut buffer = [0_u8; READ_BUFFER_BYTES];
    let mut decoder = Utf8ChunkDecoder::default();
    loop {
        output.wait_until_flowing();
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(length) => {
                let text = decoder.decode(&buffer[..length]);
                observe(&text);
                output.push(text);
            }
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    output.push(decoder.finish());
    output.finish();
    on_end();
}

#[cfg(test)]
mod tests;
