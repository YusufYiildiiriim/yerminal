use std::{
    io::Write,
    sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError},
    thread,
};

/// Bytes accepted for one session but not yet written to its PTY.
pub const MAX_QUEUED_INPUT_BYTES: usize = 8 * 1024 * 1024;

#[derive(Default)]
struct QueueState {
    queued_bytes: usize,
    closed: bool,
    failure: Option<String>,
    sender: Option<mpsc::Sender<Vec<u8>>>,
}

/// Ordered, bounded input queue for one PTY. A dedicated thread owns the PTY
/// writer and drains the queue, so enqueueing never waits on the PTY.
pub(super) struct InputQueue {
    state: Arc<Mutex<QueueState>>,
    max_queued_bytes: usize,
}

impl InputQueue {
    pub(super) fn spawn(writer: Box<dyn Write + Send>) -> Result<Self, String> {
        Self::spawn_with_limit(writer, MAX_QUEUED_INPUT_BYTES)
    }

    pub(super) fn spawn_with_limit(
        writer: Box<dyn Write + Send>,
        max_queued_bytes: usize,
    ) -> Result<Self, String> {
        let (sender, receiver) = mpsc::channel();
        let state = Arc::new(Mutex::new(QueueState {
            sender: Some(sender),
            ..QueueState::default()
        }));
        let thread_state = Arc::clone(&state);
        thread::Builder::new()
            .name("pty-input".to_owned())
            .spawn(move || run_writer(writer, &receiver, &thread_state))
            .map_err(|error| format!("Could not start terminal input worker: {error}"))?;
        Ok(Self {
            state,
            max_queued_bytes,
        })
    }

    /// Queues `data` behind earlier input. Returns without waiting for the PTY;
    /// the whole call is refused (nothing is queued) when it would exceed the cap.
    pub(super) fn enqueue(&self, data: &[u8]) -> Result<(), String> {
        let mut state = lock(&self.state);
        if let Some(failure) = &state.failure {
            return Err(failure.clone());
        }
        let Some(sender) = state.sender.as_ref() else {
            return Err("Terminal session was closed".to_owned());
        };
        if data.is_empty() {
            return Ok(());
        }
        if state.queued_bytes + data.len() > self.max_queued_bytes {
            return Err("Terminal input queue is full".to_owned());
        }
        sender
            .send(data.to_vec())
            .map_err(|_| "Could not write to terminal: input worker stopped".to_owned())?;
        state.queued_bytes += data.len();
        Ok(())
    }

    /// Stops the writer: queued bytes are discarded and the thread ends once
    /// any in-progress PTY write returns. Never waits for that write.
    pub(super) fn shutdown(&self) {
        let mut state = lock(&self.state);
        state.closed = true;
        state.queued_bytes = 0;
        state.sender = None;
    }
}

impl Drop for InputQueue {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn lock(state: &Mutex<QueueState>) -> MutexGuard<'_, QueueState> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

fn run_writer(
    mut writer: Box<dyn Write + Send>,
    receiver: &mpsc::Receiver<Vec<u8>>,
    state: &Mutex<QueueState>,
) {
    while let Ok(chunk) = receiver.recv() {
        if lock(state).closed {
            break;
        }
        let result = write_chunk(writer.as_mut(), &chunk);
        let mut guard = lock(state);
        guard.queued_bytes = guard.queued_bytes.saturating_sub(chunk.len());
        if let Err(error) = result {
            guard.failure = Some(format!("Could not write to terminal: {error}"));
            guard.queued_bytes = 0;
            guard.sender = None;
            break;
        }
    }
}

fn write_chunk(writer: &mut dyn Write, chunk: &[u8]) -> std::io::Result<()> {
    writer.write_all(chunk)?;
    writer.flush()
}

#[cfg(test)]
mod tests;
