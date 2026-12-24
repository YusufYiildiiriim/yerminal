//! Closing sub-agents, with and without cascade.

use std::time::{Duration, Instant};

use serde_json::json;

use super::{block_on, chain, done, host, spawn, spawn_under, PARENT};
use crate::agents::host::AgentHost;
use crate::agents::registry::Limits;
use crate::agents::service::{self, CLOSED_EVENT, STATUS_EVENT};
use crate::agents::{notices, watcher, AgentError};

#[test]
fn cascade_close_removes_the_subtree_keeps_the_text_and_wakes_waiters() {
    let host = host();
    let ids = chain(&host, 3);
    let side = spawn_under(&host, &ids[0], "side");
    notices::attach(&host, PARENT, json!({}));
    host.set_screen(&ids[2], "deep words", 20, 3);
    host.registry().observe(&side, false, false, Some("side words".into()));
    let closer = host.clone();
    let target = ids[0].clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        service::close(&closer, PARENT, &target).unwrap()
    });
    let started = Instant::now();
    let waited = block_on(service::wait(&host, PARENT, Some(vec![ids[2].clone()]), Duration::from_secs(30))).unwrap();
    let reply = thread.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(waited, json!({ "done": [], "running": [] }));
    let closed = host.state().closed.clone();
    assert_eq!(closed.len(), 4);
    assert_eq!(closed.last(), Some(&ids[0]));
    let at = |id: &String| closed.iter().position(|c| c == id).unwrap();
    assert!(at(&ids[2]) < at(&ids[1]) && at(&ids[1]) < at(&ids[0]) && at(&side) < at(&ids[0]));
    assert!(host.registry().descendants(PARENT).is_empty());
    let below = reply["agents"].as_array().unwrap();
    assert_eq!(below.len(), 3);
    let text_of = |id: &str| below.iter().find(|a| a["id"] == json!(id)).unwrap()["final_text"].clone();
    assert_eq!(text_of(&ids[2]), json!("deep words"));
    assert_eq!(text_of(&side), json!("side words"));
    assert_eq!(host.events_named(CLOSED_EVENT).len(), 4);
}

#[test]
fn closing_without_cascade_moves_the_children_up() {
    let host = host();
    host.state().limits = Limits { close_cascade: false, ..Limits::default() };
    let ids = chain(&host, 3);
    assert_eq!(service::close(&host, PARENT, &ids[0]), Ok(json!({ "closed": true })));
    assert_eq!(host.state().closed, vec![ids[0].clone()]);
    let registry = host.registry();
    assert_eq!(registry.owned(PARENT, &ids[1]).unwrap().parent, PARENT);
    assert_eq!(registry.depth_of(&ids[1]), 1);
    assert_eq!(registry.depth_of(&ids[2]), 2);
    // A failed close puts the children back under the agent.
    host.state().close_error = Some("gone".into());
    assert!(matches!(service::close(&host, PARENT, &ids[1]), Err(AgentError::Internal(_))));
    assert_eq!(registry.owned(PARENT, &ids[2]).unwrap().parent, ids[1]);
}

#[test]
fn a_failed_cascade_close_restores_what_was_not_closed() {
    let host = host();
    let ids = chain(&host, 2);
    host.state().close_error = Some("gone".into());
    assert!(matches!(service::close(&host, PARENT, &ids[0]), Err(AgentError::Internal(_))));
    let order: Vec<String> = host.registry().descendants(PARENT).into_iter().map(|a| a.id).collect();
    assert_eq!(order, ids);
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
