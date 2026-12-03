//! Batching and flow control for one session's PTY output. Signatures only;
//! the behavior lands in the implementation commit.

use std::{
    io::Read,
    sync::{Arc, Condvar},
    time::{Duration, Instant},
};

use serde::Serialize;

use super::history::TerminalOutputSnapshot;

/// Output held for at most this long before it is sent to the sink.
pub const FLUSH_INTERVAL: Duration = Duration::from_millis(12);
/// A batch is sent as soon as it reaches this many bytes.
pub const MAX_BATCH_BYTES: usize = 64 * 1024;
/// Unacknowledged bytes above this pause the PTY reader.
pub const HIGH_WATERMARK_BYTES: usize = 1024 * 1024;
/// A paused reader resumes once unacknowledged bytes drop to this level.
pub const LOW_WATERMARK_BYTES: usize = 256 * 1024;

/// One message on the output channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputBatch {
    /// Bytes of `data`; the frontend acknowledges exactly this many.
    pub bytes: usize,
    pub data: String,
}

/// Receives batches for one attached output. A failing sink is dropped.
pub trait OutputSink: Send + Sync {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String>;
}

/// A batch taken for delivery, with the sink it belongs to.
pub(super) struct Outgoing {
    pub(super) token: u32,
    pub(super) sink: Arc<dyn OutputSink>,
    pub(super) batch: TerminalOutputBatch,
}

/// Lock-protected output state. Time is passed in so tests can drive it.
pub(super) struct OutputState;

impl OutputState {
    pub(super) fn new(_session_id: &str) -> Self {
        todo!("OutputState::new")
    }

    /// Records one decoded piece in history and, with a sink attached, in the
    /// pending batch. Returns true when the flusher should wake.
    pub(super) fn push(&mut self, _now: Instant, _data: String) -> bool {
        todo!("OutputState::push")
    }

    /// Installs `sink` as the only output sink and returns the history
    /// snapshot. Pending output is dropped: the snapshot already holds it.
    pub(super) fn attach(&mut self, _token: u32, _sink: Arc<dyn OutputSink>) -> TerminalOutputSnapshot {
        todo!("OutputState::attach")
    }

    pub(super) fn detach(&mut self, _token: u32) {
        todo!("OutputState::detach")
    }

    pub(super) fn ack(&mut self, _token: u32, _bytes: usize) {
        todo!("OutputState::ack")
    }

    pub(super) fn close(&mut self) {
        todo!("OutputState::close")
    }

    /// Takes the pending batch if it is due (size limit, interval, or `force`).
    pub(super) fn take_due(&mut self, _now: Instant, _force: bool) -> Option<Outgoing> {
        todo!("OutputState::take_due")
    }

    pub(super) fn finish_send(&mut self, _token: u32, _delivered: bool) {
        todo!("OutputState::finish_send")
    }

    pub(super) fn is_paused(&self) -> bool {
        todo!("OutputState::is_paused")
    }

    pub(super) fn unacked_bytes(&self) -> usize {
        todo!("OutputState::unacked_bytes")
    }

    pub(super) fn pending_bytes(&self) -> usize {
        todo!("OutputState::pending_bytes")
    }
}

/// Shared output of one session: state behind a lock, and condition variables
/// for the flusher thread, a paused reader, and a waiting `finish`.
pub struct SessionOutput {
    _state: std::sync::Mutex<OutputState>,
    _flusher: Condvar,
    _flow: Condvar,
    _drained: Condvar,
}

impl SessionOutput {
    pub(super) fn new(_session_id: &str) -> Arc<Self> {
        todo!("SessionOutput::new")
    }

    /// Starts the thread that sends due batches. Stops when the output closes
    /// or ends and nothing is pending.
    pub(super) fn spawn_flusher(self: &Arc<Self>) -> Result<(), String> {
        todo!("SessionOutput::spawn_flusher")
    }

    pub(super) fn attach(&self, _token: u32, _sink: Arc<dyn OutputSink>) -> TerminalOutputSnapshot {
        todo!("SessionOutput::attach")
    }

    pub(super) fn detach(&self, _token: u32) {
        todo!("SessionOutput::detach")
    }

    pub(super) fn ack(&self, _token: u32, _bytes: usize) {
        todo!("SessionOutput::ack")
    }

    pub(super) fn close(&self) {
        todo!("SessionOutput::close")
    }

    pub(super) fn push(&self, _data: String) {
        todo!("SessionOutput::push")
    }

    /// Blocks the reader while the sink is over the high watermark.
    pub(super) fn wait_until_flowing(&self) {
        todo!("SessionOutput::wait_until_flowing")
    }

    /// Marks end of output and returns once the tail has been sent (or the output closed).
    pub(super) fn finish(&self) {
        todo!("SessionOutput::finish")
    }

    pub(super) fn is_paused(&self) -> bool {
        todo!("SessionOutput::is_paused")
    }
}

/// Reads until EOF, pushing decoded text into `output`, then flushes the tail
/// and calls `on_end`.
pub(super) fn run_reader_loop(
    _reader: &mut dyn Read,
    _output: &SessionOutput,
    _on_end: impl FnOnce(),
) {
    todo!("run_reader_loop")
}

#[cfg(test)]
mod tests;
