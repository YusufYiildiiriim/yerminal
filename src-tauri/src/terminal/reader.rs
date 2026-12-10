use std::{
    io::Read,
    sync::{Arc, Mutex},
    thread,
};

use tauri::{AppHandle, Emitter};

use super::attention::SessionAttention;
use super::output::{run_reader_loop_observed, SessionOutput};

/// Decodes a byte stream that arrives in arbitrary chunks as UTF-8. A
/// multi-byte character split across two reads is carried over (at most 3
/// bytes) instead of being replaced with U+FFFD; genuinely invalid bytes are
/// still replaced.
#[derive(Default)]
pub(super) struct Utf8ChunkDecoder {
    pending: Vec<u8>,
}

impl Utf8ChunkDecoder {
    pub(super) fn decode(&mut self, chunk: &[u8]) -> String {
        let mut bytes = std::mem::take(&mut self.pending);
        bytes.extend_from_slice(chunk);
        let mut output = String::with_capacity(bytes.len());
        let mut rest = bytes.as_slice();
        loop {
            match std::str::from_utf8(rest) {
                Ok(valid) => {
                    output.push_str(valid);
                    break;
                }
                Err(error) => {
                    let (valid, after) = rest.split_at(error.valid_up_to());
                    // `valid_up_to` guarantees this prefix is valid UTF-8.
                    output.push_str(std::str::from_utf8(valid).unwrap_or_default());
                    match error.error_len() {
                        Some(invalid_length) => {
                            output.push(char::REPLACEMENT_CHARACTER);
                            rest = &after[invalid_length..];
                        }
                        None => {
                            // Incomplete sequence at the end: wait for more bytes.
                            self.pending = after.to_vec();
                            break;
                        }
                    }
                }
            }
        }
        output
    }

    /// Flushes bytes left over when the stream ends.
    pub(super) fn finish(&mut self) -> String {
        let pending = std::mem::take(&mut self.pending);
        String::from_utf8_lossy(&pending).into_owned()
    }
}

/// Lets a session's output reader emit `terminal-exited` only while the session
/// is still registered. `close` deactivates the gate while holding its lock, so
/// once it returns a superseded reader can no longer emit under a session id
/// that a fresh session now owns.
#[derive(Debug)]
pub(super) struct OutputGate {
    active: Mutex<bool>,
}

impl OutputGate {
    pub(super) fn new() -> Self {
        Self {
            active: Mutex::new(true),
        }
    }

    pub(super) fn emit_if_active(&self, emit: impl FnOnce()) -> bool {
        let active = self
            .active
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *active {
            emit();
        }
        *active
    }

    pub(super) fn deactivate(&self) {
        *self
            .active
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = false;
    }
}

/// Reads PTY output into `output` until EOF, showing each decoded chunk to
/// `observe`, then calls `emit_exit` while the gate is active.
pub(super) fn run_output_reader(
    reader: &mut dyn Read,
    output: &SessionOutput,
    gate: &OutputGate,
    observe: impl FnMut(&str),
    emit_exit: impl FnOnce(),
) {
    run_reader_loop_observed(reader, output, observe, || {
        gate.emit_if_active(emit_exit);
    });
}

pub(super) fn spawn_output_reader(
    app: AppHandle,
    session_id: String,
    mut reader: Box<dyn Read + Send>,
    output: Arc<SessionOutput>,
    gate: Arc<OutputGate>,
    attention: Arc<SessionAttention>,
) -> Result<(), String> {
    output.spawn_flusher()?;
    thread::Builder::new()
        .name(format!("pty-output-{session_id}"))
        .spawn(move || {
            let observe = |text: &str| {
                if let Some(notice) = attention.observe_output(&session_id, text) {
                    gate.emit_if_active(|| {
                        let _ = app.emit("terminal-attention", notice);
                    });
                }
            };
            run_output_reader(reader.as_mut(), &output, &gate, observe, || {
                let _ = app.emit("terminal-exited", session_id.clone());
            });
        })
        .map(|_| ())
        .map_err(|error| format!("Could not start terminal output worker: {error}"))
}

#[cfg(test)]
mod tests;
