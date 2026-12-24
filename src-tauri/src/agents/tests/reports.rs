//! Reports, waiting for them and the status watcher.

use std::time::{Duration, Instant};

use serde_json::json;

use super::{block_on, chain, done, host, spawn, spawn_under, PARENT};
use crate::agents::host::AgentHost;
use crate::agents::registry::{AgentStatus, Report, ReportStatus};
use crate::agents::service::{self, STATUS_EVENT};
use crate::agents::{notices, watcher, AgentError};

#[test]
fn a_report_goes_to_the_parent_or_a_named_ancestor() {
    let host = host();
    let ids = chain(&host, 2);
    notices::attach(&host, PARENT, json!({}));
    service::report(&host, &ids[1], done("to parent")).unwrap();
    assert_eq!(host.queued_for(&ids[0]).len(), 1);
    assert!(host.queued_for(PARENT).is_empty());
    service::report_to(&host, &ids[1], done("to root"), Some(PARENT)).unwrap();
    assert_eq!(host.queued_for(PARENT).len(), 1);
    service::report_to(&host, &ids[1], done("again"), Some(&ids[0])).unwrap();
    let sibling = spawn_under(&host, PARENT, "sibling");
    let bad = service::report_to(&host, &ids[1], done("x"), Some(&sibling));
    assert!(matches!(bad, Err(AgentError::BadRequest(_))), "{bad:?}");
    let down = service::report_to(&host, &ids[0], done("x"), Some(&ids[1]));
    assert!(matches!(down, Err(AgentError::BadRequest(_))), "{down:?}");
    let itself = service::report_to(&host, &ids[1], done("x"), Some(&ids[1]));
    assert!(matches!(itself, Err(AgentError::BadRequest(_))), "{itself:?}");
}

#[test]
fn a_report_is_stored_announced_and_queued_for_the_parent() {
    let host = host();
    let id = spawn(&host, "t");
    host.place(300, &id, "/work/repo");
    service::report(&host, &id, done("all green")).unwrap();
    let status = service::status(&host, PARENT, &id).unwrap();
    assert_eq!(status["status"], "reported");
    assert_eq!(status["report"], json!({ "status": "done", "summary": "all green" }));
    let events = host.events_named(STATUS_EVENT);
    assert_eq!(events.last().unwrap()["report"]["summary"], "all green");
    // Reading the report withdrew the notice; a new report queues it again.
    assert!(host.queued_for(PARENT).is_empty());
    service::report(&host, &id, Report { status: ReportStatus::Blocked, summary: "need a key".into() }).unwrap();
    let queued = host.queued_for(PARENT);
    assert_eq!(queued.len(), 1);
    assert!(queued[0] == format!("t is blocked. Read its report with agent_status ({id})."), "{queued:?}");
}

#[test]
fn only_a_sub_agent_reports_and_the_summary_is_bounded() {
    let host = host();
    let id = spawn(&host, "t");
    assert_eq!(service::report(&host, PARENT, done("x")), Err(AgentError::NotASubAgent));
    let long = "x".repeat(service::MAX_SUMMARY_CHARS + 1);
    assert!(matches!(service::report(&host, &id, done(&long)), Err(AgentError::BadRequest(_))));
    assert!(service::report(&host, &id, done(&"x".repeat(service::MAX_SUMMARY_CHARS))).is_ok());
}

#[test]
fn wait_wakes_when_a_report_arrives() {
    let host = host();
    let id = spawn(&host, "t");
    let other = spawn(&host, "u");
    let reporter = host.clone();
    let child = id.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        service::report(&reporter, &child, done("ok")).unwrap();
    });
    let started = Instant::now();
    let result = block_on(service::wait(&host, PARENT, None, Duration::from_secs(20))).unwrap();
    thread.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(result["done"][0]["id"], json!(id));
    assert_eq!(result["done"][0]["report"]["summary"], "ok");
    assert_eq!(result["running"][0]["id"], json!(other));
}

#[test]
fn wait_wakes_when_a_watched_agent_exits() {
    let host = host();
    let id = spawn(&host, "t");
    let registry = host.registry();
    let child = id.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        registry.observe(&child, false, false, None);
    });
    let result = block_on(service::wait(&host, PARENT, Some(vec![id.clone()]), Duration::from_secs(20))).unwrap();
    thread.join().unwrap();
    assert_eq!(result["done"][0]["status"], "exited");
}

#[test]
fn wait_times_out_returns_at_once_and_checks_ids() {
    let host = host();
    let id = spawn(&host, "t");
    let result = block_on(service::wait(&host, PARENT, None, Duration::from_millis(50))).unwrap();
    assert_eq!(result["done"], json!([]));
    assert_eq!(result["running"][0]["id"], json!(id));
    host.place(300, &id, "/work/repo");
    service::report(&host, &id, done("ok")).unwrap();
    let started = Instant::now();
    let result = block_on(service::wait(&host, PARENT, None, Duration::from_secs(20))).unwrap();
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(result["done"][0]["id"], json!(id));
    let unknown = block_on(service::wait(&host, PARENT, Some(vec!["agent-x".into()]), Duration::from_millis(10)));
    assert_eq!(unknown, Err(AgentError::NotFound));
}

#[test]
fn the_watcher_follows_waiting_and_exit() {
    let host = host();
    let id = spawn(&host, "t");
    watcher::tick(&host);
    assert!(host.events_named(STATUS_EVENT).is_empty());
    host.set_waiting(&id, true);
    watcher::tick(&host);
    assert_eq!(host.events_named(STATUS_EVENT), vec![json!({ "id": id, "status": "waiting" })]);
    host.set_waiting(&id, false);
    host.set_running(&id, Some(false));
    host.set_screen(&id, "last words", 20, 3);
    watcher::tick(&host);
    let events = host.events_named(STATUS_EVENT);
    assert_eq!(events.last().unwrap(), &json!({ "id": id, "status": "exited" }));
    let record = host.registry().owned(PARENT, &id).unwrap();
    assert_eq!(record.final_text.as_deref(), Some("last words"));
    let queued = host.queued_for(PARENT);
    assert!(queued == [format!("t closed without a report. Read its screen with agent_read ({id}).")], "{queued:?}");
    service::status(&host, PARENT, &id).unwrap();
    assert!(host.queued_for(PARENT).is_empty(), "the parent saw the exit");
    // Exited agents are no longer watched.
    watcher::tick(&host);
    assert_eq!(host.events_named(STATUS_EVENT).len(), events.len());
}

#[test]
fn the_line_says_how_the_sub_agent_ended() {
    let host = host();
    let id = spawn(&host, "t");
    for (status, outcome) in
        [(ReportStatus::Done, "finished"), (ReportStatus::Blocked, "is blocked"), (ReportStatus::Failed, "could not finish")]
    {
        service::report(&host, &id, Report { status, summary: "s".into() }).unwrap();
        assert_eq!(
            host.queued_for(PARENT),
            [format!("t {outcome}. Read its report with agent_status ({id}).")]
        );
    }
}

/// A waiter reads the result the moment it is recorded; a line queued after that would be stale.
#[test]
fn the_notice_is_queued_before_the_result_can_be_read() {
    let host = host();
    let reported = spawn(&host, "t");
    let exited = spawn(&host, "u");
    service::report(&host, &reported, done("ok")).unwrap();
    host.set_running(&exited, Some(false));
    watcher::tick(&host);
    assert_eq!(host.queued_for(PARENT).len(), 2);
    assert_eq!(host.state().queued_late, Vec::<String>::new());
    let result = block_on(service::wait(&host, PARENT, None, Duration::from_secs(20))).unwrap();
    assert_eq!(result["done"].as_array().unwrap().len(), 2);
    assert!(host.queued_for(PARENT).is_empty());
}

#[test]
fn an_exit_after_a_report_queues_no_exit_notice() {
    let host = host();
    let id = spawn(&host, "t");
    service::report(&host, &id, done("ok")).unwrap();
    service::status(&host, PARENT, &id).unwrap();
    host.set_running(&id, None);
    watcher::tick(&host);
    assert!(host.queued_for(PARENT).is_empty());
    let record = host.registry().owned(PARENT, &id).unwrap();
    assert_eq!(record.status, AgentStatus::Exited);
    assert!(record.report.is_some());
}
