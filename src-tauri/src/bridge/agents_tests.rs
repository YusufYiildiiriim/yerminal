//! The sub-agent methods through the bridge's own request handler (no sockets).

use std::time::Duration;

use serde_json::{json, Value};

use super::server::{handle_line_from, Shared};
use super::{agents, MethodRegistry, PROTOCOL_VERSION};
use crate::agents::fake::FakeHost;
use crate::agents::host::AgentHost;
use crate::agents::service::{CLOSED_EVENT, SPAWNED_EVENT, STATUS_EVENT};

const PARENT_PID: u32 = 100;
const PARENT: &str = "term-parent";

struct Rig {
    host: FakeHost,
    shared: Shared<FakeHost>,
    client: Option<String>,
    next_id: u64,
}

impl Rig {
    async fn new() -> Self {
        let mut registry = MethodRegistry::new();
        agents::register(&mut registry);
        let host = FakeHost::new();
        host.place(PARENT_PID, PARENT, "/work/repo");
        let shared = Shared { registry, ctx: host.clone(), app_version: "9.9.9".into() };
        let mut rig = Self { host, shared, client: None, next_id: 1 };
        let hello = rig
            .call_from(None, "hello", json!({ "protocol": PROTOCOL_VERSION, "client": "t", "client_version": "1" }))
            .await;
        assert!(hello.get("result").is_some(), "{hello}");
        rig
    }

    async fn call_from(&mut self, pid: Option<u32>, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        let line = json!({ "id": id, "method": method, "params": params }).to_string();
        let (reply, _) = handle_line_from(line.as_bytes(), &mut self.client, &self.shared, pid).await;
        serde_json::to_value(reply).unwrap()
    }

    async fn call(&mut self, method: &str, params: Value) -> Value {
        self.call_from(Some(PARENT_PID), method, params).await
    }

    /// Spawns a sub-agent and gives its terminal the client process `pid`.
    async fn spawn(&mut self, pid: u32) -> String {
        let reply = self.call("agent_spawn", json!({ "task": "do it" })).await;
        let id = reply["result"]["id"].as_str().unwrap_or_else(|| panic!("{reply}")).to_owned();
        self.host.place(pid, &id, "/work/repo");
        id
    }
}

fn code(reply: &Value) -> &str {
    reply["error"]["code"].as_str().unwrap_or_else(|| panic!("no error in {reply}"))
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("test runtime").block_on(future)
}

#[test]
fn hello_lists_the_agent_methods() {
    block_on(async {
        let rig = Rig::new().await;
        let names = rig.shared.registry.names();
        for name in
            ["agent_spawn", "agent_list", "agent_status", "agent_read", "agent_send", "agent_wait", "agent_close", "agent_report"]
        {
            assert!(names.contains(&name), "{name} missing in {names:?}");
        }
    })
}

#[test]
fn a_caller_outside_every_terminal_is_refused() {
    block_on(async {
        let mut rig = Rig::new().await;
        let reply = rig.call_from(None, "agent_list", json!({})).await;
        assert_eq!(code(&reply), "not_in_terminal");
        let reply = rig.call_from(Some(999), "agent_spawn", json!({ "task": "t" })).await;
        assert_eq!(code(&reply), "not_in_terminal");
        assert!(rig.host.state().starts.is_empty());
    })
}

#[test]
fn spawn_answers_id_name_and_folder_and_emits_the_event() {
    block_on(async {
        let mut rig = Rig::new().await;
        let reply = rig.call("agent_spawn", json!({ "task": "Write the tests", "name": "Tests", "cwd": "sub" })).await;
        let result = &reply["result"];
        assert_eq!(result["name"], "Tests", "{reply}");
        assert_eq!(result["cwd"], "/work/repo/sub");
        let id = result["id"].as_str().unwrap();
        let events = rig.host.events_named(SPAWNED_EVENT);
        assert_eq!(events[0]["id"], id);
        assert_eq!(events[0]["parentId"], PARENT);
        assert_eq!(events[0]["profileId"], "claude");
        let list = rig.call("agent_list", json!({})).await;
        assert_eq!(list["result"]["agents"][0]["id"], id);
        assert_eq!(list["result"]["agents"][0]["status"], "running");
        assert!(list["result"]["agents"][0]["started_at"].as_u64().unwrap() > 0);
    })
}

#[test]
fn spawn_errors_carry_their_codes() {
    block_on(async {
        let mut rig = Rig::new().await;
        let reply = rig.call("agent_spawn", json!({ "task": "t", "tool": "nope" })).await;
        assert_eq!(code(&reply), "unknown_profile");
        let long = "word ".repeat(2_000);
        let reply = rig.call("agent_spawn", json!({ "task": long, "tool": "cmdtool" })).await;
        assert_eq!(code(&reply), "task_too_long");
        let reply = rig.call("agent_spawn", json!({ "task": "t", "extra": 1 })).await;
        assert_eq!(code(&reply), "bad_request");
        let child = rig.spawn(300).await;
        for _ in 1..crate::agents::registry::Limits::default().max_live_per_parent {
            rig.spawn(301).await;
        }
        let reply = rig.call("agent_spawn", json!({ "task": "t" })).await;
        assert_eq!(code(&reply), "limit_reached");
        assert!(!child.is_empty());
    })
}

#[test]
fn status_read_and_send_reach_only_own_sub_agents() {
    block_on(async {
        let mut rig = Rig::new().await;
        let id = rig.spawn(300).await;
        rig.host.place(200, "term-other", "/other");
        for (method, params) in [
            ("agent_status", json!({ "id": id })),
            ("agent_read", json!({ "id": id })),
            ("agent_send", json!({ "id": id, "text": "hi" })),
            ("agent_wait", json!({ "ids": [id], "timeout_ms": 10 })),
        ] {
            let reply = rig.call_from(Some(200), method, params).await;
            assert_eq!(code(&reply), "not_found", "{method}");
        }
        rig.host.set_screen(&id, "hello\r\nworld", 20, 4);
        let reply = rig.call("agent_read", json!({ "id": id, "lines": 1 })).await;
        assert_eq!(reply["result"], json!({ "text": "world" }));
        let reply = rig.call("agent_send", json!({ "id": id, "text": "next" })).await;
        assert_eq!(reply["result"], json!({ "sent": true }));
        let writes = rig.host.state().writes.clone();
        assert_eq!(writes, vec![(id.clone(), "next".to_owned())]);
        let reply = rig.call("agent_status", json!({ "id": id })).await;
        assert_eq!(reply["result"]["status"], "running");
    })
}

#[test]
fn report_comes_only_from_a_sub_agent_and_is_validated() {
    block_on(async {
        let mut rig = Rig::new().await;
        let id = rig.spawn(300).await;
        let reply = rig.call("agent_report", json!({ "status": "done", "summary": "x" })).await;
        assert_eq!(code(&reply), "not_a_sub_agent");
        let reply = rig.call_from(Some(300), "agent_report", json!({ "status": "great", "summary": "x" })).await;
        assert_eq!(code(&reply), "bad_request");
        let long = "x".repeat(8_001);
        let reply = rig.call_from(Some(300), "agent_report", json!({ "status": "done", "summary": long })).await;
        assert_eq!(code(&reply), "bad_request");
        let reply = rig.call_from(Some(300), "agent_report", json!({ "status": "failed", "summary": "tests red" })).await;
        assert_eq!(reply["result"], json!({ "accepted": true }));
        let events = rig.host.events_named(STATUS_EVENT);
        assert_eq!(events, vec![json!({ "id": id, "status": "reported", "report": { "status": "failed", "summary": "tests red" } })]);
        assert_eq!(rig.host.queued_for(PARENT).len(), 1);
        let reply = rig.call("agent_status", json!({ "id": id })).await;
        assert_eq!(reply["result"]["report"]["status"], "failed");
        assert!(rig.host.queued_for(PARENT).is_empty());
    })
}

#[test]
fn wait_is_woken_by_a_report() {
    block_on(async {
        let mut rig = Rig::new().await;
        let id = rig.spawn(300).await;
        let reply = rig.call("agent_wait", json!({ "timeout_ms": 20 })).await;
        assert_eq!(reply["result"]["done"], json!([]));
        assert_eq!(reply["result"]["running"][0]["id"], id);
        let host = rig.host.clone();
        let child = id.clone();
        let thread = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(100));
            let report = crate::agents::registry::Report {
                status: crate::agents::registry::ReportStatus::Done,
                summary: "ok".into(),
            };
            crate::agents::service::report(&host, &child, report).unwrap();
        });
        let started = std::time::Instant::now();
        let reply = rig.call("agent_wait", json!({ "ids": [id], "timeout_ms": 55_000 })).await;
        thread.join().unwrap();
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!(reply["result"]["done"][0]["report"]["summary"], "ok", "{reply}");
        assert_eq!(reply["result"]["running"], json!([]));
        assert!(rig.host.registry().owned(PARENT, &id).is_ok());
    })
}

#[test]
fn close_shuts_only_own_sub_agents_and_forgets_them() {
    block_on(async {
        let mut rig = Rig::new().await;
        let id = rig.spawn(300).await;
        rig.host.place(200, "term-other", "/other");
        let reply = rig.call_from(Some(200), "agent_close", json!({ "id": id })).await;
        assert_eq!(code(&reply), "not_found");
        let reply = rig.call_from(Some(300), "agent_close", json!({ "id": id })).await;
        assert_eq!(code(&reply), "not_found", "a sub-agent cannot close itself");
        let reply = rig.call("agent_close", json!({ "id": "agent-nope" })).await;
        assert_eq!(code(&reply), "not_found");
        let reply = rig.call("agent_close", json!({})).await;
        assert_eq!(code(&reply), "bad_request");
        assert!(rig.host.state().closed.is_empty());
        let reply = rig.call("agent_close", json!({ "id": id })).await;
        assert_eq!(reply["result"], json!({ "closed": true }));
        assert_eq!(rig.host.state().closed, vec![id.clone()]);
        assert_eq!(rig.host.events_named(CLOSED_EVENT), vec![json!({ "id": id, "parentId": PARENT })]);
        let reply = rig.call("agent_list", json!({})).await;
        assert_eq!(reply["result"]["agents"], json!([]));
        let reply = rig.call("agent_close", json!({ "id": id })).await;
        assert_eq!(code(&reply), "not_found");
    })
}

#[test]
fn spawn_echoes_the_permission_level_and_maps_its_errors() {
    use crate::agents::permission::Level;
    block_on(async {
        let mut rig = Rig::new().await;
        let reply = rig.call("agent_spawn", json!({ "task": "t" })).await;
        assert_eq!(reply["result"]["permission"], "ask", "{reply}");
        rig.host.set_permissions("claude", &["--edits"], &["--full"], Level::Edits);
        let reply = rig.call("agent_spawn", json!({ "task": "t", "permission": "edits" })).await;
        assert_eq!(reply["result"]["permission"], "edits", "{reply}");
        let reply = rig.call("agent_spawn", json!({ "task": "t", "permission": "root" })).await;
        assert_eq!(code(&reply), "bad_request");
        let reply = rig.call("agent_spawn", json!({ "task": "t", "permission": "full" })).await;
        assert_eq!(code(&reply), "permission_not_allowed");
        assert_eq!(reply["error"]["reason"], "ceiling");
        rig.host.set_permissions("claude", &[], &["--full"], Level::Full);
        let reply = rig.call("agent_spawn", json!({ "task": "t", "permission": "edits" })).await;
        assert_eq!(code(&reply), "permission_unsupported");
        assert!(reply["error"].get("reason").is_none());
        let reply = rig.call("agent_spawn", json!({ "task": "t", "permission": "full" })).await;
        assert_eq!(reply["result"]["permission"], "full", "{reply}");
        assert_eq!(rig.host.state().starts.len(), 3);
        // A sub-agent that runs with `ask` cannot start one with more.
        rig.spawn(200).await;
        let raised = json!({ "task": "t", "permission": "full" });
        let reply = rig.call_from(Some(200), "agent_spawn", raised).await;
        assert_eq!(code(&reply), "permission_not_allowed");
        assert_eq!(reply["error"]["reason"], "above_parent");
    })
}

#[test]
fn spawn_names_the_level_an_auto_request_got() {
    use crate::agents::permission::{Level, AUTO_AS_EDITS_NOTE};
    block_on(async {
        let mut rig = Rig::new().await;
        rig.host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
        let auto = json!({ "task": "t", "permission": "auto" });
        let reply = rig.call("agent_spawn", auto.clone()).await;
        assert_eq!(reply["result"]["permission"], "edits", "{reply}");
        assert_eq!(reply["result"]["permission_note"], AUTO_AS_EDITS_NOTE);
        rig.host.set_auto("claude", "--auto");
        let reply = rig.call("agent_spawn", auto).await;
        assert_eq!(reply["result"]["permission"], "auto", "{reply}");
        assert!(reply["result"].get("permission_note").is_none());
    })
}

#[test]
fn spawn_takes_a_model_and_names_it_in_the_reply() {
    block_on(async {
        let mut rig = Rig::new().await;
        let reply = rig.call("agent_spawn", json!({ "task": "t" })).await;
        assert!(reply["result"].get("model").is_none(), "{reply}");
        let reply = rig.call("agent_spawn", json!({ "task": "t", "model": "opus" })).await;
        assert_eq!(code(&reply), "bad_request", "the profile has no model flag");
        rig.host.state().profiles[0].model_flag = Some("--model".into());
        let reply = rig.call("agent_spawn", json!({ "task": "t", "model": "opus" })).await;
        assert_eq!(reply["result"]["model"], "opus", "{reply}");
        assert_eq!(rig.host.state().starts[1].args[1..3], ["--model", "opus"]);
    })
}

/// Spawns a sub-agent from the terminal of the client process `caller` and gives it `pid`.
async fn spawn_from(rig: &mut Rig, caller: u32, pid: u32) -> String {
    let reply = rig.call_from(Some(caller), "agent_spawn", json!({ "task": "nested" })).await;
    let id = reply["result"]["id"].as_str().unwrap_or_else(|| panic!("{reply}")).to_owned();
    rig.host.place(pid, &id, "/work/repo");
    id
}

#[test]
fn list_recursive_round_trips_and_status_has_depth_and_parent() {
    block_on(async {
        let mut rig = Rig::new().await;
        let a = rig.spawn(300).await;
        let b = spawn_from(&mut rig, 300, 301).await;
        let reply = rig.call("agent_list", json!({ "recursive": false })).await;
        let direct = reply["result"]["agents"].as_array().unwrap();
        assert_eq!(direct.len(), 1, "{reply}");
        assert_eq!(direct[0]["id"], a);
        assert_eq!(direct[0]["depth"], 1);
        assert_eq!(direct[0]["parent"], PARENT);
        let reply = rig.call("agent_list", json!({})).await;
        let all = reply["result"]["agents"].as_array().unwrap();
        assert_eq!(all.len(), 2, "{reply}");
        assert_eq!(all[1]["id"], b);
        assert_eq!(all[1]["depth"], 2);
        assert_eq!(all[1]["parent"], a);
        let reply = rig.call("agent_list", json!({ "recursive": true })).await;
        assert_eq!(reply["result"]["agents"].as_array().unwrap().len(), 2);
        let reply = rig.call("agent_list", json!({ "recursive": "yes" })).await;
        assert_eq!(code(&reply), "bad_request");
        let reply = rig.call_from(Some(300), "agent_status", json!({ "id": b })).await;
        assert_eq!(reply["result"]["depth"], 2, "{reply}");
        assert_eq!(reply["result"]["parent"], a);
        let reply = rig.call_from(Some(300), "agent_list", json!({ "recursive": true })).await;
        assert_eq!(reply["result"]["agents"][0]["id"], b, "{reply}");
    })
}

#[test]
fn any_reply_to_the_top_terminal_carries_new_descendants_once() {
    block_on(async {
        let mut rig = Rig::new().await;
        let a = rig.spawn(300).await;
        let b = spawn_from(&mut rig, 300, 301).await;
        let bad = rig.call("agent_status", json!({ "id": "agent-x" })).await;
        assert_eq!(code(&bad), "not_found", "an error carries no news and does not use it up");
        let reply = rig.call("agent_send", json!({ "id": a, "text": "go" })).await;
        assert_eq!(
            reply["result"],
            json!({
                "sent": true,
                "new_descendants": [{ "id": b, "name": "nested", "tool": "claude", "parent": a, "depth": 2 }],
            })
        );
        let reply = rig.call("agent_send", json!({ "id": a, "text": "go" })).await;
        assert_eq!(reply["result"], json!({ "sent": true }));
        let c = spawn_from(&mut rig, 301, 302).await;
        let reply = rig.call("agent_wait", json!({ "timeout_ms": 20_000 })).await;
        assert_eq!(reply["result"]["done"], json!([]));
        assert_eq!(reply["result"]["new_descendants"][0]["id"], c, "{reply}");
        assert_eq!(reply["result"]["new_descendants"][0]["depth"], 3);
    })
}

#[test]
fn report_to_an_ancestor_goes_there_and_a_non_ancestor_is_refused() {
    block_on(async {
        let mut rig = Rig::new().await;
        let a = rig.spawn(300).await;
        let b = spawn_from(&mut rig, 300, 301).await;
        let c = rig.spawn(302).await;
        let reply = rig.call_from(Some(301), "agent_report", json!({ "status": "done", "summary": "x", "to": c })).await;
        assert_eq!(code(&reply), "bad_request", "{reply}");
        assert!(rig.host.queued_for(&c).is_empty());
        assert!(rig.host.queued_for(&a).is_empty());
        let reply = rig.call_from(Some(301), "agent_report", json!({ "status": "done", "summary": "x", "to": a })).await;
        assert_eq!(reply["result"], json!({ "accepted": true }), "{reply}");
        assert_eq!(rig.host.queued_for(&a).len(), 1);
        assert!(rig.host.queued_for(PARENT).is_empty());
        let reply = rig.call_from(Some(300), "agent_status", json!({ "id": b })).await;
        assert_eq!(reply["result"]["report"]["status"], "done", "{reply}");
        let reply = rig.call_from(Some(301), "agent_report", json!({ "status": "done", "summary": "x", "to": 7 })).await;
        assert_eq!(code(&reply), "bad_request");
    })
}

#[test]
fn depth_limit_has_its_own_code() {
    block_on(async {
        let mut rig = Rig::new().await;
        rig.spawn(300).await;
        spawn_from(&mut rig, 300, 301).await;
        spawn_from(&mut rig, 301, 302).await;
        spawn_from(&mut rig, 302, 303).await;
        let reply = rig.call_from(Some(303), "agent_spawn", json!({ "task": "too deep" })).await;
        assert_eq!(code(&reply), "depth_limit", "{reply}");
        assert!(reply["error"]["message"].as_str().unwrap().contains("4 levels"), "{reply}");
    })
}

#[test]
fn close_passes_the_cascade_agents_through() {
    block_on(async {
        let mut rig = Rig::new().await;
        let a = rig.spawn(300).await;
        let b = spawn_from(&mut rig, 300, 301).await;
        rig.host.set_screen(&b, "last words", 20, 4);
        let reply = rig.call("agent_close", json!({ "id": a })).await;
        assert_eq!(reply["result"]["closed"], true, "{reply}");
        let agents = reply["result"]["agents"].as_array().unwrap_or_else(|| panic!("no cascade in {reply}"));
        assert_eq!(agents.len(), 1, "{reply}");
        assert_eq!(agents[0]["id"], b);
        assert!(agents[0]["final_text"].as_str().unwrap().contains("last words"), "{reply}");
        assert_eq!(rig.host.state().closed.len(), 2);
        let reply = rig.call("agent_close", json!({ "id": a })).await;
        assert_eq!(code(&reply), "not_found");
    })
}
