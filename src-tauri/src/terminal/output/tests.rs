use super::*;
use std::{
    io::{Cursor, Read, Result as IoResult},
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

type Received = Arc<Mutex<Vec<TerminalOutputBatch>>>;

/// Records every delivered batch; with `fail` set it refuses them all.
struct RecordingSink {
    received: Received,
    fail: bool,
}

impl OutputSink for RecordingSink {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String> {
        if self.fail {
            return Err("channel closed".to_owned());
        }
        self.received.lock().unwrap().push(batch);
        Ok(())
    }
}

fn recording_sink() -> (Arc<dyn OutputSink>, Received) {
    let received = Received::default();
    let sink = RecordingSink {
        received: Arc::clone(&received),
        fail: false,
    };
    (Arc::new(sink), received)
}

fn failing_sink() -> Arc<dyn OutputSink> {
    Arc::new(RecordingSink {
        received: Received::default(),
        fail: true,
    })
}

fn joined(received: &Received) -> String {
    received
        .lock()
        .unwrap()
        .iter()
        .map(|batch| batch.data.as_str())
        .collect()
}

fn snapshot_text(snapshot: &TerminalOutputSnapshot) -> String {
    snapshot.events.iter().map(|event| event.data.as_str()).collect()
}

/// Delivers everything due at `now`, the way the flusher thread does.
fn flush(state: &mut OutputState, now: Instant, force: bool) {
    while let Some(outgoing) = state.take_due(now, force) {
        let delivered = outgoing.sink.deliver(outgoing.batch).is_ok();
        state.finish_send(outgoing.token, delivered);
    }
}

/// Reads that deliver 64 bytes each and then never end on their own.
struct CountingReader {
    remaining: usize,
    reads: Option<mpsc::Sender<()>>,
}

impl Read for CountingReader {
    fn read(&mut self, buffer: &mut [u8]) -> IoResult<usize> {
        if self.remaining == 0 {
            return Ok(0);
        }
        self.remaining -= 1;
        if let Some(reads) = &self.reads {
            let _ = reads.send(());
        }
        let length = 64.min(buffer.len());
        buffer[..length].fill(b'x');
        Ok(length)
    }
}

/// Starts a reader thread over `remaining` reads of 64 bytes. Returns the
/// read notifications and a signal sent when the reader has finished.
fn start_reader(output: &Arc<SessionOutput>, remaining: usize) -> (mpsc::Receiver<()>, mpsc::Receiver<()>) {
    let (read_tx, read_rx) = mpsc::channel();
    let (done_tx, done_rx) = mpsc::channel();
    let output = Arc::clone(output);
    thread::spawn(move || {
        let mut reader = CountingReader {
            remaining,
            reads: Some(read_tx),
        };
        run_reader_loop(&mut reader, &output, move || {
            let _ = done_tx.send(());
        });
    });
    (read_rx, done_rx)
}

/// Counts reads until none arrives within `quiet`.
fn drain_reads(reads: &mpsc::Receiver<()>, quiet: Duration) -> usize {
    let mut count = 0;
    while reads.recv_timeout(quiet).is_ok() {
        count += 1;
    }
    count
}

const HIGH_READS: usize = HIGH_WATERMARK_BYTES / 64 + 1;

#[test]
fn partial_batch_waits_for_the_flush_interval() {
    let start = Instant::now();
    let mut state = OutputState::new("s1");
    let (sink, received) = recording_sink();
    state.attach(1, sink);
    state.push(start, "a".to_owned());

    assert!(
        state.take_due(start + FLUSH_INTERVAL / 2, false).is_none(),
        "a partial batch must not be sent before the interval"
    );
    flush(&mut state, start + FLUSH_INTERVAL, false);
    assert_eq!(joined(&received), "a");
    assert_eq!(received.lock().unwrap()[0].bytes, 1);
}

#[test]
fn batch_is_sent_as_soon_as_it_reaches_the_size_limit() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    let (sink, received) = recording_sink();
    state.attach(1, sink);
    let chunk = "x".repeat(1024);
    for _ in 0..63 {
        state.push(now, chunk.clone());
    }
    assert!(
        state.take_due(now, false).is_none(),
        "63 KiB is below the size limit and the interval has not passed"
    );
    state.push(now, chunk.clone());
    let outgoing = state
        .take_due(now, false)
        .expect("a full batch is due at the size limit");
    assert_eq!(outgoing.batch.bytes, MAX_BATCH_BYTES);
    let delivered = outgoing.sink.deliver(outgoing.batch.clone()).is_ok();
    state.finish_send(outgoing.token, delivered);
    assert_eq!(received.lock().unwrap().len(), 1);
}

#[test]
fn size_limit_caps_every_batch_and_splits_only_on_char_boundaries() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    let (sink, received) = recording_sink();
    state.attach(1, sink);
    // 3-byte characters: 65536 is not a character boundary, 65535 is.
    let text = "€".repeat(40_000);
    state.push(now, text.clone());
    flush(&mut state, now, true);

    let batches = received.lock().unwrap().clone();
    assert!(batches.iter().all(|batch| batch.bytes <= MAX_BATCH_BYTES));
    assert!(batches.iter().all(|batch| batch.bytes == batch.data.len()));
    assert_eq!(batches[0].bytes, 65_535);
    assert_eq!(joined(&received), text);
}

#[test]
fn batches_keep_byte_order_across_flushes() {
    let start = Instant::now();
    let mut state = OutputState::new("s1");
    let (sink, received) = recording_sink();
    state.attach(1, sink);
    let mut expected = String::new();
    for index in 0..200 {
        let piece = format!("{index:03}|ş🚀");
        expected.push_str(&piece);
        state.push(start, piece);
        if index % 7 == 0 {
            flush(&mut state, start + Duration::from_millis(index), false);
        }
    }
    flush(&mut state, start, true);
    assert_eq!(joined(&received), expected);
}

#[test]
fn tail_is_flushed_before_the_exit_callback_runs() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (sink, received) = recording_sink();
    output.attach(1, sink);
    let seen_at_exit = Arc::new(Mutex::new(None));
    let exit_view = Arc::clone(&seen_at_exit);
    let exit_received = Arc::clone(&received);

    run_reader_loop(&mut Cursor::new(b"tail".to_vec()), &output, move || {
        *exit_view.lock().unwrap() = Some(joined(&exit_received));
    });

    assert_eq!(seen_at_exit.lock().unwrap().as_deref(), Some("tail"));
}

#[test]
fn attach_returns_history_and_later_output_exactly_once() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    state.push(now, "before".to_owned());
    let (sink, received) = recording_sink();
    let snapshot = state.attach(1, sink);
    assert_eq!(snapshot_text(&snapshot), "before");
    assert_eq!(snapshot.through_sequence, 1);

    state.push(now, "after".to_owned());
    flush(&mut state, now, true);
    assert_eq!(joined(&received), "after");
}

#[test]
fn reattach_does_not_resend_output_that_is_already_in_the_snapshot() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    let (first, first_received) = recording_sink();
    state.attach(1, first);
    state.push(now, "queued".to_owned());
    // Not yet flushed to the first sink, but already in history.
    let (second, second_received) = recording_sink();
    let snapshot = state.attach(2, second);
    assert_eq!(snapshot_text(&snapshot), "queued");

    state.push(now, "live".to_owned());
    flush(&mut state, now, true);
    assert_eq!(joined(&second_received), "live");
    assert_eq!(joined(&first_received), "", "the replaced sink gets nothing more");
}

#[test]
fn attach_during_concurrent_output_has_no_gap_or_duplicate() {
    for _ in 0..20 {
        let output = SessionOutput::new("s1");
        output.spawn_flusher().expect("start flusher");
        let writer = {
            let output = Arc::clone(&output);
            thread::spawn(move || {
                for index in 0..2000 {
                    output.push(format!("{index:05};"));
                }
            })
        };
        let (sink, received) = recording_sink();
        let snapshot = output.attach(1, sink);
        writer.join().expect("writer finished");
        output.finish();

        let expected: String = (0..2000).map(|index| format!("{index:05};")).collect();
        let actual = format!("{}{}", snapshot_text(&snapshot), joined(&received));
        assert_eq!(actual, expected);
    }
}

#[test]
fn attach_replaces_the_previous_sink() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    let (first, first_received) = recording_sink();
    let (second, second_received) = recording_sink();
    state.attach(1, first);
    state.push(now, "a1".to_owned());
    flush(&mut state, now, true);

    state.attach(2, second);
    // An ack from the replaced sink must not count against the new one.
    state.ack(1, 100);
    state.push(now, "b1".to_owned());
    flush(&mut state, now, true);

    assert_eq!(joined(&first_received), "a1");
    assert_eq!(joined(&second_received), "b1");
}

#[test]
fn failed_sink_is_dropped_and_later_output_stays_in_history() {
    let now = Instant::now();
    let mut state = OutputState::new("s1");
    state.attach(1, failing_sink());
    state.push(now, "lost".to_owned());
    flush(&mut state, now, true);

    state.push(now, "later".to_owned());
    assert_eq!(state.pending_bytes(), 0, "no sink is attached any more");
    let (sink, _received) = recording_sink();
    let snapshot = state.attach(2, sink);
    assert_eq!(snapshot_text(&snapshot), "lostlater");
}

#[test]
fn reader_pauses_at_high_watermark_and_resumes_below_low_watermark() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (sink, _received) = recording_sink();
    output.attach(1, sink);
    let (reads, _done) = start_reader(&output, 100_000);

    let first = drain_reads(&reads, Duration::from_millis(300));
    assert_eq!(first, HIGH_READS, "the reader stops once unacknowledged bytes pass the high watermark");
    assert!(output.is_paused());

    // Acknowledge down to exactly the low watermark: the reader resumes.
    output.ack(1, first * 64 - LOW_WATERMARK_BYTES);
    assert!(!output.is_paused());
    let resumed = drain_reads(&reads, Duration::from_millis(300));
    assert_eq!(resumed, (HIGH_WATERMARK_BYTES - LOW_WATERMARK_BYTES) / 64 + 1);
    output.close();
}

#[test]
fn reader_never_blocks_without_a_sink() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (reads, done) = start_reader(&output, 100_000);

    done.recv_timeout(Duration::from_secs(10))
        .expect("reader reaches EOF with no sink attached");
    assert_eq!(drain_reads(&reads, Duration::from_millis(50)), 100_000);
    assert!(!output.is_paused());
}

#[test]
fn detach_wakes_a_blocked_reader() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (sink, _received) = recording_sink();
    output.attach(1, sink);
    let (reads, done) = start_reader(&output, 100_000);
    let first = drain_reads(&reads, Duration::from_millis(300));
    assert_eq!(first, HIGH_READS);

    output.detach(1);
    done.recv_timeout(Duration::from_secs(10))
        .expect("detached reader runs to EOF");
    assert_eq!(first + drain_reads(&reads, Duration::from_millis(50)), 100_000);
}

#[test]
fn close_wakes_a_blocked_reader() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (sink, _received) = recording_sink();
    output.attach(1, sink);
    let (reads, done) = start_reader(&output, 100_000);
    assert_eq!(drain_reads(&reads, Duration::from_millis(300)), HIGH_READS);

    output.close();
    done.recv_timeout(Duration::from_secs(10))
        .expect("closed output releases the reader");
}

/// Acknowledges each batch as soon as it is delivered, like a fast webview.
struct AckingSink {
    output: Arc<SessionOutput>,
    token: u32,
    messages: Arc<Mutex<Vec<String>>>,
}

impl OutputSink for AckingSink {
    fn deliver(&self, batch: TerminalOutputBatch) -> Result<(), String> {
        self.output.ack(self.token, batch.bytes);
        self.messages.lock().unwrap().push(batch.data);
        Ok(())
    }
}

#[test]
fn measures_messages_for_64_byte_reads() {
    const TOTAL_READS: usize = 4 * 1024 * 1024 / 64;
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let messages = Arc::default();
    output.attach(
        1,
        Arc::new(AckingSink {
            output: Arc::clone(&output),
            token: 1,
            messages: Arc::clone(&messages),
        }),
    );
    let mut reader = CountingReader {
        remaining: TOTAL_READS,
        reads: None,
    };
    run_reader_loop(&mut reader, &output, || {});

    let batched = messages.lock().unwrap();
    let batched_bytes: usize = batched.iter().map(String::len).sum();
    assert_eq!(batched_bytes, 4 * 1024 * 1024, "every byte is delivered");
    // Before batching: one message per 64-byte read.
    let before = TOTAL_READS;
    let after = batched.len();
    eprintln!("terminal output messages for 4 MiB in 64-byte reads: before {before}, after {after}");
    assert!(after * 50 < before, "batching sends {after} messages for {before} reads");
}

#[test]
fn exit_message_follows_the_tail_on_the_sink() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    let (sink, received) = recording_sink();
    output.attach(1, sink);

    run_reader_loop(&mut Cursor::new(b"tail".to_vec()), &output, || {});

    let batches = received.lock().unwrap().clone();
    let (exit, data) = batches.split_last().expect("the sink receives messages");
    assert!(exit.exited, "the last message is the exit: {batches:?}");
    assert!(data.iter().all(|batch| !batch.exited), "{batches:?}");
    let text: String = data.iter().map(|batch| batch.data.as_str()).collect();
    assert_eq!(text, "tail");
}

#[test]
fn a_sink_attached_after_end_of_output_learns_the_session_exited() {
    let output = SessionOutput::new("s1");
    output.spawn_flusher().expect("start flusher");
    run_reader_loop(&mut Cursor::new(b"gone".to_vec()), &output, || {});

    let (sink, received) = recording_sink();
    let snapshot = output.attach(1, sink);

    assert!(snapshot.exited, "the snapshot reports the end of output");
    assert_eq!(snapshot_text(&snapshot), "gone");
    assert!(
        received.lock().unwrap().is_empty(),
        "no exit message is sent to a sink attached after the end"
    );
}
