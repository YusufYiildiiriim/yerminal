//! A line is its text, a pause and an Enter, as one queue item.

use std::{
    io::Write,
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant},
};

use super::{InputQueue, Line, LineError, LineStep, LINE_ENTER_DELAY};
use crate::terminal::test_support::{DropNotice, FailingWriter, RecordingWriter};

const WAIT: Duration = Duration::from_secs(5);
/// Input closer together than this is one paste for [`PastingTui`].
const PASTE_GAP: Duration = Duration::from_millis(100);

#[derive(Default)]
struct Screen {
    draft: String,
    submitted: Vec<String>,
    writes: Vec<(Instant, Vec<u8>)>,
}

/// An agent TUI that takes input arriving in quick succession for one paste: Enter submits the
/// draft only when it comes on its own.
#[derive(Clone, Default)]
struct PastingTui(Arc<Mutex<Screen>>);

impl PastingTui {
    /// Polls until `done` holds for the screen.
    fn wait(&self, done: impl Fn(&Screen) -> bool) {
        let deadline = Instant::now() + WAIT;
        while !done(&self.0.lock().unwrap()) {
            let screen = self.0.lock().unwrap();
            assert!(Instant::now() < deadline, "draft {:?}, submitted {:?}", screen.draft, screen.submitted);
            drop(screen);
            std::thread::sleep(Duration::from_millis(5));
        }
    }
}

impl Write for PastingTui {
    fn write(&mut self, buffer: &[u8]) -> std::io::Result<usize> {
        let mut screen = self.0.lock().unwrap();
        let now = Instant::now();
        let pasted = screen.writes.last().is_some_and(|(last, _)| now - *last < PASTE_GAP);
        screen.writes.push((now, buffer.to_vec()));
        if buffer == b"\r" && !pasted {
            let line = std::mem::take(&mut screen.draft);
            screen.submitted.push(line);
        } else {
            screen.draft.push_str(&String::from_utf8_lossy(buffer).replace('\r', "\n"));
        }
        Ok(buffer.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn texts(screen: &Screen) -> Vec<String> {
    screen.writes.iter().map(|(_, data)| String::from_utf8_lossy(data).into_owned()).collect()
}

#[test]
fn a_line_is_submitted_by_a_program_that_takes_bursts_for_a_paste() {
    let tui = PastingTui::default();
    let queue = InputQueue::spawn(Box::new(tui.clone())).unwrap();
    queue.enqueue_line("fix the bug").unwrap();
    tui.wait(|screen| screen.submitted == ["fix the bug"]);
    let screen = tui.0.lock().unwrap();
    assert_eq!(screen.draft, "");
    assert_eq!(texts(&screen), ["fix the bug", "\r"], "two separate writes");
    assert!(screen.writes[1].0 - screen.writes[0].0 >= LINE_ENTER_DELAY);
}

#[test]
fn queueing_a_line_does_not_wait_and_nothing_gets_between_its_text_and_enter() {
    let tui = PastingTui::default();
    let queue = InputQueue::spawn(Box::new(tui.clone())).unwrap();
    let started = Instant::now();
    queue.enqueue_line("first").unwrap();
    queue.enqueue(b"typed meanwhile").unwrap();
    queue.enqueue_line("second").unwrap();
    assert!(started.elapsed() < LINE_ENTER_DELAY, "the caller never waits for the pause");
    tui.wait(|screen| screen.writes.len() == 5);
    assert_eq!(texts(&tui.0.lock().unwrap()), ["first", "\r", "typed meanwhile", "second", "\r"]);
}

#[test]
fn closing_during_the_pause_ends_the_writer_at_once_without_enter() {
    let written = Arc::new(Mutex::new(Vec::new()));
    let (dropped, ended) = mpsc::channel();
    let writer = DropNotice { inner: RecordingWriter { written: Arc::clone(&written) }, dropped };
    let queue = InputQueue::spawn(Box::new(writer)).unwrap();
    queue.enqueue_line("half").unwrap();
    let deadline = Instant::now() + WAIT;
    while written.lock().unwrap().is_empty() {
        assert!(Instant::now() < deadline, "the text was never written");
        std::thread::sleep(Duration::from_millis(1));
    }
    queue.shutdown();
    ended.recv_timeout(WAIT).expect("the writer thread ended");
    assert_eq!(*written.lock().unwrap(), b"half");
    assert_eq!(queue.enqueue_line("late").unwrap_err(), "Terminal session was closed");
}

#[test]
fn a_line_counts_its_enter_toward_the_cap_and_an_empty_one_is_just_enter() {
    let tui = PastingTui::default();
    let queue = InputQueue::spawn_with_limit(Box::new(tui.clone()), 4).unwrap();
    assert_eq!(queue.enqueue_line("four").unwrap_err(), "Terminal input queue is full");
    queue.enqueue_line("").unwrap();
    tui.wait(|screen| screen.submitted == [""]);
}

#[test]
fn a_failed_line_write_is_reported_on_the_next_call() {
    let queue = InputQueue::spawn(Box::new(FailingWriter)).unwrap();
    queue.enqueue_line("lost").unwrap();
    let deadline = Instant::now() + WAIT;
    while queue.enqueue_line("next").is_ok() {
        assert!(Instant::now() < deadline, "the failure never surfaced");
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// Queues "fix the bug" behind a guard and returns what was written and how it ended.
fn guarded(guard: impl Fn(LineStep) -> Result<(), LineError> + Send + 'static) -> (Vec<String>, Result<(), LineError>) {
    let tui = PastingTui::default();
    let queue = InputQueue::spawn(Box::new(tui.clone())).unwrap();
    let (done, outcome) = mpsc::channel();
    queue.enqueue_line(Line::guarded("fix the bug", guard, done)).unwrap();
    let outcome = outcome.recv_timeout(WAIT).unwrap();
    queue.enqueue(b"!").unwrap();
    tui.wait(|screen| screen.writes.last().is_some_and(|(_, data)| data == b"!"));
    let mut written = texts(&tui.0.lock().unwrap());
    written.pop();
    (written, outcome)
}

#[test]
fn a_refused_line_writes_nothing_and_the_queue_goes_on() {
    assert_eq!(guarded(|_| Err(LineError::NotRunning)), (vec![], Err(LineError::NotRunning)));
}

#[test]
fn a_program_that_ends_between_text_and_enter_gets_no_enter() {
    let (written, outcome) =
        guarded(|step| if step == LineStep::Enter { Err(LineError::NotRunning) } else { Ok(()) });
    assert_eq!((written, outcome), (vec!["fix the bug".to_owned()], Err(LineError::NotRunning)));
}

#[test]
fn an_allowed_line_is_reported_once_submitted() {
    assert_eq!(guarded(|_| Ok(())), (vec!["fix the bug".to_owned(), "\r".to_owned()], Ok(())));
}
