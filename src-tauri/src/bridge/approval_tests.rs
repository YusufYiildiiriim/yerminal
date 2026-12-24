use super::approval::*;
use super::protocol::{codes, PROTOCOL_VERSION};
use super::server::{self, Shared};
use super::*;

use crate::app_panel_apps::{split_args, AppInfo};
use serde_json::json;
use std::path::Path;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

// Forward slashes: a drive path, as the validation asks, whose file name every platform can split off.
const TOOL: &str = "C:/Tools/notes.exe";

fn exists(path: &Path) -> bool {
    path == Path::new(TOOL)
}

fn local(_: &Path) -> bool {
    false
}

fn validate(params: Value) -> Result<ValidAdd, BridgeError> {
    validate_add_app(params, &exists, &local)
}

fn exe_add() -> ValidAdd {
    validate(json!({ "kind": "exe", "name": "Notes", "target": TOOL, "args": ["--quiet"] })).unwrap()
}

fn web_add() -> ValidAdd {
    validate(json!({ "kind": "web", "name": "Docs", "target": "https://docs.example.com/" })).unwrap()
}

// ---------------------------------------------------------------------------
// Params
// ---------------------------------------------------------------------------

#[test]
fn exe_params_are_checked_and_arguments_kept_as_a_list() {
    let add = validate(json!({ "kind": "exe", "name": " Notes ", "target": TOOL, "args": ["--open", "my file.txt"] })).unwrap();
    assert_eq!(add.kind, AddKind::Exe);
    assert_eq!(add.name, "Notes");
    assert_eq!(add.target, TOOL);
    assert_eq!(add.args, vec!["--open", "my file.txt"]);
    assert_eq!(add.args_text, r#"--open "my file.txt""#);
    // No name: the file name; no args: none.
    let add = validate(json!({ "kind": "exe", "name": "", "target": TOOL })).unwrap();
    assert_eq!(add.name, "notes");
    assert!(add.args.is_empty() && add.args_text.is_empty());
}

#[test]
fn bad_exe_params_are_bad_requests() {
    for params in [
        json!({ "kind": "exe", "name": "x", "target": r"notes.exe" }),
        json!({ "kind": "exe", "name": "x", "target": r"C:\Tools\notes.txt" }),
        json!({ "kind": "exe", "name": "x", "target": r"C:\Tools\missing.exe" }),
        json!({ "kind": "exe", "name": "x", "target": r"\\server\share\notes.exe" }),
        json!({ "kind": "exe", "name": "x", "target": r"C:\Tools\..\notes.exe" }),
        json!({ "kind": "exe", "name": "x", "target": TOOL, "args": ["a\nb"] }),
        json!({ "kind": "exe", "name": "x", "target": TOOL, "args": ["a".repeat(2000)] }),
        json!({ "kind": "exe", "name": "x".repeat(100), "target": TOOL }),
        json!({ "kind": "app", "name": "x", "target": TOOL }),
        json!({ "kind": "exe", "name": "x" }),
        json!({ "kind": "exe", "name": "x", "target": TOOL, "extra": 1 }),
        json!(null),
    ] {
        let error = validate(params.clone()).expect_err(&params.to_string());
        assert_eq!(error.code, codes::BAD_REQUEST, "{params}");
    }
    let remote = validate_add_app(json!({ "kind": "exe", "name": "x", "target": TOOL }), &exists, &|_| true);
    assert_eq!(remote.unwrap_err().code, codes::BAD_REQUEST);
}

#[test]
fn web_params_are_checked() {
    let add = web_add();
    assert_eq!(add.kind, AddKind::Web);
    assert_eq!(add.target, "https://docs.example.com/");
    assert!(add.args.is_empty());
    for params in [
        json!({ "kind": "web", "name": "x", "target": "ftp://example.com" }),
        json!({ "kind": "web", "name": "x", "target": "https://" }),
        json!({ "kind": "web", "name": "x", "target": "https://a b.com" }),
        json!({ "kind": "web", "name": "", "target": "https://example.com" }),
        json!({ "kind": "web", "name": "x", "target": "https://example.com", "args": ["--x"] }),
    ] {
        assert_eq!(validate(params.clone()).unwrap_err().code, codes::BAD_REQUEST, "{params}");
    }
    // An empty list is no arguments.
    assert!(validate(json!({ "kind": "web", "name": "x", "target": "https://example.com", "args": [] })).is_ok());
}

#[test]
fn joined_arguments_split_back_into_the_same_list() {
    let cases: Vec<Vec<&str>> = vec![
        vec![],
        vec!["--flag"],
        vec!["two words", "plain"],
        vec![""],
        vec![r#"say "hi""#],
        vec![r"C:\dir\", "after"],
        vec![r#"back\"quote"#],
        vec![r"trailing\\"],
        vec![r"C:\no space\x"],
        vec!["tab\there", "&|;%PATH%"],
    ];
    for case in cases {
        let args: Vec<String> = case.iter().map(|s| (*s).to_owned()).collect();
        assert_eq!(split_args(&join_args(&args)), args, "{case:?} -> {}", join_args(&args));
    }
    assert_eq!(join_args(&["a".into(), r"C:\x".into()]), r"a C:\x");
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

#[test]
fn duplicates_are_found_and_refused() {
    let mut list = Vec::new();
    let saved = apply_add(&mut list, &exe_add(), 1).unwrap();
    assert_eq!(saved.exe_path, TOOL);
    assert_eq!(saved.args, "--quiet");
    let mut same_exe = exe_add();
    same_exe.target = TOOL.to_uppercase();
    assert!(is_duplicate(&list, &same_exe));
    assert_eq!(apply_add(&mut list, &same_exe, 2), Err(AddError::Duplicate));

    let web = apply_add(&mut list, &web_add(), 3).unwrap();
    assert_eq!(web.kind, "web");
    let mut same_url = web_add();
    same_url.target = "https://DOCS.example.com".into();
    assert!(is_duplicate(&list, &same_url));
    assert_eq!(apply_add(&mut list, &same_url, 4), Err(AddError::Duplicate));
    assert_eq!(list.len(), 2);
    assert_eq!(BridgeError::from(AddError::Duplicate).code, codes::DUPLICATE);
}

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

#[test]
fn one_request_at_a_time_answered_once_freed_by_finish() {
    let approvals = Approvals::new();
    assert!(approvals.current().is_none());
    let (request, mut answer) = approvals.begin(&exe_add(), "codex", 1_000, Duration::from_secs(60)).unwrap();
    assert_eq!(request.expires_at_ms, 61_000);
    assert_eq!(request.client, "codex");
    assert_eq!(approvals.current(), Some(request.clone()));
    let wire = serde_json::to_value(&request).unwrap();
    assert_eq!(wire["kind"], "exe");
    assert_eq!(wire["args"], json!(["--quiet"]));
    assert_eq!(wire["target"], TOOL);
    assert!(wire["id"].is_string() && wire["expires_at_ms"].is_u64());

    // A second request is busy.
    let busy = approvals.begin(&web_add(), "codex", 1_000, Duration::from_secs(60)).unwrap_err();
    assert_eq!(busy.code, codes::BUSY);

    // A wrong id changes nothing.
    assert!(approvals.resolve("nope", true).is_err());
    assert!(answer.try_recv().is_err());
    assert!(approvals.current().is_some());

    approvals.resolve(&request.id, true).unwrap();
    assert_eq!(answer.try_recv(), Ok(true));
    // Answered: no longer shown, cannot be answered again, still busy until finished.
    assert!(approvals.current().is_none());
    assert!(approvals.resolve(&request.id, false).is_err());
    assert_eq!(approvals.begin(&web_add(), "x", 0, Duration::from_secs(1)).unwrap_err().code, codes::BUSY);
    assert!(!approvals.finish("nope"));
    assert!(approvals.finish(&request.id));

    let (next, mut answer) = approvals.begin(&web_add(), "x", 0, Duration::from_secs(1)).unwrap();
    assert_ne!(next.id, request.id);
    approvals.resolve(&next.id, false).unwrap();
    assert_eq!(answer.try_recv(), Ok(false));
}

#[test]
fn a_request_finished_unanswered_closes_its_channel() {
    let approvals = Approvals::new();
    let (request, mut answer) = approvals.begin(&exe_add(), "c", 0, Duration::from_secs(1)).unwrap();
    assert!(approvals.finish(&request.id));
    assert!(matches!(answer.try_recv(), Err(tokio::sync::oneshot::error::TryRecvError::Closed)));
    assert!(approvals.current().is_none());
}

#[test]
fn approval_commands_answer_the_approval_window_only() {
    assert!(approval_window_only("bridge-approval").is_ok());
    assert!(approval_window_only("main").is_err());
    assert!(approval_window_only("").is_err());
}

// ---------------------------------------------------------------------------
// Whole flow over a connection
// ---------------------------------------------------------------------------

#[derive(Default)]
struct HostState {
    approvals: Approvals,
    list: Mutex<Vec<CustomApp>>,
    /// What happened, in order: `changed`, `open <id>`, `close`, `apps <count>`.
    events: Mutex<Vec<String>>,
}

#[derive(Clone)]
struct Host {
    state: Arc<HostState>,
    timeout: Duration,
}

impl Host {
    fn new(timeout: Duration) -> Self {
        Self { state: Arc::default(), timeout }
    }

    fn log(&self, event: String) {
        self.state.events.lock().unwrap().push(event);
    }

    fn events(&self) -> Vec<String> {
        self.state.events.lock().unwrap().clone()
    }

    fn saved(&self) -> Vec<CustomApp> {
        self.state.list.lock().unwrap().clone()
    }
}

impl BridgeContext for Host {
    fn custom_apps(&self) -> Result<Vec<CustomApp>, String> {
        Ok(self.saved())
    }
}

impl ApprovalHost for Host {
    fn approvals(&self) -> &Approvals {
        &self.state.approvals
    }
    fn approval_timeout(&self) -> Duration {
        self.timeout
    }
    fn file_exists(&self, path: &Path) -> bool {
        exists(path)
    }
    fn is_remote(&self, _path: &Path) -> bool {
        false
    }
    fn approval_changed(&self) {
        self.log("changed".into());
    }
    fn open_approval_window(&self, id: &str) -> Result<(), String> {
        self.log(format!("open {id}"));
        Ok(())
    }
    fn close_approval_window(&self) {
        self.log("close".into());
    }
    fn save_app(&self, add: &ValidAdd) -> Result<(AppInfo, Vec<AppInfo>), AddError> {
        let mut list = self.state.list.lock().unwrap();
        let app = apply_add(&mut list, add, 7)?;
        let all = list_all(&list);
        let info = all.iter().find(|a| a.id == app.id).cloned().unwrap();
        Ok((info, all))
    }
    fn apps_changed(&self, apps: &[AppInfo]) {
        self.log(format!("apps {}", apps.len()));
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("test runtime")
        .block_on(future)
}

/// Sends `request` on a fresh connection (after a hello as `client`) and returns the reply.
async fn call(host: &Host, client: &str, request: Value) -> Value {
    let mut registry = MethodRegistry::new();
    register_core(&mut registry);
    register_add_app(&mut registry);
    let shared = Arc::new(Shared { registry, ctx: host.clone(), app_version: "1.0.0".into() });
    let (client_end, server_end) = tokio::io::duplex(64 * 1024);
    tokio::spawn(server::serve_connection(server_end, shared));
    let (read, mut write) = tokio::io::split(client_end);
    let mut reader = BufReader::new(read);
    let hello = json!({ "id": 0, "method": "hello", "params": { "protocol": PROTOCOL_VERSION, "client": client, "client_version": "1" } });
    let mut line = String::new();
    for message in [hello, request] {
        let mut bytes = serde_json::to_vec(&message).unwrap();
        bytes.push(b'\n');
        write.write_all(&bytes).await.unwrap();
        line.clear();
        reader.read_line(&mut line).await.unwrap();
    }
    serde_json::from_str(&line).unwrap()
}

/// Waits until a request is shown.
#[cfg(windows)]
async fn shown(host: &Host) -> ApprovalRequest {
    for _ in 0..400 {
        if let Some(request) = host.approvals().current() {
            return request;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("no request was shown");
}

fn add_exe_request() -> Value {
    json!({ "id": 1, "method": "add_app", "params": { "kind": "exe", "name": "Notes", "target": TOOL, "args": ["--quiet", "two words"] } })
}

#[cfg(windows)]
#[test]
fn approved_request_saves_the_app_and_tells_the_page() {
    block_on(async {
        let host = Host::new(Duration::from_secs(30));
        let pending = tokio::spawn({
            let host = host.clone();
            async move { call(&host, "claude-code", add_exe_request()).await }
        });
        let request = shown(&host).await;
        assert_eq!(request.client, "claude-code");
        assert_eq!(request.args, vec!["--quiet", "two words"]);
        assert!(host.saved().is_empty(), "nothing is saved before the answer");
        host.approvals().resolve(&request.id, true).unwrap();
        let reply = pending.await.unwrap();

        assert_eq!(reply["result"]["app"]["name"], "Notes");
        assert_eq!(reply["result"]["app"]["kind"], "custom");
        assert_eq!(reply["result"]["app"]["exe_name"], "notes.exe");
        let saved = host.saved();
        assert_eq!(saved.len(), 1);
        assert_eq!(split_args(&saved[0].args), vec!["--quiet", "two words"]);
        let apps = crate::app_panel_apps::BUILTIN_APPS.len() + 1;
        assert_eq!(
            host.events(),
            vec!["changed".into(), format!("open {}", request.id), "changed".into(), "close".into(), format!("apps {apps}")]
        );
        // The slot is free again.
        assert!(host.approvals().current().is_none());
        assert!(host.approvals().begin(&web_add(), "x", 0, Duration::from_secs(1)).is_ok());
    });
}

#[cfg(windows)]
#[test]
fn cancelled_request_is_rejected_and_saves_nothing() {
    block_on(async {
        let host = Host::new(Duration::from_secs(30));
        let pending = tokio::spawn({
            let host = host.clone();
            async move { call(&host, "codex", add_exe_request()).await }
        });
        let request = shown(&host).await;
        host.approvals().resolve(&request.id, false).unwrap();
        let reply = pending.await.unwrap();
        assert_eq!(reply["error"]["code"], codes::REJECTED);
        assert_eq!(reply["error"]["reason"], "cancelled");
        assert!(host.saved().is_empty());
        assert!(host.events().contains(&"close".to_owned()));
        assert!(!host.events().iter().any(|e| e.starts_with("apps")));
    });
}

#[cfg(windows)]
#[test]
fn unanswered_request_times_out_as_rejected() {
    block_on(async {
        let host = Host::new(Duration::from_millis(80));
        let reply = call(&host, "codex", add_exe_request()).await;
        assert_eq!(reply["error"]["code"], codes::REJECTED);
        assert_eq!(reply["error"]["reason"], "timeout");
        assert!(host.saved().is_empty());
        assert!(host.approvals().current().is_none());
        assert_eq!(host.events().last().map(String::as_str), Some("close"));
    });
}

#[cfg(windows)]
#[test]
fn a_second_request_while_one_waits_is_busy() {
    block_on(async {
        let host = Host::new(Duration::from_secs(30));
        let first = tokio::spawn({
            let host = host.clone();
            async move { call(&host, "codex", add_exe_request()).await }
        });
        let request = shown(&host).await;
        let web = json!({ "id": 2, "method": "add_app", "params": { "kind": "web", "name": "Docs", "target": "https://docs.example.com" } });
        let second = call(&host, "claude-code", web).await;
        assert_eq!(second["error"]["code"], codes::BUSY);
        assert_eq!(host.approvals().current().map(|r| r.id), Some(request.id.clone()));
        host.approvals().resolve(&request.id, true).unwrap();
        assert!(first.await.unwrap().get("result").is_some());
    });
}

#[cfg(windows)]
#[test]
fn duplicate_and_bad_requests_are_refused_without_asking() {
    block_on(async {
        let host = Host::new(Duration::from_secs(30));
        host.state.list.lock().unwrap().push(apply_add(&mut Vec::new(), &exe_add(), 1).unwrap());
        let reply = call(&host, "codex", add_exe_request()).await;
        assert_eq!(reply["error"]["code"], codes::DUPLICATE);
        let bad = json!({ "id": 3, "method": "add_app", "params": { "kind": "exe", "name": "x", "target": "notes.exe" } });
        assert_eq!(call(&host, "codex", bad).await["error"]["code"], codes::BAD_REQUEST);
        assert!(host.events().is_empty(), "no window was opened");
        assert_eq!(host.saved().len(), 1);
    });
}

#[cfg(not(windows))]
#[test]
fn add_app_is_windows_only() {
    block_on(async {
        let host = Host::new(Duration::from_secs(30));
        let reply = call(&host, "codex", add_exe_request()).await;
        assert_eq!(reply["error"]["code"], codes::UNSUPPORTED_PLATFORM);
        assert!(host.events().is_empty());
    });
}
