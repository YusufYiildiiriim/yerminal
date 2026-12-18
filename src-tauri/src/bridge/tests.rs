use super::protocol::{codes, MAX_LINE_BYTES, PROTOCOL_VERSION};
use super::server::{self, Shared};
use super::*;

use serde_json::json;
use std::future::Future;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader, ReadHalf, WriteHalf};

#[derive(Clone)]
struct FakeHost {
    custom: Result<Vec<CustomApp>, String>,
}

impl BridgeContext for FakeHost {
    fn custom_apps(&self) -> Result<Vec<CustomApp>, String> {
        self.custom.clone()
    }
}

fn custom_app() -> CustomApp {
    CustomApp {
        id: "custom-1".into(),
        name: "Notes".into(),
        exe_path: r"C:\Tools\notes.exe".into(),
        kind: "custom".into(),
        args: "--quiet".into(),
        url: String::new(),
    }
}

fn shared_with(custom: Result<Vec<CustomApp>, String>) -> Arc<Shared<FakeHost>> {
    let mut registry = MethodRegistry::new();
    register_core(&mut registry);
    registry.register("echo", |_ctx: FakeHost, params: Value| async move { Ok(params) });
    registry.register("boom", boom);
    Arc::new(Shared { registry, ctx: FakeHost { custom }, app_version: "9.9.9".into() })
}

async fn boom(_ctx: FakeHost, _params: Value) -> MethodResult {
    panic!("handler failure (expected by the test)")
}

fn shared() -> Arc<Shared<FakeHost>> {
    shared_with(Ok(vec![custom_app()]))
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("test runtime")
        .block_on(future)
}

/// Client side of a connection: writes lines, reads reply lines.
struct Client<S> {
    reader: BufReader<ReadHalf<S>>,
    writer: WriteHalf<S>,
}

impl<S: AsyncRead + AsyncWrite> Client<S> {
    fn new(stream: S) -> Self {
        let (read, writer) = tokio::io::split(stream);
        Self { reader: BufReader::new(read), writer }
    }

    async fn send_raw(&mut self, bytes: &[u8]) {
        self.writer.write_all(bytes).await.expect("write");
        self.writer.flush().await.expect("flush");
    }

    async fn send(&mut self, value: Value) {
        let mut bytes = serde_json::to_vec(&value).unwrap();
        bytes.push(b'\n');
        self.send_raw(&bytes).await;
    }

    /// Next reply, or `None` when the server closed the connection.
    async fn recv(&mut self) -> Option<Value> {
        let mut line = String::new();
        let read = self.reader.read_line(&mut line).await.expect("read");
        if read == 0 {
            return None;
        }
        assert!(line.ends_with('\n'), "a reply is one full line: {line:?}");
        Some(serde_json::from_str(&line).expect("reply is JSON"))
    }

    async fn call(&mut self, value: Value) -> Value {
        self.send(value).await;
        self.recv().await.expect("a reply")
    }

    async fn hello(&mut self) -> Value {
        self.call(json!({
            "id": 0,
            "method": "hello",
            "params": { "protocol": PROTOCOL_VERSION, "client": "test", "client_version": "0.0.1" }
        }))
        .await
    }
}

/// A connection served over an in-memory pipe.
fn connect(shared: Arc<Shared<FakeHost>>) -> Client<tokio::io::DuplexStream> {
    let (client, server_end) = tokio::io::duplex(256 * 1024);
    tokio::spawn(server::serve_connection(server_end, shared));
    Client::new(client)
}

fn error_code(reply: &Value) -> &str {
    reply["error"]["code"].as_str().unwrap_or_else(|| panic!("an error reply: {reply}"))
}

#[test]
fn hello_answers_protocol_version_and_methods() {
    block_on(async {
        let mut client = connect(shared());
        let reply = client.hello().await;
        assert_eq!(
            reply,
            json!({
                "id": 0,
                "result": { "protocol": 1, "app_version": "9.9.9", "methods": ["boom", "echo", "list_apps"] }
            })
        );
        // The connection stays open and serves methods.
        let echo = client.call(json!({ "id": "a", "method": "echo", "params": { "x": 1 } })).await;
        assert_eq!(echo, json!({ "id": "a", "result": { "x": 1 } }));
    });
}

#[test]
fn newer_client_is_told_to_update_yerminal_and_closed() {
    block_on(async {
        let mut client = connect(shared());
        let reply = client
            .call(json!({
                "id": 1, "method": "hello",
                "params": { "protocol": PROTOCOL_VERSION + 1, "client": "test", "client_version": "9" }
            }))
            .await;
        assert_eq!(reply["id"], 1);
        assert_eq!(error_code(&reply), codes::PROTOCOL_MISMATCH);
        assert_eq!(reply["error"]["update"], "yerminal");
        assert_eq!(reply["error"]["protocol"], PROTOCOL_VERSION);
        assert!(client.recv().await.is_none(), "the connection is closed");
    });
}

#[test]
fn older_client_is_told_to_update_mcp_and_closed() {
    block_on(async {
        let mut client = connect(shared());
        let reply = client
            .call(json!({
                "id": 1, "method": "hello",
                "params": { "protocol": 0, "client": "test", "client_version": "0.0.0" }
            }))
            .await;
        assert_eq!(error_code(&reply), codes::PROTOCOL_MISMATCH);
        assert_eq!(reply["error"]["update"], "mcp");
        assert!(client.recv().await.is_none(), "the connection is closed");
    });
}

#[test]
fn methods_before_hello_are_refused() {
    block_on(async {
        let mut client = connect(shared());
        let reply = client.call(json!({ "id": 5, "method": "list_apps" })).await;
        assert_eq!(reply["id"], 5);
        assert_eq!(error_code(&reply), codes::HELLO_REQUIRED);
        // Even an unknown name is refused for the missing hello first.
        let reply = client.call(json!({ "id": 6, "method": "nope" })).await;
        assert_eq!(error_code(&reply), codes::HELLO_REQUIRED);
        // hello still works afterwards.
        assert!(client.hello().await.get("result").is_some());
    });
}

#[test]
fn bad_hello_params_and_a_second_hello_are_bad_requests() {
    block_on(async {
        let mut client = connect(shared());
        let reply = client.call(json!({ "id": 1, "method": "hello", "params": { "protocol": "1" } })).await;
        assert_eq!(error_code(&reply), codes::BAD_REQUEST);
        assert!(client.hello().await.get("result").is_some());
        let again = client.hello().await;
        assert_eq!(error_code(&again), codes::BAD_REQUEST);
    });
}

#[test]
fn unknown_method_is_reported_with_its_id() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        let reply = client.call(json!({ "id": "q", "method": "no_such_method", "params": {} })).await;
        assert_eq!(reply["id"], "q");
        assert_eq!(error_code(&reply), codes::UNKNOWN_METHOD);
    });
}

#[test]
fn broken_json_and_bad_shapes_are_bad_requests_and_keep_the_connection() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        for raw in [
            &b"{not json\n"[..],
            b"[1,2]\n",
            b"{\"method\":\"echo\"}\n",
            b"{\"id\":true,\"method\":\"echo\"}\n",
            b"\"\xff\xfe\"\n",
        ] {
            client.send_raw(raw).await;
            let reply = client.recv().await.expect("a reply");
            assert_eq!(reply["id"], Value::Null, "{raw:?}");
            assert_eq!(error_code(&reply), codes::BAD_REQUEST, "{raw:?}");
        }
        // A missing method keeps the id that could be read.
        let reply = client.call(json!({ "id": 7 })).await;
        assert_eq!(reply["id"], 7);
        assert_eq!(error_code(&reply), codes::BAD_REQUEST);
        // Blank lines are skipped, CRLF is accepted.
        client.send_raw(b"\n  \n{\"id\":8,\"method\":\"echo\",\"params\":2}\r\n").await;
        assert_eq!(client.recv().await.unwrap(), json!({ "id": 8, "result": 2 }));
    });
}

#[test]
fn a_line_at_the_limit_is_served() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        let prefix = r#"{"id":1,"method":"echo","params":""#;
        let suffix = r#""}"#;
        let fill = "a".repeat(MAX_LINE_BYTES - prefix.len() - suffix.len());
        let line = format!("{prefix}{fill}{suffix}\n");
        assert_eq!(line.len(), MAX_LINE_BYTES + 1);
        client.send_raw(line.as_bytes()).await;
        let reply = client.recv().await.expect("a reply");
        assert_eq!(reply["result"].as_str().map(str::len), Some(fill.len()));
    });
}

#[test]
fn an_over_long_line_is_refused_and_closes_the_connection() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        let line = format!("{{\"id\":1,\"method\":\"echo\",\"params\":\"{}\"}}\n", "a".repeat(MAX_LINE_BYTES));
        client.send_raw(line.as_bytes()).await;
        let reply = client.recv().await.expect("a reply");
        assert_eq!(reply["id"], Value::Null);
        assert_eq!(error_code(&reply), codes::LINE_TOO_LONG);
        assert!(client.recv().await.is_none(), "the connection is closed");
    });
}

#[test]
fn list_apps_returns_ready_made_and_custom_apps_without_paths() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        let reply = client.call(json!({ "id": 2, "method": "list_apps" })).await;
        let apps = reply["result"]["apps"].as_array().expect("an app list");
        let expected = serde_json::to_value(list_all(&[custom_app()])).unwrap();
        assert_eq!(&Value::Array(apps.clone()), &expected);
        assert_eq!(apps.len(), crate::app_panel_apps::BUILTIN_APPS.len() + 1);
        let own = apps.last().unwrap();
        assert_eq!(own["id"], "custom-1");
        assert_eq!(own["exe_name"], "notes.exe");
        assert!(!reply.to_string().contains(r"C:\\Tools"), "no executable path is sent");
    });
}

#[test]
fn list_apps_reports_a_store_failure_as_internal_error() {
    block_on(async {
        let mut client = connect(shared_with(Err("disk gone".into())));
        client.hello().await;
        let reply = client.call(json!({ "id": 3, "method": "list_apps" })).await;
        assert_eq!(error_code(&reply), codes::INTERNAL_ERROR);
        assert!(reply["error"]["message"].as_str().unwrap().contains("disk gone"));
    });
}

#[test]
fn a_panicking_handler_is_an_internal_error_and_the_connection_survives() {
    block_on(async {
        let mut client = connect(shared());
        client.hello().await;
        let reply = client.call(json!({ "id": 4, "method": "boom" })).await;
        assert_eq!(error_code(&reply), codes::INTERNAL_ERROR);
        let echo = client.call(json!({ "id": 5, "method": "echo", "params": "ok" })).await;
        assert_eq!(echo["result"], "ok");
    });
}

#[test]
#[should_panic(expected = "registered twice")]
fn registering_a_name_twice_panics() {
    let mut registry = MethodRegistry::<FakeHost>::new();
    register_core(&mut registry);
    register_core(&mut registry);
}

#[test]
#[should_panic(expected = "handled by the bridge")]
fn hello_cannot_be_registered() {
    let mut registry = MethodRegistry::<FakeHost>::new();
    registry.register("hello", |_ctx: FakeHost, _params: Value| async move { Ok(Value::Null) });
}

#[test]
fn core_methods_are_list_apps() {
    // `app_methods()` itself is not called here: instantiating it for `tauri::AppHandle` links the
    // WebView runtime into the test binary, which then needs the common-controls manifest to start.
    let mut registry = MethodRegistry::<FakeHost>::new();
    register_core(&mut registry);
    assert_eq!(registry.names(), vec![LIST_APPS]);
}

#[test]
fn pipe_name_is_per_user_and_safe() {
    assert_eq!(server::pipe_name("alice", false), r"\\.\pipe\yerminal-bridge-alice");
    assert_eq!(server::pipe_name(r"dom\a b", false), r"\\.\pipe\yerminal-bridge-dom_a_b");
    assert_eq!(server::pipe_name("", false), r"\\.\pipe\yerminal-bridge-user");
}

#[test]
fn dev_channel_pipe_name_is_separate_from_the_release_one() {
    assert_eq!(server::pipe_name("alice", true), r"\\.\pipe\yerminal-bridge-alice-dev");
    assert_eq!(server::pipe_name("", true), r"\\.\pipe\yerminal-bridge-user-dev");
    assert_ne!(server::pipe_name("alice", true), server::pipe_name("alice", false));
}

#[test]
fn retry_bind_keeps_trying_until_the_endpoint_is_free() {
    let tries = std::cell::Cell::new(0);
    block_on(server::retry_bind("test-endpoint", std::time::Duration::from_millis(1), || {
        tries.set(tries.get() + 1);
        if tries.get() < 4 {
            Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, "taken"))
        } else {
            Ok(())
        }
    }));
    assert_eq!(tries.get(), 4);
}

#[cfg(windows)]
fn unique_suffix() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{}-{nanos}", std::process::id())
}

#[cfg(windows)]
#[test]
fn named_pipe_end_to_end_with_two_clients_and_a_single_owner() {
    use tokio::net::windows::named_pipe::ClientOptions;
    block_on(async {
        let name = format!(r"\\.\pipe\yerminal-bridge-test-{}", unique_suffix());
        server::listen_pipe(&name, shared()).expect("first instance");
        // A second yerminal cannot take the same pipe.
        assert!(server::listen_pipe(&name, shared()).is_err());

        let mut first = Client::new(ClientOptions::new().open(&name).expect("first client"));
        assert_eq!(first.hello().await["result"]["protocol"], PROTOCOL_VERSION);
        let mut second = Client::new(ClientOptions::new().open(&name).expect("second client"));
        assert_eq!(second.hello().await["result"]["app_version"], "9.9.9");

        let apps = second.call(json!({ "id": 1, "method": "list_apps" })).await;
        assert_eq!(apps["result"]["apps"].as_array().map(Vec::len), Some(crate::app_panel_apps::BUILTIN_APPS.len() + 1));
        let echo = first.call(json!({ "id": 2, "method": "echo", "params": "still here" })).await;
        assert_eq!(echo["result"], "still here");
    });
}

#[cfg(unix)]
#[test]
fn unix_socket_end_to_end_with_stale_file_cleanup() {
    use std::os::unix::fs::PermissionsExt;
    let base = tempfile::tempdir().expect("temp dir");
    let runtime = Some(base.path().as_os_str().to_owned());
    let path = server::socket_path(runtime.clone(), false).expect("a socket path");
    assert_eq!(path, base.path().join("yerminal").join("bridge.sock"));
    assert_eq!(server::socket_path(runtime.clone(), true).expect("a dev socket path"), base.path().join("yerminal").join("bridge-dev.sock"));
    assert!(server::socket_path(None, false).is_none());
    assert!(server::socket_path(Some(std::ffi::OsString::new()), true).is_none());

    // A socket file left by a dead yerminal.
    std::fs::create_dir(path.parent().unwrap()).unwrap();
    drop(std::os::unix::net::UnixListener::bind(&path).unwrap());
    assert!(path.exists());

    block_on(async {
        server::listen_socket(&path, shared()).expect("stale socket is replaced");
        let mode = std::fs::metadata(path.parent().unwrap()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
        // A live socket is not taken over.
        assert!(server::listen_socket(&path, shared()).is_err());

        let mut first = Client::new(tokio::net::UnixStream::connect(&path).await.expect("first client"));
        let mut second = Client::new(tokio::net::UnixStream::connect(&path).await.expect("second client"));
        assert_eq!(first.hello().await["result"]["protocol"], PROTOCOL_VERSION);
        assert_eq!(second.hello().await["result"]["app_version"], "9.9.9");
        let apps = first.call(json!({ "id": 1, "method": "list_apps" })).await;
        assert_eq!(apps["result"]["apps"].as_array().map(Vec::len), Some(crate::app_panel_apps::BUILTIN_APPS.len() + 1));
    });
}

#[cfg(unix)]
#[test]
fn unix_socket_path_that_is_not_a_socket_is_left_alone() {
    let base = tempfile::tempdir().expect("temp dir");
    let path = base.path().join("yerminal").join("bridge.sock");
    std::fs::create_dir(path.parent().unwrap()).unwrap();
    std::fs::write(&path, b"keep me").unwrap();
    block_on(async {
        assert!(server::listen_socket(&path, shared()).is_err());
    });
    assert_eq!(std::fs::read(&path).unwrap(), b"keep me");
}

#[test]
fn version_mismatch_points_at_the_older_side() {
    assert!(protocol::version_mismatch(PROTOCOL_VERSION).is_none());
    let newer = protocol::version_mismatch(PROTOCOL_VERSION + 1).unwrap();
    assert_eq!(newer.extra["update"], "yerminal");
    let older = protocol::version_mismatch(PROTOCOL_VERSION - 1).unwrap();
    assert_eq!(older.extra["update"], "mcp");
}
