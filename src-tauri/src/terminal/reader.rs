use std::{
    io::Read,
    sync::{Arc, Mutex},
    thread,
};

use tauri::{AppHandle, Emitter};

use super::history::{TerminalOutput, TerminalOutputHistory};

/// Decodes a byte stream that arrives in arbitrary chunks as UTF-8. A
/// multi-byte character split across two reads is carried over (at most 3
/// bytes) instead of being replaced with U+FFFD; genuinely invalid bytes are
/// still replaced.
#[derive(Default)]
struct Utf8ChunkDecoder {
    pending: Vec<u8>,
}

impl Utf8ChunkDecoder {
    fn decode(&mut self, chunk: &[u8]) -> String {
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
    fn finish(&mut self) -> String {
        let pending = std::mem::take(&mut self.pending);
        String::from_utf8_lossy(&pending).into_owned()
    }
}

/// Lets a session's output reader emit events only while the session is still
/// registered. `close` deactivates the gate while holding its lock, so once it
/// returns a superseded reader can no longer emit `terminal-output` or
/// `terminal-exited` under a session id that a fresh session now owns.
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

pub(super) enum ReaderEvent {
    Output(TerminalOutput),
    Exited,
}

/// Reads PTY output until EOF, recording it in the session history and
/// passing each event to `emit` while the gate is active.
pub(super) fn run_output_reader(
    session_id: &str,
    reader: &mut dyn Read,
    output_history: &Mutex<TerminalOutputHistory>,
    gate: &OutputGate,
    mut emit: impl FnMut(ReaderEvent),
) {
    let mut buffer = [0_u8; 8192];
    let mut decoder = Utf8ChunkDecoder::default();
    let mut emit_output = |data: String| {
        if data.is_empty() {
            return;
        }
        gate.emit_if_active(|| {
            let event = output_history
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .append(session_id.to_owned(), data);
            emit(ReaderEvent::Output(event));
        });
    };
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(length) => emit_output(decoder.decode(&buffer[..length])),
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }
    emit_output(decoder.finish());
    drop(emit_output);
    gate.emit_if_active(|| emit(ReaderEvent::Exited));
}

pub(super) fn spawn_output_reader(
    app: AppHandle,
    session_id: String,
    mut reader: Box<dyn Read + Send>,
    output_history: Arc<Mutex<TerminalOutputHistory>>,
    gate: Arc<OutputGate>,
) -> Result<(), String> {
    thread::Builder::new()
        .name(format!("pty-output-{session_id}"))
        .spawn(move || {
            run_output_reader(
                &session_id,
                reader.as_mut(),
                &output_history,
                &gate,
                |event| match event {
                    ReaderEvent::Output(event) => {
                        let _ = app.emit("terminal-output", event);
                    }
                    ReaderEvent::Exited => {
                        let _ = app.emit("terminal-exited", session_id.clone());
                    }
                },
            );
        })
        .map(|_| ())
        .map_err(|error| format!("Could not start terminal output worker: {error}"))
}

#[cfg(test)]
mod tests;
