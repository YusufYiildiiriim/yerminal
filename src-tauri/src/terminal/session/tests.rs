use super::*;
use crate::terminal::output::{OutputSink, TerminalOutputBatch};
use crate::terminal::test_support::{
    collect_reader_events, fake_session, fake_session_with, BlockingWriter, ExitGate, FakeChild,
    GatedChild, InterleavedReader,
};
#[cfg(windows)]
use crate::terminal::job::ProcessJob;
#[cfg(windows)]
use crate::terminal::test_support::{fake_session_with_job, ProcessTree};
use std::time::{Duration, Instant};

type GateLog = Arc<Mutex<Vec<String>>>;

fn gated_session(label: &str, gate: &Arc<ExitGate>, log: &GateLog) -> Arc<TerminalSession> {
    fake_session_with(
        GatedChild {
            label: label.to_owned(),
            gate: Arc::clone(gate),
            log: Arc::clone(log),
        },
        None,
    )
}

/// Polls `condition` until it holds or `limit` passes.
fn eventually(limit: Duration, mut condition: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    condition()
}

fn logged(log: &GateLog, prefix: &str) -> Vec<String> {
    log.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .iter()
        .filter(|entry| entry.starts_with(prefix))
        .cloned()
        .collect()
}

#[test]
fn close_session_returns_while_the_child_is_still_blocked_and_keeps_the_manager_usable() {
    let gate = Arc::new(ExitGate::default());
    let log = GateLog::default();
    let mut manager = SessionManager::default();
    manager
        .sessions
        .insert("slow".to_owned(), gated_session("slow", &gate, &log));
    manager.sessions.insert(
        "other".to_owned(),
        fake_session_with(
            FakeChild {
                exited: false,
                try_wait_fails: false,
            },
            None,
        ),
    );
    let manager = Arc::new(Mutex::new(manager));

    // Close runs on another thread, as the close command does. While the child
    // is still blocked, close must return and the manager must stay usable.
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    let closer = Arc::clone(&manager);
    std::thread::spawn(move || {
        let _ = done_tx.send(close_session(&closer, "slow"));
    });
    let closed = done_rx
        .recv_timeout(Duration::from_secs(1))
        .expect("close returned while the child was still blocked");
    closed.expect("close slow session");
    assert!(
        eventually(Duration::from_secs(5), || !logged(&log, "wait").is_empty()),
        "the reaper reached the child's blocking wait"
    );

    // The child is still alive and its wait is blocked: the manager must stay usable.
    let guard = manager
        .try_lock()
        .expect("the manager lock is free while the child is being reaped");
    guard
        .write("other", "echo hi\r")
        .expect("another session still accepts input");
    drop(guard);
    gate.open();
}

#[test]
fn reap_in_background_kills_then_waits_on_a_named_thread() {
    let gate = Arc::new(ExitGate::default());
    let log = GateLog::default();
    let mut manager = SessionManager::default();
    manager
        .sessions
        .insert("slow".to_owned(), gated_session("slow", &gate, &log));
    let pending = manager
        .close("slow")
        .expect("close slow session")
        .expect("removed session is handed back");
    pending.reap_in_background("slow");
    assert!(
        eventually(Duration::from_secs(5), || !logged(&log, "wait").is_empty()),
        "reaper reached wait"
    );
    gate.open();

    let kill = logged(&log, "kill");
    let wait = logged(&log, "wait");
    assert_eq!(kill.len(), 1, "{kill:?}");
    assert!(kill[0].contains("@pty-reap-slow"), "{kill:?}");
    assert!(wait[0].contains("@pty-reap-slow"), "{wait:?}");
    let all = log.lock().unwrap().clone();
    let kill_at = all.iter().position(|entry| entry.starts_with("kill"));
    let wait_at = all.iter().position(|entry| entry.starts_with("wait"));
    assert!(kill_at < wait_at, "kill must precede wait: {all:?}");
    assert!(manager.sessions.is_empty());
}

#[test]
fn close_of_an_unknown_id_hands_back_nothing_to_reap() {
    let mut manager = SessionManager::default();
    assert!(manager.close("ghost").expect("early close").is_none());
}

#[test]
fn close_all_kills_every_child_before_waiting_on_any() {
    let gate = Arc::new(ExitGate::default());
    let log = GateLog::default();
    let mut manager = SessionManager::default();
    for label in ["a", "b", "c"] {
        manager
            .sessions
            .insert(label.to_owned(), gated_session(label, &gate, &log));
    }

    let pending = manager.close_all();
    assert_eq!(pending.len(), 3);
    reap_all_bounded(pending, Duration::from_millis(200));

    assert!(manager.sessions.is_empty());
    let all = log.lock().unwrap().clone();
    let kills = logged(&log, "kill").len();
    assert_eq!(kills, 3, "{all:?}");
    let last_kill = all.iter().rposition(|entry| entry.starts_with("kill"));
    let first_other = all.iter().position(|entry| !entry.starts_with("kill"));
    assert!(
        last_kill < first_other,
        "every kill precedes any wait: {all:?}"
    );
}

#[test]
fn exit_reap_returns_within_its_bound_when_a_child_never_exits() {
    let gate = Arc::new(ExitGate::default());
    let log = GateLog::default();
    let mut manager = SessionManager::default();
    manager
        .sessions
        .insert("stuck".to_owned(), gated_session("stuck", &gate, &log));
    manager.sessions.insert(
        "fine".to_owned(),
        fake_session_with(
            FakeChild {
                exited: true,
                try_wait_fails: false,
            },
            None,
        ),
    );

    let started = Instant::now();
    let pending = manager.close_all();
    reap_all_on_exit(pending);
    let elapsed = started.elapsed();

    // The exit bound is 2 s; a blocking wait on the stuck child would hold for the gate's 10 s.
    assert!(elapsed < Duration::from_secs(4), "exit took {elapsed:?}");
    assert_eq!(logged(&log, "kill").len(), 1);
    gate.open();
}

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

#[cfg(windows)]
#[test]
fn close_session_kills_the_job_tree_started_from_the_terminal() {
    let mut tree = ProcessTree::start();
    let job = ProcessJob::for_session(Some(tree.shell_pid())).expect("shell gets a job");
    let session = fake_session_with_job(
        FakeChild {
            exited: false,
            try_wait_fails: false,
        },
        None,
        Some(job),
    );
    let mut manager = SessionManager::default();
    manager.sessions.insert("tree".to_owned(), session);
    let manager = Mutex::new(manager);
    assert!(
        tree.grandchild_started(Duration::from_secs(5)),
        "grandchild ping never started"
    );
    close_session(&manager, "tree").expect("close session");
    assert!(
        tree.all_gone(Duration::from_secs(5)),
        "shell or grandchild survived close_session"
    );
}

// Note: a portable-pty ConPTY smoke test (spawn `cmd /C echo`, read through
// the master) was attempted here and removed. In this headless environment,
// ConPTY children (cmd /C echo) never exit and the master pipe produces no
// output and never EOFs, so the smoke test could only time out. Session
// lifecycle paths that need a Tauri AppHandle are out of scope anyway; real
// PTY behavior is covered by the app's manual testing.


#[test]
fn session_env_carries_the_bridge_endpoint_and_the_session_id() {
    let env = session_env("abc-1", r"\\.\pipe\yerminal-bridge-alice-dev");
    assert!(env.contains(&(BRIDGE_ENV.to_owned(), r"\\.\pipe\yerminal-bridge-alice-dev".to_owned())));
    assert!(env.contains(&(SESSION_ID_ENV.to_owned(), "abc-1".to_owned())));
    assert!(env.contains(&("TERM".to_owned(), "xterm-256color".to_owned())));
}

#[test]
fn session_env_leaves_the_bridge_out_when_the_platform_has_no_endpoint() {
    let env = session_env("abc-1", "");
    assert!(env.iter().all(|(key, _)| key != BRIDGE_ENV));
    assert!(env.iter().any(|(key, _)| key == SESSION_ID_ENV));
}
