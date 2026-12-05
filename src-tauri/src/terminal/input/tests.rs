use std::{
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant},
};

use super::{InputQueue, MAX_QUEUED_INPUT_BYTES};
use crate::terminal::test_support::{BlockingWriter, DropNotice, FailingWriter, RecordingWriter};

const WAIT: Duration = Duration::from_secs(5);

/// Polls until the writer has recorded exactly `expected`.
fn wait_for_written(written: &Arc<Mutex<Vec<u8>>>, expected: &[u8]) {
    let deadline = Instant::now() + WAIT;
    loop {
        let current = written
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        if current == expected {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "writer recorded {:?}, expected {:?}",
            String::from_utf8_lossy(&current),
            String::from_utf8_lossy(expected)
        );
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// Runs `enqueue` on a helper thread so a blocking implementation fails the
/// time limit instead of hanging the test.
fn enqueue_within(queue: Arc<InputQueue>, data: Vec<u8>, limit: Duration) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = sender.send(queue.enqueue(&data));
    });
    receiver
        .recv_timeout(limit)
        .expect("enqueue returned within the time limit")
}

#[test]
fn default_queue_limit_is_eight_mebibytes() {
    assert_eq!(MAX_QUEUED_INPUT_BYTES, 8 * 1024 * 1024);
}

#[test]
fn write_returns_promptly_while_the_pty_is_blocked() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let written = Arc::new(Mutex::new(Vec::new()));
    let queue = Arc::new(
        InputQueue::spawn(Box::new(BlockingWriter {
            entered: entered_tx,
            release: release_rx,
            blocked_once: false,
            written: Arc::clone(&written),
        }))
        .expect("spawn input queue"),
    );

    enqueue_within(Arc::clone(&queue), b"first".to_vec(), WAIT).expect("first write is queued");
    entered_rx
        .recv_timeout(WAIT)
        .expect("writer thread reached the blocked PTY");
    enqueue_within(
        Arc::clone(&queue),
        b"second".to_vec(),
        Duration::from_secs(1),
    )
    .expect("write returns while the PTY is blocked");

    release_tx.send(()).expect("release writer");
    wait_for_written(&written, b"firstsecond");
}

#[test]
fn queued_chunks_reach_the_pty_in_order() {
    let written = Arc::new(Mutex::new(Vec::new()));
    let queue = InputQueue::spawn(Box::new(RecordingWriter {
        written: Arc::clone(&written),
    }))
    .expect("spawn input queue");

    let mut expected = Vec::new();
    for index in 0..500 {
        let chunk = format!("{index:04},");
        expected.extend_from_slice(chunk.as_bytes());
        queue.enqueue(chunk.as_bytes()).expect("enqueue chunk");
    }
    wait_for_written(&written, &expected);
}

#[test]
fn queue_cap_rejects_the_write_without_enqueueing_part_of_it() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let written = Arc::new(Mutex::new(Vec::new()));
    let queue = InputQueue::spawn_with_limit(
        Box::new(BlockingWriter {
            entered: entered_tx,
            release: release_rx,
            blocked_once: false,
            written: Arc::clone(&written),
        }),
        10,
    )
    .expect("spawn input queue");

    // The in-flight chunk still counts until the PTY accepts it.
    queue.enqueue(b"abcdef").expect("in-flight chunk fits");
    entered_rx
        .recv_timeout(WAIT)
        .expect("writer thread reached the blocked PTY");
    queue.enqueue(b"ghij").expect("bytes up to the cap fit");

    let full = queue.enqueue(b"k").unwrap_err();
    assert!(full.contains("queue is full"), "{full}");
    let oversized = queue.enqueue(b"0123456789A").unwrap_err();
    assert!(oversized.contains("queue is full"), "{oversized}");

    release_tx.send(()).expect("release writer");
    wait_for_written(&written, b"abcdefghij");
}

#[test]
fn a_failed_pty_write_stops_the_queue_with_a_sticky_error() {
    let queue = InputQueue::spawn(Box::new(FailingWriter)).expect("spawn input queue");
    queue.enqueue(b"a").expect("first write is accepted before it fails");

    let deadline = Instant::now() + WAIT;
    let error = loop {
        match queue.enqueue(b"b") {
            Err(error) => break error,
            Ok(()) => {
                assert!(Instant::now() < deadline, "queue never reported the failed write");
                std::thread::sleep(Duration::from_millis(1));
            }
        }
    };
    assert!(error.contains("Could not write to terminal"), "{error}");
    assert!(error.contains("pty gone"), "{error}");

    let later = queue.enqueue(b"c").unwrap_err();
    assert_eq!(later, error);
}

#[test]
fn shutdown_does_not_wait_for_a_stalled_pty_and_ends_the_writer_thread() {
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (dropped_tx, dropped_rx) = mpsc::channel();
    let written = Arc::new(Mutex::new(Vec::new()));
    let queue = Arc::new(
        InputQueue::spawn(Box::new(DropNotice {
            inner: BlockingWriter {
                entered: entered_tx,
                release: release_rx,
                blocked_once: false,
                written: Arc::clone(&written),
            },
            dropped: dropped_tx,
        }))
        .expect("spawn input queue"),
    );
    queue.enqueue(b"stalled").expect("enqueue stalled write");
    entered_rx
        .recv_timeout(WAIT)
        .expect("writer thread reached the blocked PTY");

    let closer = Arc::clone(&queue);
    let (done_tx, done_rx) = mpsc::channel();
    std::thread::spawn(move || {
        closer.shutdown();
        let _ = done_tx.send(());
    });
    done_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("shutdown returns while the PTY write is still blocked");

    let after = queue.enqueue(b"after close").unwrap_err();
    assert!(after.contains("closed"), "{after}");

    release_tx.send(()).expect("release writer");
    dropped_rx
        .recv_timeout(WAIT)
        .expect("writer thread ended and dropped the PTY writer");
    let recorded = written.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
    assert!(!recorded.ends_with(b"after close"), "closed queue must not write");
}

#[test]
fn dropping_the_queue_ends_the_writer_thread() {
    let (dropped_tx, dropped_rx) = mpsc::channel();
    let queue = InputQueue::spawn(Box::new(DropNotice {
        inner: RecordingWriter {
            written: Arc::new(Mutex::new(Vec::new())),
        },
        dropped: dropped_tx,
    }))
    .expect("spawn input queue");
    queue.enqueue(b"x").expect("enqueue");

    drop(queue);
    dropped_rx
        .recv_timeout(WAIT)
        .expect("writer thread ended and dropped the PTY writer");
}

