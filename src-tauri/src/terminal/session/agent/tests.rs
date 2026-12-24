//! Lines the app types for an agent: only while its program runs.

use std::sync::{Arc, Mutex};

use super::*;
use crate::terminal::attention::SessionAttention;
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

const MENU: &str = "Trust this folder?\r\n\r\n> Yes\r\n  No\r\n\r\nenter to confirm";

/// An agent profile session `s1` that printed `screen`.
fn program(screen: &str) -> (SessionManager, Written) {
    let (mut manager, written) = shell(false);
    let mut session = manager.sessions.remove("s1").unwrap();
    Arc::get_mut(&mut session).unwrap().attention = Arc::new(SessionAttention::new(true));
    manager.sessions.insert("s1".into(), session);
    show(&manager, screen);
    (manager, written)
}

fn show(manager: &SessionManager, text: &str) {
    let session = &manager.sessions["s1"];
    session.output.push(text.to_owned());
    session.attention.observe_output("s1", text);
}

fn check_menus(manager: &SessionManager) {
    for input in manager.menu_checks(Instant::now()) {
        input.check_menu();
    }
}

#[test]
fn a_started_program_that_asks_first_waits_and_gets_no_line() {
    let (manager, written) = program(MENU);
    assert!(!manager.is_waiting("s1"));
    check_menus(&manager);
    assert!(manager.is_waiting("s1") && manager.is_confirming("s1"));
    assert_eq!(manager.input("s1").unwrap().write_line("go"), Err(LineError::Confirming));
    assert_eq!(text(&written), "");
    show(&manager, "\x1b[2J\x1b[Hready");
    check_menus(&manager);
    assert!(!manager.is_waiting("s1") && !manager.is_confirming("s1"));
}

#[test]
fn a_menu_the_monitor_did_not_see_yet_gets_no_line_either() {
    let (manager, written) = program("");
    manager.sessions["s1"].attention.mark_started();
    queue_for_waiting(&manager);
    show(&manager, MENU);
    deliver(&manager);
    assert_eq!(text(&written), "");
    assert!(manager.is_confirming("s1") && !manager.line_typed("s1", "a1"));
}

/// An idle agent whose screen shows `screen`, with a line queued after the user typed `keys`.
fn typed_before_a_line(screen: &str, keys: &[&str]) -> (SessionManager, Written) {
    let (manager, written) = program("");
    let attention = &manager.sessions["s1"].attention;
    attention.mark_started();
    keys.iter().for_each(|key| attention.observe_input(key));
    show(&manager, screen);
    queue_for_waiting(&manager);
    (manager, written)
}

/// Looks at the screens `seconds` after the last key, twice, and delivers.
fn deliver_after(manager: &SessionManager, seconds: u64) {
    assert!(manager.draft_checks(Instant::now()).is_empty(), "the user may still be typing");
    for second in [seconds, seconds + 1] {
        assert_eq!(manager.draft_checks(Instant::now() + Duration::from_secs(second)).len(), 1);
        manager.input("s1").unwrap().check_draft();
    }
    deliver(manager);
}

const BOX: &str = "\x1b[2J\x1b[Hdone\r\n────────────\r\n❯ TEXT\r\n────────────\r\n  auto";

#[test]
fn a_key_that_answered_an_unnoticed_menu_does_not_hold_a_line_back() {
    let (manager, written) = typed_before_a_line(&BOX.replace("TEXT", ""), &["1"]);
    deliver_after(&manager, 3);
    assert_eq!(text(&written), "Sub-agent done.\r");
}

#[test]
fn text_the_user_deleted_does_not_hold_a_line_back() {
    let (manager, written) = typed_before_a_line(&BOX.replace("TEXT", ""), &["h", "i", "\x1b", "\x1b"]);
    deliver_after(&manager, 3);
    assert_eq!(text(&written), "Sub-agent done.\r");
}

#[test]
fn text_still_in_the_box_holds_a_line_back() {
    let (manager, written) = typed_before_a_line(&BOX.replace("TEXT", "hi"), &["h", "i"]);
    assert!(!manager.draft_checks(Instant::now() + Duration::from_secs(3)).is_empty());
    manager.input("s1").unwrap().check_draft();
    manager.input("s1").unwrap().check_draft();
    deliver(&manager);
    assert_eq!(text(&written), "");
}

#[test]
fn a_line_for_a_starting_program_waits_for_its_first_screen() {
    let (manager, written) = program("loading");
    let input = manager.input("s1").unwrap();
    let typing = std::thread::spawn(move || input.write_line("go"));
    std::thread::sleep(Duration::from_millis(400));
    show(&manager, MENU);
    assert_eq!(typing.join().unwrap(), Err(LineError::Confirming));
    assert_eq!(text(&written), "");
}

#[test]
fn a_program_that_called_the_app_gets_a_line_at_once() {
    let (manager, written) = program("ready");
    manager.remember_agent("s1", &[]);
    let started = Instant::now();
    manager.input("s1").unwrap().write_line("go").unwrap();
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(text(&written), "go\r");
}

#[test]
fn control_characters_in_a_line_do_not_act_as_keys() {
    let (manager, written) = program("");
    manager.sessions["s1"].attention.mark_started();
    let sent = "Do this:\r\n\r\n  1. read\n\t2. stop\x1b[201~\x03 now\u{9b}A\r";
    manager.input("s1").unwrap().write_line(sent).unwrap();
    assert_eq!(text(&written), "Do this: 1. read 2. stop [201~ now A\r");
}
