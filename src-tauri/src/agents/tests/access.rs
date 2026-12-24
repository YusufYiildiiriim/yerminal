//! Who may see and drive which sub-agent: list, status, read, send and wait over the tree.

use std::time::Duration;

use serde_json::json;

use super::{block_on, chain, host, spawn, spawn_under, PARENT};
use crate::agents::host::AgentHost;
use crate::agents::service;
use crate::agents::{watcher, AgentError};
use crate::terminal::LineError;

#[test]
fn an_ancestor_controls_every_descendant_but_not_the_other_way() {
    let host = host();
    let ids = chain(&host, 2);
    let (child, grandchild) = (&ids[0], &ids[1]);
    let sibling = spawn_under(&host, PARENT, "sibling");
    service::send(&host, PARENT, grandchild, "hello").unwrap();
    assert!(host.state().writes.contains(&(grandchild.clone(), "hello".to_owned())));
    host.set_screen(grandchild, "deep text", 20, 3);
    assert_eq!(service::read(&host, PARENT, grandchild, Some(1)).unwrap(), json!({ "text": "deep text" }));
    let status = service::status(&host, PARENT, grandchild).unwrap();
    assert_eq!((status["depth"].clone(), status["parent"].clone()), (json!(2), json!(child)));
    assert_eq!(service::status(&host, PARENT, child).unwrap()["depth"], json!(1));
    // Siblings and descendants cannot address each other or an ancestor.
    assert_eq!(service::status(&host, &sibling, grandchild), Err(AgentError::NotFound));
    assert_eq!(service::send(&host, &sibling, grandchild, "x"), Err(AgentError::NotFound));
    assert_eq!(service::read(&host, grandchild, child, None), Err(AgentError::NotFound));
    assert_eq!(service::status(&host, child, child), Err(AgentError::NotFound));
    assert_eq!(service::close(&host, child, PARENT), Err(AgentError::NotFound));
}

#[test]
fn list_has_every_descendant_by_default_and_the_direct_ones_on_request() {
    let host = host();
    let ids = chain(&host, 3);
    let direct = service::list_with(&host, PARENT, false);
    assert_eq!(direct["agents"].as_array().unwrap().len(), 1);
    let all = service::list(&host, PARENT);
    let listed: Vec<String> = all["agents"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap().to_owned()).collect();
    assert_eq!(listed, ids);
    assert_eq!(service::list_with(&host, &ids[0], false)["agents"].as_array().unwrap().len(), 1);
    // A sub-agent sees only what is below it.
    assert_eq!(service::list(&host, &ids[1])["agents"].as_array().unwrap().len(), 1);
    assert_eq!(service::list(&host, &ids[1])["agents"][0]["id"], json!(ids[2]));
    assert_eq!(service::list(&host, &ids[2]), json!({ "agents": [] }));
}

#[test]
fn wait_accepts_a_grandchild() {
    let host = host();
    let ids = chain(&host, 2);
    host.registry().observe(&ids[1], false, false, None);
    let reply = block_on(service::wait(&host, PARENT, Some(vec![ids[1].clone()]), Duration::from_millis(50))).unwrap();
    assert_eq!(reply["done"][0]["id"], json!(ids[1]));
    let other = block_on(service::wait(&host, &ids[1], Some(vec![ids[0].clone()]), Duration::from_millis(10)));
    assert_eq!(other, Err(AgentError::NotFound));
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
fn send_types_one_line_and_not_to_an_exited_agent() {
    let host = host();
    let id = spawn(&host, "t");
    service::send(&host, PARENT, &id, "go on").unwrap();
    assert_eq!(host.state().writes, vec![(id.clone(), "go on".to_owned())]);
    host.set_running(&id, Some(false));
    assert_eq!(service::send(&host, PARENT, &id, "again"), Err(AgentError::AgentEnded));
}

#[test]
fn send_reports_a_program_that_ended_right_before_the_line_was_typed() {
    let host = host();
    let id = spawn(&host, "t");
    host.state().line_error = Some(LineError::NotRunning);
    assert_eq!(service::send(&host, PARENT, &id, "go on"), Err(AgentError::AgentEnded));
    host.state().line_error = Some(LineError::Failed("queue full".into()));
    assert_eq!(service::send(&host, PARENT, &id, "go on"), Err(AgentError::Internal("queue full".into())));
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
fn send_to_a_menu_is_refused() {
    let host = host();
    let id = spawn(&host, "t");
    host.state().line_error = Some(LineError::Confirming);
    assert_eq!(service::send(&host, PARENT, &id, "go on"), Err(AgentError::NeedsConfirmation));
}
