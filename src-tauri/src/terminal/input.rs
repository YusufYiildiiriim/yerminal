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

/// Why a line the app wanted to type was not submitted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LineError {
    /// No agent program runs in the terminal (any more): the line would reach a shell prompt.
    NotRunning,
    /// The program shows a menu, where Enter would pick a choice.
    Confirming,
    Failed(String),
}

impl std::fmt::Display for LineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotRunning => f.write_str("No agent program runs in the terminal"),
            Self::Confirming => f.write_str("The agent program waits for a confirmation in the terminal"),
            Self::Failed(message) => f.write_str(message),
        }
    }
}

impl From<String> for LineError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

/// `text` with every run of line breaks and other control characters as one space. Typed as they
/// are, they would act as keys: a line break submits the first part and can answer a menu that
/// opens then, ESC cancels, Ctrl+C ends the program.
pub(super) fn one_line(text: &str) -> String {
    text.split(char::is_control).map(str::trim).filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Part of a line about to be written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum LineStep {
    Text,
    Enter,
}

type LineGuard = Box<dyn Fn(LineStep) -> Result<(), LineError> + Send>;

/// A line to type and submit. `guard` is asked on the writer thread right before each part is
/// written; an error drops the rest of the line. `done` hears how it went; it is dropped unused
/// when the queue closes first.
pub(super) struct Line {
    text: Vec<u8>,
    guard: Option<LineGuard>,
    done: Option<mpsc::Sender<Result<(), LineError>>>,
}

impl Line {
    pub(super) fn guarded(
        text: &str,
        guard: impl Fn(LineStep) -> Result<(), LineError> + Send + 'static,
        done: mpsc::Sender<Result<(), LineError>>,
    ) -> Self {
        Self { text: text.as_bytes().to_vec(), guard: Some(Box::new(guard)), done: Some(done) }
    }

    fn allow(&self, step: LineStep) -> Result<(), LineError> {
        self.guard.as_ref().map_or(Ok(()), |guard| guard(step))
    }
}

#[cfg(test)]
impl From<&str> for Line {
    fn from(text: &str) -> Self {
        Self { text: text.as_bytes().to_vec(), guard: None, done: None }
    }
}

/// One queued write. A line is a single item, so nothing can get between its text and its Enter.
enum Input {
    Data(Vec<u8>),
    Line(Line),
}

impl Input {
    /// Bytes this item writes to the PTY.
    fn len(&self) -> usize {
        match self {
            Self::Data(data) => data.len(),
            Self::Line(line) => line.text.len() + 1,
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

    /// Queues a line: its text and an Enter that follows it after [`LINE_ENTER_DELAY`]. The pause
    /// runs on the writer thread: this returns as fast as [`Self::enqueue`], under the same cap.
    pub(super) fn enqueue_line(&self, line: impl Into<Line>) -> Result<(), String> {
        self.push(Input::Line(line.into()))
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
            Input::Line(line) => write_line(writer.as_mut(), line, shared),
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

/// Writes `line` as far as its guard allows and tells its sender. Only a failed write is an error.
fn write_line(writer: &mut dyn Write, line: &Line, shared: &Shared) -> std::io::Result<()> {
    let tell = |outcome| {
        if let Some(done) = &line.done {
            let _ = done.send(outcome);
        }
    };
    if !line.text.is_empty() {
        if let Err(refused) = line.allow(LineStep::Text) {
            tell(Err(refused));
            return Ok(());
        }
        write_chunk(writer, &line.text)?;
        let (guard, _) = shared
            .closed
            .wait_timeout_while(lock(&shared.state), LINE_ENTER_DELAY, |state| !state.closed)
            .unwrap_or_else(PoisonError::into_inner);
        if guard.closed {
            return Ok(());
        }
    }
    if let Err(refused) = line.allow(LineStep::Enter) {
        tell(Err(refused));
        return Ok(());
    }
    write_chunk(writer, b"\r")?;
    tell(Ok(()));
    Ok(())
}

#[cfg(test)]
mod line_tests;
#[cfg(test)]
mod tests;
