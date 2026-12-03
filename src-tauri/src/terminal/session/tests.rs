use super::*;
use crate::terminal::output::{OutputSink, TerminalOutputBatch};
use crate::terminal::test_support::{
    collect_reader_events, fake_session, fake_session_with, BlockingWriter, FakeChild,
    InterleavedReader,
};

#[test]
fn close_before_create_for_the_same_id_does_not_leave_a_live_session() {
    // Async commands can run out of IPC order: close may arrive before create.
    let mut manager = SessionManager::default();
    manager
        .close("early")
        .expect("closing an id that is not yet present is accepted");
    let error = manager
        .reserve_start("early")
        .expect_err("a create that follows an early close must not start a session");
    assert!(error.contains("closed before it started"), "{error}");
    // The tombstone is consumed, so a later create for the id is allowed again.
    manager.reserve_start("early").expect("tombstone is cleared after use");
}

#[test]
fn unknown_session_operations_report_missing_sessions() {
    let mut manager = SessionManager::default();

    let attach_error = manager
        .attach_output("ghost", 1, Arc::new(NullSink))
        .unwrap_err();
    assert!(
        attach_error.contains("Terminal session was not found"),
        "{attach_error}"
    );

    let write_error = manager.write("ghost", "hello").unwrap_err();
    assert!(
        write_error.contains("Terminal session was not found"),
        "{write_error}"
    );

    let resize_error = manager.resize("ghost", 80, 24).unwrap_err();
    assert!(
        resize_error.contains("Terminal session was not found"),
        "{resize_error}"
    );

    // Close of an id that is not present yet is recorded, not rejected (see close_before_create).
    manager.close("ghost").expect("early close is accepted");
}

/// A sink for tests that only need an attached output.
struct NullSink;

impl OutputSink for NullSink {
    fn deliver(&self, _batch: TerminalOutputBatch) -> Result<(), String> {
        Ok(())
    }
}

#[test]
fn superseded_reader_does_not_emit_after_its_session_is_closed() {
    let mut manager = SessionManager::default();
    let dead = fake_session(true);
    let gate = Arc::clone(&dead.output_gate);
    let output = Arc::clone(&dead.output);
    manager.sessions.insert("s1".to_owned(), dead);
    assert!(manager.existing_info("s1").is_none(), "exited session is reaped");

    // Trailing output and the exit notification of the reaped session
    // must not reach a new session that reuses the id.
    let events = collect_reader_events(&mut std::io::Cursor::new(b"late".to_vec()), &output, &gate);
    assert!(events.is_empty(), "{events:?}");

    // Closing while the reader is blocked mid-stream stops later events.
    let live = fake_session(false);
    let gate = Arc::clone(&live.output_gate);
    let output = Arc::clone(&live.output);
    let manager = Mutex::new(SessionManager::default());
    manager
        .lock()
        .unwrap()
        .sessions
        .insert("s1".to_owned(), live);
    let mut reader = InterleavedReader {
        reads: 0,
        on_second_read: || {
            manager.lock().unwrap().close("s1").expect("close session");
        },
    };
    let events = collect_reader_events(&mut reader, &output, &gate);
    // Output still pending at close is dropped with the session, so only the
    // guarantee that nothing after the close is delivered is checked.
    assert!(!events.iter().any(|event| event.contains("after")), "{events:?}");
    assert!(!events.iter().any(|event| event == "exited"), "{events:?}");
}

#[test]
fn write_to_session_releases_the_manager_lock_during_the_pty_write() {
    let (entered_tx, entered_rx) = std::sync::mpsc::channel();
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let session = fake_session_with(
        FakeChild {
            exited: false,
            try_wait_fails: false,
        },
        Some(Box::new(BlockingWriter {
            entered: entered_tx,
            release: release_rx,
            blocked_once: false,
            written: Arc::default(),
        })),
    );
    let manager = Arc::new(Mutex::new(SessionManager::default()));
    manager
        .lock()
        .unwrap()
        .sessions
        .insert("slow".to_owned(), session);

    let writer_manager = Arc::clone(&manager);
    let writer = std::thread::spawn(move || {
        write_to_session(&writer_manager, "slow", "input")
    });
    entered_rx
        .recv_timeout(std::time::Duration::from_secs(10))
        .expect("writer reached the PTY");

    let lock_free_during_write = manager.try_lock().is_ok();
    release_tx.send(()).expect("release writer");
    writer
        .join()
        .expect("writer thread")
        .expect("write succeeds");
    assert!(
        lock_free_during_write,
        "the manager lock must not be held while the PTY write blocks"
    );
}

#[test]
fn existing_info_keeps_sessions_whose_status_cannot_be_read() {
    let mut manager = SessionManager::default();
    manager.sessions.insert(
        "flaky".to_owned(),
        fake_session_with(
            FakeChild {
                exited: false,
                try_wait_fails: true,
            },
            None,
        ),
    );
    assert!(
        manager.existing_info("flaky").is_some(),
        "a try_wait error is not proof the process exited"
    );
    assert!(manager.sessions.contains_key("flaky"));

    let poisoned = fake_session(false);
    let holder = Arc::clone(&poisoned);
    let _ = std::thread::spawn(move || {
        let _guard = holder.child.lock().unwrap();
        panic!("poison the child lock");
    })
    .join();
    assert!(poisoned.child.is_poisoned());
    manager.sessions.insert("poisoned".to_owned(), poisoned);
    assert!(
        manager.existing_info("poisoned").is_some(),
        "a poisoned lock is not proof the process exited"
    );
    assert!(manager.sessions.contains_key("poisoned"));
}

#[test]
fn existing_info_reaps_exited_sessions_and_keeps_running_ones() {
    let mut manager = SessionManager::default();
    manager
        .sessions
        .insert("dead".to_owned(), fake_session(true));
    manager
        .sessions
        .insert("live".to_owned(), fake_session(false));

    assert!(
        manager.existing_info("dead").is_none(),
        "an exited session must not be reused"
    );
    assert!(!manager.sessions.contains_key("dead"));

    let live = manager.existing_info("live").expect("running session is reused");
    assert_eq!(live.shell, "Fake");
    assert_eq!(live.working_directory, "fake-cwd");
    assert!(manager.sessions.contains_key("live"));
    assert!(manager.existing_info("missing").is_none());

    manager.close("live").expect("close running session");
    assert!(manager.sessions.is_empty());
}

#[test]
fn input_handle_writes_without_borrowing_the_manager() {
    let mut manager = SessionManager::default();
    manager
        .sessions
        .insert("live".to_owned(), fake_session(false));

    let input = manager.input("live").expect("input handle");
    // The handle stays usable after the manager (and its lock) is gone.
    drop(manager);
    input.write("echo hi\r").expect("write to pty");
    let error = input.write(&"a".repeat(MAX_TERMINAL_INPUT_BYTES + 1)).unwrap_err();
    assert!(error.contains("too large"), "{error}");
}

#[test]
fn write_rejects_oversized_input_before_session_lookup() {
    let manager = SessionManager::default();

    let at_limit = "a".repeat(64 * 1024);
    let missing = manager.write("ghost", &at_limit).unwrap_err();
    assert!(
        missing.contains("Terminal session was not found"),
        "{missing}"
    );

    let over_limit = "a".repeat(64 * 1024 + 1);
    let too_large = manager.write("ghost", &over_limit).unwrap_err();
    assert!(too_large.contains("too large"), "{too_large}");

    assert!(validate_terminal_input("").is_ok());
    assert!(validate_terminal_input(&at_limit).is_ok());
    assert!(validate_terminal_input(&over_limit).is_err());
    // Multi-byte input is limited by encoded size, not character count.
    let multibyte = "ş".repeat(MAX_TERMINAL_INPUT_BYTES / 2 + 1);
    assert!(validate_terminal_input(&multibyte).is_err());
}

#[test]
fn process_roots_report_unknown_sessions_and_limit_batch_size() {
    let manager = SessionManager::default();

    let ids: Vec<String> = (0..2).map(|index| format!("unknown-{index}")).collect();
    let roots = manager.process_roots(&ids).expect("process roots");
    assert_eq!(roots.len(), ids.len());

    let too_many: Vec<String> = (0..129).map(|index| format!("unknown-{index}")).collect();
    let error = manager.process_roots(&too_many).unwrap_err();
    assert!(error.contains("Too many terminal sessions"), "{error}");
}

// Note: a portable-pty ConPTY smoke test (spawn `cmd /C echo`, read through
// the master) was attempted here and removed. In this headless environment,
// ConPTY children (cmd /C echo) never exit and the master pipe produces no
// output and never EOFs, so the smoke test could only time out. Session
// lifecycle paths that need a Tauri AppHandle are out of scope anyway; real
// PTY behavior is covered by the app's manual testing.

