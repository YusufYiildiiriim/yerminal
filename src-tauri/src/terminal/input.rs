use std::{
    io::Write,
    sync::{mpsc, Arc, Condvar, Mutex, MutexGuard, PoisonError},
    thread,
    time::Duration,
};

/// Bytes accepted for one session but not yet written to its PTY.
pub const MAX_QUEUED_INPUT_BYTES: usize = 8 * 1024 * 1024;

/// Pause between the text of a line and its Enter. Agent TUIs take input that arrives in one
/// burst for a paste, where Enter is a line break and does not submit.
pub(super) const LINE_ENTER_DELAY: Duration = Duration::from_millis(300);

/// One queued write. A line is a single item, so nothing can get between its text and its Enter.
enum Input {
    Data(Vec<u8>),
    Line(Vec<u8>),
}

impl Input {
    /// Bytes this item writes to the PTY.
    fn len(&self) -> usize {
        match self {
            Self::Data(data) => data.len(),
            Self::Line(text) => text.len() + 1,
        }
    }
}

#[derive(Default)]
struct QueueState {
    queued_bytes: usize,
    closed: bool,
    failure: Option<String>,
    sender: Option<mpsc::Sender<Input>>,
}

#[derive(Default)]
struct Shared {
    state: Mutex<QueueState>,
    /// Signalled when the queue closes, to end a writer's pause early.
    closed: Condvar,
}

/// Ordered, bounded input queue for one PTY. A dedicated thread owns the PTY
/// writer and drains the queue, so enqueueing never waits on the PTY.
pub(super) struct InputQueue {
    shared: Arc<Shared>,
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
        let shared = Arc::new(Shared::default());
        lock(&shared.state).sender = Some(sender);
        let thread_shared = Arc::clone(&shared);
        thread::Builder::new()
            .name("pty-input".to_owned())
            .spawn(move || run_writer(writer, &receiver, &thread_shared))
            .map_err(|error| format!("Could not start terminal input worker: {error}"))?;
        Ok(Self {
            shared,
            max_queued_bytes,
        })
    }

    /// Queues `data` behind earlier input. Returns without waiting for the PTY;
    /// the whole call is refused (nothing is queued) when it would exceed the cap.
    pub(super) fn enqueue(&self, data: &[u8]) -> Result<(), String> {
        self.push(Input::Data(data.to_vec()))
    }

    /// Queues `text` and an Enter that follows it after [`LINE_ENTER_DELAY`]. The pause runs on
    /// the writer thread: this returns as fast as [`Self::enqueue`], under the same cap.
    pub(super) fn enqueue_line(&self, text: &str) -> Result<(), String> {
        self.push(Input::Line(text.as_bytes().to_vec()))
    }

    fn push(&self, input: Input) -> Result<(), String> {
        let mut state = lock(&self.shared.state);
        if let Some(failure) = &state.failure {
            return Err(failure.clone());
        }
        let Some(sender) = state.sender.as_ref() else {
            return Err("Terminal session was closed".to_owned());
        };
        let length = input.len();
        if length == 0 {
            return Ok(());
        }
        if state.queued_bytes + length > self.max_queued_bytes {
            return Err("Terminal input queue is full".to_owned());
        }
        sender
            .send(input)
            .map_err(|_| "Could not write to terminal: input worker stopped".to_owned())?;
        state.queued_bytes += length;
        Ok(())
    }

    /// Stops the writer: queued bytes are discarded and the thread ends once
    /// any in-progress PTY write returns. Never waits for that write. A line
    /// whose Enter is still pending is left without it.
    pub(super) fn shutdown(&self) {
        let mut state = lock(&self.shared.state);
        state.closed = true;
        state.queued_bytes = 0;
        state.sender = None;
        self.shared.closed.notify_all();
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
    receiver: &mpsc::Receiver<Input>,
    shared: &Shared,
) {
    while let Ok(input) = receiver.recv() {
        if lock(&shared.state).closed {
            break;
        }
        let result = match &input {
            Input::Data(data) => write_chunk(writer.as_mut(), data),
            Input::Line(text) => write_line(writer.as_mut(), text, shared),
        };
        let mut guard = lock(&shared.state);
        guard.queued_bytes = guard.queued_bytes.saturating_sub(input.len());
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

fn write_line(writer: &mut dyn Write, text: &[u8], shared: &Shared) -> std::io::Result<()> {
    if !text.is_empty() {
        write_chunk(writer, text)?;
        let (guard, _) = shared
            .closed
            .wait_timeout_while(lock(&shared.state), LINE_ENTER_DELAY, |state| !state.closed)
            .unwrap_or_else(PoisonError::into_inner);
        if guard.closed {
            return Ok(());
        }
    }
    write_chunk(writer, b"\r")
}

#[cfg(test)]
mod line_tests;
#[cfg(test)]
mod tests;
