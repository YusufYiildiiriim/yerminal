//! `design_get_skill` and the `skill_name` of `design_get_round` through the request handler.

use serde_json::{json, Value};

use super::server::{handle_line, Shared};
use super::{design, MethodRegistry, PROTOCOL_VERSION};
use crate::design::project_key;
use crate::design::rounds::submit_round;
use crate::design::skill::{set_skill, Skill, MAX_SKILL_BYTES};
use crate::design::tests::fake::{comment_item, target, FakeHost};

async fn rig() -> (FakeHost, Shared<FakeHost>, Option<String>) {
    let mut registry = MethodRegistry::new();
    design::register(&mut registry);
    let host = FakeHost::new();
    let shared = Shared { registry, ctx: host.clone(), app_version: "9.9.9".into() };
    let mut client = None;
    let line = json!({ "id": 1, "method": "hello", "params": { "protocol": PROTOCOL_VERSION, "client": "t", "client_version": "1" } });
    let (reply, _) = handle_line(line.to_string().as_bytes(), &mut client, &shared).await;
    assert!(serde_json::to_value(reply).unwrap().get("result").is_some());
    (host, shared, client)
}

async fn call(shared: &Shared<FakeHost>, client: &mut Option<String>, method: &str, params: Value) -> Value {
    let line = json!({ "id": 2, "method": method, "params": params }).to_string();
    let (reply, _) = handle_line(line.as_bytes(), client, shared).await;
    serde_json::to_value(reply).unwrap()
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("test runtime").block_on(future)
}

fn text_skill(text: &str) -> Skill {
    Skill { name: "Brand".into(), path: None, text: Some(text.into()) }
}

#[test]
fn get_skill_is_registered_and_null_without_a_skill() {
    block_on(async {
        let (host, shared, mut client) = rig().await;
        assert!(shared.registry.names().contains(&"design_get_skill"));
        let project = host.project("none").to_string_lossy().into_owned();
        let reply = call(&shared, &mut client, "design_get_skill", json!({ "project": project })).await;
        assert!(reply["result"].is_null(), "{reply}");
        let bad = call(&shared, &mut client, "design_get_skill", json!({ "project": project, "x": 1 })).await;
        assert_eq!(bad["error"]["code"], "bad_request");
    })
}

#[test]
fn get_skill_returns_text_and_file_content() {
    block_on(async {
        let (host, shared, mut client) = rig().await;
        let root = host.project("with_skill");
        let (project, key) = (root.to_string_lossy().into_owned(), project_key(&root));
        set_skill(&host.data(), &key, text_skill("Use 8px spacing.")).unwrap();
        let reply = call(&shared, &mut client, "design_get_skill", json!({ "project": project })).await;
        assert_eq!(reply["result"], json!({ "name": "Brand", "content": "Use 8px spacing." }), "{reply}");

        let file = root.join("guide.md");
        std::fs::write(&file, "From the file.").unwrap();
        let by_path = Skill { name: "Guide".into(), path: Some(file.to_string_lossy().into_owned()), text: None };
        set_skill(&host.data(), &key, by_path).unwrap();
        let reply = call(&shared, &mut client, "design_get_skill", json!({ "project": project })).await;
        assert_eq!(reply["result"], json!({ "name": "Guide", "content": "From the file." }), "{reply}");
    })
}

#[test]
fn get_skill_refuses_a_file_over_the_limit() {
    block_on(async {
        let (host, shared, mut client) = rig().await;
        let root = host.project("big_skill");
        let (project, key) = (root.to_string_lossy().into_owned(), project_key(&root));
        let file = root.join("big.md");
        std::fs::write(&file, "a".repeat(MAX_SKILL_BYTES + 1)).unwrap();
        let by_path = Skill { name: "Big".into(), path: Some(file.to_string_lossy().into_owned()), text: None };
        set_skill(&host.data(), &key, by_path).unwrap();
        let reply = call(&shared, &mut client, "design_get_skill", json!({ "project": project })).await;
        assert_eq!(reply["error"]["code"], "bad_request", "{reply}");
    })
}

#[test]
fn get_round_names_the_skill_only_when_one_is_attached() {
    block_on(async {
        let (host, shared, mut client) = rig().await;
        let root = host.project("round_skill");
        let (project, key) = (root.to_string_lossy().into_owned(), project_key(&root));
        submit_round(&host.data(), &key, target(), vec![comment_item("c")], None).unwrap();
        let plain = call(&shared, &mut client, "design_get_round", json!({ "project": project })).await;
        assert!(plain["result"].get("skill_name").is_none(), "{plain}");
        set_skill(&host.data(), &key, text_skill("t")).unwrap();
        let named = call(&shared, &mut client, "design_get_round", json!({ "project": project })).await;
        assert_eq!(named["result"]["skill_name"], "Brand", "{named}");
        assert_eq!(named["result"]["round"]["n"], 1);
    })
}
