//! The design methods through the bridge's own request handler (no sockets).

use serde_json::{json, Value};

use super::server::{handle_line, Shared};
use super::{design, MethodRegistry, PROTOCOL_VERSION};
use crate::design::index::{upsert_keys, ElementKey};
use crate::design::project_key;
use crate::design::rounds::submit_round;
use crate::design::tests::fake::{comment_item, target, write_file, FakeHost};

struct Rig {
    host: FakeHost,
    shared: Shared<FakeHost>,
    client: Option<String>,
    next_id: u64,
}

impl Rig {
    async fn new() -> Self {
        let mut registry = MethodRegistry::new();
        design::register(&mut registry);
        let host = FakeHost::new();
        let shared = Shared { registry, ctx: host.clone(), app_version: "9.9.9".into() };
        let mut rig = Self { host, shared, client: None, next_id: 1 };
        let hello = rig.call("hello", json!({ "protocol": PROTOCOL_VERSION, "client": "t", "client_version": "1" })).await;
        assert!(hello.get("result").is_some(), "{hello}");
        rig
    }

    async fn call(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        let line = json!({ "id": id, "method": method, "params": params }).to_string();
        let (reply, _) = handle_line(line.as_bytes(), &mut self.client, &self.shared).await;
        serde_json::to_value(reply).unwrap()
    }

    fn project(&self, name: &str) -> (String, String) {
        let root = self.host.project(name);
        (root.to_string_lossy().into_owned(), project_key(&root))
    }

    fn submit(&self, key: &str, count: usize) {
        let items = (0..count).map(|i| comment_item(&format!("c{i}"))).collect();
        submit_round(&self.host.data(), key, target(), items, None).unwrap();
    }
}

fn code(reply: &Value) -> &str {
    reply["error"]["code"].as_str().unwrap_or_else(|| panic!("no error in {reply}"))
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("test runtime").block_on(future)
}

#[test]
fn hello_lists_the_design_methods() {
    block_on(async {
    let rig = Rig::new().await;
    let names = rig.shared.registry.names();
    for name in ["design_open", "design_get_round", "design_resolve", "design_highlight", "design_index_link"] {
        assert!(names.contains(&name), "{name} missing in {names:?}");
    }
    })
}

#[test]
fn open_sets_the_session_and_lists_pending_rounds() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("open_ok");
    rig.submit(&key, 1);
    rig.submit(&key, 1);
    let reply = rig.call("design_open", json!({ "project": project, "target": { "app_id": "notepad" } })).await;
    assert_eq!(reply["result"]["session"], true, "{reply}");
    assert_eq!(reply["result"]["pending"], json!([1, 2]));
    assert_eq!(rig.host.events_named("design-open").len(), 1);
    let session = crate::design::session::current_for(&key).expect("session");
    assert_eq!(session.client, "t");
    })
}

#[test]
fn open_records_the_peer_process_of_the_connection() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("open_pid");
    let line = json!({ "id": 9, "method": "design_open", "params": { "project": project } }).to_string();
    let (reply, _) = super::server::handle_line_from(line.as_bytes(), &mut rig.client, &rig.shared, Some(4242)).await;
    assert!(serde_json::to_value(reply).unwrap().get("result").is_some());
    let session = crate::design::session::current_for(&key).expect("session");
    assert_eq!((session.caller_pid, session.terminal_id), (Some(4242), None));
    })
}

#[test]
fn open_refuses_bad_input() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, _) = rig.project("open_bad");
    let unknown = rig.call("design_open", json!({ "project": project, "target": { "app_id": "nope" } })).await;
    assert_eq!(code(&unknown), "not_found");
    let both = rig.call("design_open", json!({ "project": project, "target": { "app_id": "notepad", "url": "http://localhost:1" } })).await;
    assert_eq!(code(&both), "bad_request");
    let url = rig.call("design_open", json!({ "project": project, "target": { "url": "file:///etc/passwd" } })).await;
    assert_eq!(code(&url), "bad_request");
    let relative = rig.call("design_open", json!({ "project": "some/where" })).await;
    assert_eq!(code(&relative), "bad_request");
    let missing = rig.call("design_open", json!({ "project": format!("{project}/does-not-exist") })).await;
    assert_eq!(code(&missing), "bad_request");
    let extra = rig.call("design_open", json!({ "project": project, "colour": 1 })).await;
    assert_eq!(code(&extra), "bad_request");
    assert!(rig.host.events_named("design-open").is_empty());
    })
}

#[test]
fn get_round_returns_the_newest_open_round_and_a_chosen_one() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("get_round");
    rig.submit(&key, 1);
    rig.submit(&key, 2);
    let newest = rig.call("design_get_round", json!({ "project": project })).await;
    assert_eq!(newest["result"]["round"]["n"], 2, "{newest}");
    assert_eq!(newest["result"]["round"]["items"].as_array().unwrap().len(), 2);
    let first = rig.call("design_get_round", json!({ "project": project, "n": 1 })).await;
    assert_eq!(first["result"]["round"]["n"], 1);
    let none = rig.call("design_get_round", json!({ "project": project, "n": 9 })).await;
    assert_eq!(code(&none), "not_found");
    let (other, _) = rig.project("get_round_empty");
    assert_eq!(code(&rig.call("design_get_round", json!({ "project": other })).await), "not_found");
    })
}

#[test]
fn resolve_marks_items_and_closes_the_round() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("resolve");
    rig.submit(&key, 2);
    let part = rig.call("design_resolve", json!({ "project": project, "n": 1, "note": "half", "items": ["i1"] })).await;
    assert_eq!(part["result"]["status"], "open", "{part}");
    assert_eq!(part["result"]["done"], json!(["i1"]));
    let all = rig.call("design_resolve", json!({ "project": project, "n": 1, "note": "all" })).await;
    assert_eq!(all["result"]["status"], "resolved");
    assert_eq!(rig.host.events_named("design-round-changed").len(), 2);
    let missing_note = rig.call("design_resolve", json!({ "project": project, "n": 1 })).await;
    assert_eq!(code(&missing_note), "bad_request");
    let unknown_item = rig.call("design_resolve", json!({ "project": project, "n": 1, "note": "x", "items": ["zz"] })).await;
    assert_eq!(code(&unknown_item), "bad_request");
    let unknown_round = rig.call("design_resolve", json!({ "project": project, "n": 7, "note": "x" })).await;
    assert_eq!(code(&unknown_round), "not_found");
    })
}

#[test]
fn highlight_needs_a_session_and_exactly_one_target() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, _) = rig.project("highlight");
    let none = rig.call("design_highlight", json!({ "project": project, "el": "E1" })).await;
    assert_eq!(code(&none), "no_session");
    rig.call("design_open", json!({ "project": project })).await;
    let area = json!({ "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2 });
    let ok = rig.call("design_highlight", json!({ "project": project, "el": "E1", "label": "here" })).await;
    assert_eq!(ok["result"]["shown"], true, "{ok}");
    let ok_area = rig.call("design_highlight", json!({ "project": project, "area": area })).await;
    assert_eq!(ok_area["result"]["shown"], true, "{ok_area}");
    assert_eq!(rig.host.events_named("design-highlight").len(), 2);
    let both = rig.call("design_highlight", json!({ "project": project, "el": "E1", "area": area })).await;
    assert_eq!(code(&both), "bad_request");
    let neither = rig.call("design_highlight", json!({ "project": project })).await;
    assert_eq!(code(&neither), "bad_request");
    let bad_el = rig.call("design_highlight", json!({ "project": project, "el": "button" })).await;
    assert_eq!(code(&bad_el), "bad_request");
    let big = json!({ "x": 0.5, "y": 0.5, "w": 2.0, "h": 0.1 });
    let bad_area = rig.call("design_highlight", json!({ "project": project, "area": big })).await;
    assert_eq!(code(&bad_area), "bad_request");
    })
}

#[test]
fn index_link_feeds_refs_and_staleness_into_get_round() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("link");
    let root = std::path::PathBuf::from(&project);
    write_file(&root, "src/App.tsx", "one\n<button>Save</button>\nthree\n");
    let element = ElementKey { app: "notepad".into(), screen: "main".into(), role: "button".into(), name: "Save".into(), path: "0/1".into() };
    upsert_keys(&rig.host.data(), &key, &project, &[element]).unwrap();
    rig.submit(&key, 1);

    let linked = rig.call("design_index_link", json!({ "project": project, "el": "E1", "ref": "src/App.tsx:2" })).await;
    assert_eq!(linked["result"]["ref"], "src/App.tsx:2", "{linked}");
    assert_eq!(linked["result"]["stale"], false);
    let round = rig.call("design_get_round", json!({ "project": project })).await;
    assert_eq!(round["result"]["round"]["items"][0]["ref"], "src/App.tsx:2", "{round}");
    assert_ne!(round["result"]["round"]["items"][0]["stale"], true);

    write_file(&root, "src/App.tsx", "zero\none\ntwo\n<div/>\n");
    let moved = rig.call("design_get_round", json!({ "project": project })).await;
    assert_eq!(moved["result"]["round"]["items"][0]["stale"], true, "{moved}");
    })
}

#[test]
fn index_link_refuses_bad_refs_and_unknown_elements() {
    block_on(async {
    let mut rig = Rig::new().await;
    let (project, key) = rig.project("link_bad");
    let root = std::path::PathBuf::from(&project);
    write_file(&root, "a.txt", "x\n");
    let element = ElementKey { app: "a".into(), screen: "s".into(), role: "r".into(), name: "n".into(), path: "0".into() };
    upsert_keys(&rig.host.data(), &key, &project, &[element]).unwrap();
    let unknown = rig.call("design_index_link", json!({ "project": project, "el": "E9", "ref": "a.txt:1" })).await;
    assert_eq!(code(&unknown), "not_found");
    for bad in ["../a.txt:1", "a.txt:0", "a.txt", "a.txt:9", "missing.txt:1", "C:/Windows/win.ini:1"] {
        let reply = rig.call("design_index_link", json!({ "project": project, "el": "E1", "ref": bad })).await;
        assert_eq!(code(&reply), "bad_request", "{bad}: {reply}");
    }
    let extra = rig.call("design_index_link", json!({ "project": project, "el": "E1", "ref": "a.txt:1", "x": 1 })).await;
    assert_eq!(code(&extra), "bad_request");
    })
}
