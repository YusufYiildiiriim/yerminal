//! News of agents opened further down the tree, for the terminal at the top.

use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::{block_on, chain, done, host, spawn, spawn_under, PARENT};
use crate::agents::fake::FakeHost;
use crate::agents::host::AgentHost;
use crate::agents::notices::{attach, pending};
use crate::agents::{service, watcher};

/// The news `terminal` gets with its next reply.
fn news(host: &FakeHost, terminal: &str) -> Value {
    attach(host, terminal, json!({}))
}

#[test]
fn the_top_terminal_hears_of_a_grandchild_once_and_the_opener_does_not() {
    let host = host();
    let ids = chain(&host, 3);
    assert_eq!(
        host.queued_for(PARENT),
        [
            format!("\"level 0\" opened sub-agent \"level 1\" ({}).", ids[1]),
            format!("\"level 1\" opened sub-agent \"level 2\" ({}).", ids[2]),
        ]
    );
    assert!(host.queued_for(&ids[0]).is_empty() && host.queued_for(&ids[1]).is_empty());
    assert_eq!(news(&host, &ids[0]), json!({}));
    assert_eq!(
        news(&host, PARENT),
        json!({ "new_descendants": [
            { "id": ids[1], "name": "level 1", "tool": "claude", "parent": ids[0], "depth": 2 },
            { "id": ids[2], "name": "level 2", "tool": "claude", "parent": ids[1], "depth": 3 },
        ] })
    );
    assert!(host.queued_for(PARENT).is_empty(), "told in the reply, so not typed as well");
    assert_eq!(news(&host, PARENT), json!({}));
}

#[test]
fn a_direct_or_failed_start_is_no_news() {
    let host = host();
    let id = spawn(&host, "t");
    host.place(300, &id, "/work/repo");
    assert!(host.queued_for(PARENT).is_empty());
    host.state().start_error = Some("no pty".into());
    assert!(service::spawn(&host, &id, super::task("nested")).is_err());
    assert!(host.queued_for(PARENT).is_empty());
    assert_eq!(news(&host, PARENT), json!({}));
}

#[test]
fn a_typed_line_is_not_repeated_in_a_reply() {
    let host = host();
    let ids = chain(&host, 2);
    host.type_queued(PARENT);
    let next = spawn_under(&host, &ids[0], "next");
    let told = news(&host, PARENT);
    assert_eq!(told["new_descendants"].as_array().unwrap().len(), 1, "{told}");
    assert_eq!(told["new_descendants"][0]["id"], json!(next));
}

#[test]
fn a_closed_descendant_is_no_longer_news() {
    let host = host();
    let ids = chain(&host, 2);
    service::close(&host, &ids[0], &ids[1]).unwrap();
    assert!(host.queued_for(PARENT).is_empty());
    assert_eq!(news(&host, PARENT), json!({}));
}

#[test]
fn news_and_the_report_of_a_descendant_are_separate_lines() {
    let host = host();
    let ids = chain(&host, 2);
    service::report_to(&host, &ids[1], done("ok"), Some(PARENT)).unwrap();
    assert_eq!(host.queued_for(PARENT).len(), 2);
    news(&host, PARENT);
    assert_eq!(host.queued_for(PARENT), [format!("level 1 finished. Read its report with agent_status ({}).", ids[1])]);
}

#[test]
fn a_waiting_top_terminal_returns_when_a_grandchild_opens() {
    let host = host();
    let id = spawn(&host, "t");
    host.place(300, &id, "/work/repo");
    let opener = host.clone();
    let parent = id.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        spawn_under(&opener, &parent, "nested")
    });
    let started = Instant::now();
    let reply = block_on(service::wait(&host, PARENT, None, Duration::from_secs(30))).unwrap();
    let nested = thread.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(reply["done"], json!([]));
    assert_eq!(reply["running"][0]["id"], json!(id));
    assert_eq!(attach(&host, PARENT, reply)["new_descendants"][0]["id"], json!(nested));
    // Told now, so the next wait waits again.
    let started = Instant::now();
    block_on(service::wait(&host, PARENT, None, Duration::from_millis(80))).unwrap();
    assert!(started.elapsed() >= Duration::from_millis(80));
}

#[test]
fn a_typed_line_does_not_end_the_next_wait() {
    let host = host();
    chain(&host, 2);
    assert!(pending(&host, PARENT));
    host.type_queued(PARENT);
    assert!(!pending(&host, PARENT));
    assert!(host.registry().descendants(PARENT).len() == 2);
}

#[test]
fn a_parent_hears_once_that_a_sub_agent_waits_for_a_confirmation() {
    let host = host();
    let id = spawn(&host, "t");
    host.set_confirming(&id, true);
    watcher::tick(&host);
    assert_eq!(service::status(&host, PARENT, &id).unwrap()["status"], "waiting");
    let line = format!(
        "t waits for a confirmation in its terminal that only the user can give. See it with agent_read ({id})."
    );
    assert_eq!(host.queued_for(PARENT), [line]);
    assert!(pending(&host, PARENT));
    assert_eq!(news(&host, "term-other"), json!({}));
    assert_eq!(news(&host, PARENT), json!({ "needs_confirmation": [{ "id": id, "name": "t" }] }));
    assert!(host.queued_for(PARENT).is_empty() && !pending(&host, PARENT));
    watcher::tick(&host);
    assert_eq!(news(&host, PARENT), json!({}), "the same confirmation is told once");
    host.set_confirming(&id, false);
    watcher::tick(&host);
    host.set_confirming(&id, true);
    watcher::tick(&host);
    assert_eq!(host.queued_for(PARENT).len(), 1, "a new confirmation");
}

#[test]
fn an_answered_or_closed_confirmation_is_no_news() {
    let host = host();
    let (a, b) = (spawn(&host, "a"), spawn(&host, "b"));
    host.set_confirming(&a, true);
    host.set_confirming(&b, true);
    watcher::tick(&host);
    assert_eq!(host.queued_for(PARENT).len(), 2);
    host.set_confirming(&a, false);
    watcher::tick(&host);
    service::close(&host, PARENT, &b).unwrap();
    assert!(host.queued_for(PARENT).is_empty());
    assert_eq!(news(&host, PARENT), json!({}));
}

#[test]
fn a_confirmation_ends_the_wait_of_the_parent() {
    let host = host();
    let id = spawn(&host, "t");
    let other = host.clone();
    let child = id.clone();
    let thread = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        other.set_confirming(&child, true);
        watcher::tick(&other);
    });
    let started = Instant::now();
    let reply = block_on(service::wait(&host, PARENT, None, Duration::from_secs(30))).unwrap();
    thread.join().unwrap();
    assert!(started.elapsed() < Duration::from_secs(10));
    assert_eq!(attach(&host, PARENT, reply)["needs_confirmation"][0]["id"], json!(id));
}
