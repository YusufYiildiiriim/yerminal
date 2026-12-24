//! Lines the app types for an agent: only while its program runs.

use std::sync::{Arc, Mutex};

use super::*;
use crate::terminal::test_support::{fake_session_with, FakeChild, RecordingWriter};

type Written = Arc<Mutex<Vec<u8>>>;

/// A shell session (no agent profile) `s1` whose writes are recorded.
fn shell(exited: bool) -> (SessionManager, Written) {
    let written = Written::default();
    let writer = RecordingWriter { written: Arc::clone(&written) };
    let session = fake_session_with(FakeChild { exited, try_wait_fails: false }, Some(Box::new(writer)));
    let mut manager = SessionManager::default();
    manager.sessions.insert("s1".into(), session);
    (manager, written)
}

/// This test process, as the agent that runs in the session.
fn live_agent() -> AgentProcess {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    let pid = Pid::from(std::process::id() as usize);
    let mut system = System::new().unwrap();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, ProcessRefreshKind::nothing());
    AgentProcess { pid: std::process::id(), start_time: system.process(pid).unwrap().start_time() }
}

fn text(written: &Written) -> String {
    String::from_utf8(written.lock().unwrap().clone()).unwrap()
}

/// Queues a line for `s1` and makes its program wait for input.
fn queue_for_waiting(manager: &SessionManager) {
    assert!(manager.queue_line("s1", "a1", "Sub-agent done."));
    manager.sessions["s1"].attention.observe_output("s1", "\x1b]9;ready\x07");
    assert!(manager.is_waiting("s1"));
}

fn deliver(manager: &SessionManager) {
    for input in manager.deliverable() {
        input.deliver_queued();
    }
}

#[test]
fn a_shell_without_a_known_agent_gets_no_line() {
    let (manager, written) = shell(false);
    assert_eq!(manager.input("s1").unwrap().write_line("rm x"), Err(LineError::NotRunning));
    queue_for_waiting(&manager);
    deliver(&manager);
    assert_eq!(text(&written), "");
    assert!(!manager.line_typed("s1", "a1"), "the line stays queued");
}

#[test]
fn a_line_for_an_ended_agent_waits_for_the_next_agent() {
    let (manager, written) = shell(false);
    manager.remember_agent("s1", &[AgentProcess { pid: std::process::id(), start_time: 1 }]);
    queue_for_waiting(&manager);
    deliver(&manager);
    assert_eq!(text(&written), "");
    assert_eq!(manager.deliverable().len(), 1);
    manager.remember_agent("s1", &[live_agent()]);
    deliver(&manager);
    assert_eq!(text(&written), "Sub-agent done.\r");
    assert!(manager.line_typed("s1", "a1"));
    assert!(manager.deliverable().is_empty());
}

#[test]
fn a_session_whose_root_ended_gets_no_line() {
    let (manager, written) = shell(true);
    manager.remember_agent("s1", &[live_agent()]);
    assert_eq!(manager.input("s1").unwrap().write_line("x"), Err(LineError::NotRunning));
    assert_eq!(text(&written), "");
}

#[test]
fn what_the_user_types_is_never_held_back() {
    let (manager, written) = shell(false);
    manager.input("s1").unwrap().write("dir\r").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while text(&written) != "dir\r" {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(5));
    }
}
