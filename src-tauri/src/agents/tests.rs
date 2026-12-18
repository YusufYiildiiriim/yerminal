//! Registry, service and watcher behavior over the fake host.

use std::time::{Duration, Instant};

use serde_json::json;

use super::fake::FakeHost;
use super::host::{AgentHost, ResolvedProfile};
use super::registry::{AgentStatus, Report, ReportStatus, MAX_PER_PARENT};
use super::service::{self, SpawnRequest, CLOSED_EVENT, PARENT_ENV, SPAWNED_EVENT, STATUS_EVENT};
use super::spawn::REPORT_NOTE;
use super::{watcher, AgentError};

const PARENT: &str = "term-parent";

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("test runtime").block_on(future)
}

fn host() -> FakeHost {
    let host = FakeHost::new();
    host.place(100, PARENT, "/work/repo");
    host
}

fn task(text: &str) -> SpawnRequest {
    SpawnRequest { task: text.into(), ..SpawnRequest::default() }
}

fn spawn(host: &FakeHost, text: &str) -> String {
    service::spawn(host, PARENT, task(text)).expect("spawn").id
}

fn done(summary: &str) -> Report {
    Report { status: ReportStatus::Done, summary: summary.into() }
}

#[test]
fn spawn_starts_the_profile_with_the_task_and_emits_the_event() {
    let host = host();
    let record = service::spawn(&host, PARENT, task("Fix the\nlogin \"bug\"")).unwrap();
    assert_eq!(record.parent, PARENT);
    assert_eq!(record.tool, "claude");
    assert_eq!(record.cwd, "/work/repo");
    assert_eq!(record.status, AgentStatus::Running);
    assert!(record.id.starts_with("agent-") && record.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let start = host.state().starts[0].clone();
    assert_eq!(start.id, record.id);
    assert_eq!(start.profile_id, "claude");
    assert_eq!(start.args, vec![format!("Fix the login 'bug' {REPORT_NOTE}")]);
    assert_eq!(start.env, vec![(PARENT_ENV.to_owned(), PARENT.to_owned())]);
    let events = host.events_named(SPAWNED_EVENT);
    assert_eq!(
        events,
        vec![json!({
            "id": record.id,
            "parentId": PARENT,
            "name": record.name,
            "profileId": "claude",
            "workingDirectory": "/work/repo",
        })]
    );
}

#[test]
fn spawn_resolves_the_folder_against_the_parent_folder() {
    let host = host();
    let relative = SpawnRequest { cwd: Some("sub".into()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, relative).unwrap().cwd, "/work/repo/sub");
    let absolute = std::env::temp_dir().to_string_lossy().into_owned();
    let request = SpawnRequest { cwd: Some(absolute.clone()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, request).unwrap().cwd, absolute.replace('\\', "/"));
    let missing = SpawnRequest { cwd: Some("missing".into()), ..task("t") };
    assert!(matches!(service::spawn(&host, PARENT, missing), Err(AgentError::BadRequest(_))));
}

#[test]
fn a_prompt_flag_passes_the_task_as_its_value_after_the_profile_arguments() {
    let host = host();
    host.state().profiles.push(ResolvedProfile {
        id: "flagged".into(),
        args: vec!["--model".into(), "x".into()],
        prompt_flag: Some("--prompt".into()),
        executable: "flagged.cmd".into(),
    });
    let request = SpawnRequest { tool: Some("flagged".into()), ..task("Fix \"it\" 100%") };
    service::spawn(&host, PARENT, request).expect("spawn");
    let start = host.state().starts[0].clone();
    assert_eq!(start.profile_id, "flagged");
    assert_eq!(start.args, vec!["--prompt".to_owned(), format!("Fix 'it' 100 percent {REPORT_NOTE}")]);
}

#[test]
fn spawn_rejects_unknown_profiles_empty_and_too_long_tasks() {
    let host = host();
    let unknown = SpawnRequest { tool: Some("nope".into()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, unknown), Err(AgentError::UnknownProfile("nope".into())));
    assert!(matches!(service::spawn(&host, PARENT, task(" \n ")), Err(AgentError::BadRequest(_))));
    let long = SpawnRequest { tool: Some("cmdtool".into()), ..task(&"word ".repeat(2_000)) };
    assert!(matches!(service::spawn(&host, PARENT, long), Err(AgentError::TaskTooLong(_))));
    let fits = SpawnRequest { tool: Some("claude".into()), ..task(&"word ".repeat(2_000)) };
    assert!(service::spawn(&host, PARENT, fits).is_ok());
    assert_eq!(host.registry().children(PARENT).len(), 1);
}

#[test]
fn a_failed_start_leaves_no_record() {
    let host = host();
    host.state().start_error = Some("no pty".into());
    assert!(matches!(service::spawn(&host, PARENT, task("t")), Err(AgentError::Internal(_))));
    assert!(host.registry().children(PARENT).is_empty());
    assert!(host.events_named(SPAWNED_EVENT).is_empty());
}

#[test]
fn a_sub_agent_cannot_spawn() {
    let host = host();
    let child = spawn(&host, "t");
    assert_eq!(service::spawn(&host, &child, task("t")), Err(AgentError::NestedNotAllowed));
}

#[test]
fn a_parent_runs_at_most_eight_sub_agents() {
    let host = host();
    let ids: Vec<String> = (0..MAX_PER_PARENT).map(|i| spawn(&host, &format!("task {i}"))).collect();
    assert_eq!(service::spawn(&host, PARENT, task("one more")), Err(AgentError::LimitReached));
    host.place(200, "term-other", "/other");
    assert!(service::spawn(&host, "term-other", task("t")).is_ok());
    host.registry().observe(&ids[0], false, false, None);
    assert!(service::spawn(&host, PARENT, task("one more")).is_ok());
}

#[test]
fn a_terminal_sees_only_its_own_sub_agents() {
    let host = host();
    let id = spawn(&host, "t");
    host.place(200, "term-other", "/other");
    assert_eq!(service::list(&host, "term-other"), json!({ "agents": [] }));
    assert_eq!(service::status(&host, "term-other", &id), Err(AgentError::NotFound));
    assert_eq!(service::read(&host, "term-other", &id, None), Err(AgentError::NotFound));
    assert_eq!(service::send(&host, "term-other", &id, "hi"), Err(AgentError::NotFound));
    let list = service::list(&host, PARENT);
    assert_eq!(list["agents"][0]["id"], json!(id));
    assert_eq!(list["agents"][0]["status"], "running");
    assert_eq!(list["agents"][0]["tool"], "claude");
}

#[test]
fn send_writes_the_text_then_enter_and_not_to_an_exited_agent() {
    let host = host();
    let id = spawn(&host, "t");
    service::send(&host, PARENT, &id, "go on").unwrap();
    assert_eq!(host.state().writes, vec![(id.clone(), "go on".to_owned()), (id.clone(), "\r".to_owned())]);
    host.set_running(&id, Some(false));
    assert_eq!(service::send(&host, PARENT, &id, "again"), Err(AgentError::NotFound));
}

#[test]
fn read_renders_the_screen_or_the_kept_text() {
    let host = host();
    let id = spawn(&host, "t");
    host.set_screen(&id, "one\r\ntwo\r\nthree", 20, 5);
    assert_eq!(service::read(&host, PARENT, &id, Some(2)).unwrap(), json!({ "text": "two\nthree" }));
    watcher::tick(&host);
    host.set_running(&id, None);
    host.state().screens.remove(&id);
    host.registry().observe(&id, false, false, Some("a\nb\nc".into()));
    assert_eq!(service::read(&host, PARENT, &id, Some(2)).unwrap(), json!({ "text": "b\nc" }));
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
    assert!(queued[0].contains(&id) && queued[0].contains("reported blocked"), "{queued:?}");
    assert!(queued[0].is_ascii());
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
    assert!(queued.len() == 1 && queued[0].contains("exited without a report"), "{queued:?}");
    // Exited agents are no longer watched.
    watcher::tick(&host);
    assert_eq!(host.events_named(STATUS_EVENT).len(), events.len());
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

#[test]
fn close_shuts_a_reported_sub_agent_and_drops_its_notice() {
    let host = host();
    let id = spawn(&host, "t");
    service::report(&host, &id, done("ok")).unwrap();
    assert_eq!(host.queued_for(PARENT).len(), 1);
    host.place(200, "term-other", "/other");
    assert_eq!(service::close(&host, "term-other", &id), Err(AgentError::NotFound));
    assert_eq!(service::close(&host, PARENT, "agent-unknown"), Err(AgentError::NotFound));
    assert_eq!(service::close(&host, PARENT, &id), Ok(json!({ "closed": true })));
    assert_eq!(host.state().closed, vec![id.clone()]);
    assert!(host.queued_for(PARENT).is_empty());
    assert!(host.registry().children(PARENT).is_empty());
    assert!(!host.registry().is_sub_agent(&id));
    assert_eq!(host.events_named(CLOSED_EVENT), vec![json!({ "id": id, "parentId": PARENT })]);
    // The closed terminal is no longer watched, so its exit queues no notice.
    watcher::tick(&host);
    assert!(host.queued_for(PARENT).is_empty());
    assert!(host.events_named(STATUS_EVENT).iter().all(|event| event["status"] != "exited"));
}

#[test]
fn close_wakes_a_wait_on_the_closed_sub_agent() {
    let host = host();
    let id = spawn(&host, "t");
    let closer = host.clone();
    let child = id.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        service::close(&closer, PARENT, &child).unwrap();
    });
    let started = Instant::now();
    let reply = block_on(service::wait(&host, PARENT, None, Duration::from_secs(30))).unwrap();
    thread.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(reply, json!({ "done": [], "running": [] }));
}

#[test]
fn a_failed_close_keeps_the_record_and_its_notice() {
    let host = host();
    let first = spawn(&host, "first");
    let id = spawn(&host, "t");
    let last = spawn(&host, "last");
    service::report(&host, &id, done("ok")).unwrap();
    assert_eq!(host.queued_for(PARENT).len(), 1);
    host.state().close_error = Some("manager gone".into());
    assert!(matches!(service::close(&host, PARENT, &id), Err(AgentError::Internal(_))));
    assert!(host.events_named(CLOSED_EVENT).is_empty());
    assert!(host.registry().is_sub_agent(&id));
    assert!(host.registry().owned(PARENT, &id).unwrap().report.is_some());
    let order: Vec<String> = host.registry().children(PARENT).into_iter().map(|a| a.id).collect();
    assert_eq!(order, vec![first, id.clone(), last]);
    let list = service::list(&host, PARENT);
    assert!(list["agents"].as_array().unwrap().iter().any(|a| a["id"] == json!(id)));
    // Still the parent's to manage: once the terminal can close, closing works.
    host.state().close_error = None;
    assert_eq!(service::close(&host, PARENT, &id), Ok(json!({ "closed": true })));
    assert!(!host.registry().is_sub_agent(&id));
}
