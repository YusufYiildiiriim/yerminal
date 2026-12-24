//! Wire format of the bridge: one JSON value per line (UTF-8, ended by `\n`).
//!
//! Request: `{"id": <string|number>, "method": "<name>", "params": <any, optional>}`.
//! Reply: `{"id": <same id>, "result": <any>}` or `{"id": <same id|null>, "error": {"code": "...",
//! "message": "...", ...extra fields}}`.
//!
//! The first request of a connection must be `hello`; see [`Hello`] and [`HelloResult`].
//! Every error code the bridge sends lives in [`codes`] (the public protocol document is written
//! from that list).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Protocol version spoken by this build. Raised only on a breaking change of the wire format or
/// of an existing method; adding a method does not raise it (`hello` lists the methods).
pub const PROTOCOL_VERSION: u64 = 1;

/// Longest accepted line in bytes, without the ending `\n`. A longer line is answered with
/// [`codes::LINE_TOO_LONG`] and the connection is closed.
pub const MAX_LINE_BYTES: usize = 64 * 1024;

/// Name of the handshake method (handled by the server itself, not by the method registry).
pub const HELLO: &str = "hello";

/// Error codes (the `error.code` field). The only place they are spelled out.
pub mod codes {
    /// The line is not valid UTF-8 JSON, or the request or its params do not have the expected shape.
    pub const BAD_REQUEST: &str = "bad_request";
    /// No method with that name is registered.
    pub const UNKNOWN_METHOD: &str = "unknown_method";
    /// A method other than `hello` was called before the handshake.
    pub const HELLO_REQUIRED: &str = "hello_required";
    /// The client speaks another protocol version. Extra field `update`: `"yerminal"` (the app is
    /// older than the client) or `"mcp"` (the client is older). Extra field `protocol`: the app's
    /// version. The connection is closed after this reply.
    pub const PROTOCOL_MISMATCH: &str = "protocol_mismatch";
    /// The line is longer than [`super::MAX_LINE_BYTES`]. The connection is closed after this reply.
    pub const LINE_TOO_LONG: &str = "line_too_long";
    /// The method failed inside yerminal (for example the app list could not be read).
    pub const INTERNAL_ERROR: &str = "internal_error";
    /// The method is not available on this platform (for example `add_app` on Linux).
    pub const UNSUPPORTED_PLATFORM: &str = "unsupported_platform";
    /// Another `add_app` request is already waiting for the user's approval.
    pub const BUSY: &str = "busy";
    /// The user cancelled the approval, closed its window, or let it time out.
    pub const REJECTED: &str = "rejected";
    /// The app (the same executable or the same address) is already in the list.
    pub const DUPLICATE: &str = "duplicate";
    /// A named thing does not exist (a design round, an element of the UI index, an app of the dock).
    pub const NOT_FOUND: &str = "not_found";
    /// Design mode is not open for the project (no `design_open` yet).
    pub const NO_SESSION: &str = "no_session";
    /// `design_open` could not start the program named by `target.command` (not found, not allowed).
    pub const LAUNCH_FAILED: &str = "launch_failed";
    /// The program named by `target.command` started but showed no window in time; it was stopped.
    pub const NO_WINDOW: &str = "no_window";
    /// An `agent_*` call came from a process that does not run inside a Yerminal terminal.
    pub const NOT_IN_TERMINAL: &str = "not_in_terminal";
    /// The sub-agent's program shows a menu (folder trust, permission, a question); nothing was typed.
    pub const NEEDS_CONFIRMATION: &str = "needs_confirmation";
    /// The calling terminal already has the most sub-agents it may run at once.
    pub const LIMIT_REACHED: &str = "limit_reached";
    /// The `agent_spawn` task does not fit on the command line of the agent program.
    pub const TASK_TOO_LONG: &str = "task_too_long";
    /// `agent_report` came from a terminal that is not a sub-agent.
    pub const NOT_A_SUB_AGENT: &str = "not_a_sub_agent";
    /// `agent_spawn` from a sub-agent at the deepest level the `[limits]` of `agents.toml` allow
    /// (`max_depth`); the message names the limit.
    pub const DEPTH_LIMIT: &str = "depth_limit";
    /// `agent_spawn` named a tool that has no agent profile.
    pub const UNKNOWN_PROFILE: &str = "unknown_profile";
    /// The `agent_spawn` profile has no flags for the asked `permission` level.
    pub const PERMISSION_UNSUPPORTED: &str = "permission_unsupported";
    /// The `agent_spawn` `permission` level is not allowed. Extra field `reason`: `ceiling` (above
    /// the profile's `max_permission`) or `not_isolated` (`full` outside `.temp` or a linked Git
    /// worktree). The level is never lowered silently.
    pub const PERMISSION_NOT_ALLOWED: &str = "permission_not_allowed";
}

/// Which side has to be updated after a [`codes::PROTOCOL_MISMATCH`].
pub const UPDATE_YERMINAL: &str = "yerminal";
pub const UPDATE_MCP: &str = "mcp";

/// The `error` object of a reply. `extra` fields are flattened next to `code` and `message`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BridgeError {
    pub code: &'static str,
    pub message: String,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl BridgeError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), extra: Map::new() }
    }

    /// Adds an extra field to the error object.
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.extra.insert(key.to_owned(), value.into());
        self
    }

    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(codes::BAD_REQUEST, message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(codes::INTERNAL_ERROR, message)
    }
}

/// One reply line.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Response {
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<BridgeError>,
}

impl Response {
    pub fn ok(id: Value, result: Value) -> Self {
        Self { id, result: Some(result), error: None }
    }

    pub fn err(id: Value, error: BridgeError) -> Self {
        Self { id, result: None, error: Some(error) }
    }
}

/// A parsed request line.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub id: Value,
    pub method: String,
    /// `null` when the request has no `params`.
    pub params: Value,
}

/// Parses one line (without its `\n`). On failure returns the reply to send: its id is the
/// request's id when that much could be read, `null` otherwise.
pub fn parse_request(line: &[u8]) -> Result<Request, Box<Response>> {
    let refuse = |id: Value, message: String| Box::new(Response::err(id, BridgeError::bad_request(message)));
    let value: Value =
        serde_json::from_slice(line).map_err(|e| refuse(Value::Null, format!("Not valid JSON: {e}")))?;
    let Value::Object(mut object) = value else {
        return Err(refuse(Value::Null, "A request must be a JSON object".into()));
    };
    let id = match object.remove("id") {
        Some(id @ (Value::String(_) | Value::Number(_))) => id,
        _ => return Err(refuse(Value::Null, "A request needs an `id` (string or number)".into())),
    };
    let method = match object.remove("method") {
        Some(Value::String(method)) => method,
        _ => return Err(refuse(id, "A request needs a `method` string".into())),
    };
    let params = object.remove("params").unwrap_or(Value::Null);
    Ok(Request { id, method, params })
}

/// Params of `hello`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Hello {
    pub protocol: u64,
    /// Client name, for example `yerminal-mcp`.
    pub client: String,
    pub client_version: String,
}

/// Result of `hello`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct HelloResult {
    pub protocol: u64,
    pub app_version: String,
    /// Registered method names, sorted (`hello` itself is not listed).
    pub methods: Vec<&'static str>,
}

/// The mismatch error for a client speaking `client_protocol`, or `None` when it matches.
pub fn version_mismatch(client_protocol: u64) -> Option<BridgeError> {
    if client_protocol == PROTOCOL_VERSION {
        return None;
    }
    let update = if client_protocol > PROTOCOL_VERSION { UPDATE_YERMINAL } else { UPDATE_MCP };
    Some(
        BridgeError::new(
            codes::PROTOCOL_MISMATCH,
            format!("Protocol {client_protocol} is not supported; yerminal speaks protocol {PROTOCOL_VERSION}. Update {update}."),
        )
        .with("update", update)
        .with("protocol", PROTOCOL_VERSION),
    )
}
