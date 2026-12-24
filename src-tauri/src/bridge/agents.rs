//! The sub-agent methods of the bridge. The caller is the terminal the client process runs in
//! (found from the connection's peer process id); a client outside every terminal gets
//! `not_in_terminal`. A terminal sees and controls only the sub-agents it started (others:
//! `not_found`). The work is in [`crate::agents`].
//!
//! - `agent_spawn {task, tool?: "claude", cwd?, name?, model?, permission?: "ask"}` ->
//!   `{id, name, cwd, permission, permission_note?, model?}`; starts the agent profile `tool` in a new terminal with `task` as
//!   its first prompt (`agent-spawned`). `cwd` is absolute or relative to the caller's folder
//!   (default: the caller's folder). `permission` is `ask`, `edits`, `auto` or `full`; the
//!   reply names the level the sub-agent got, with a `permission_note` when `auto` runs as `edits`.
//!   `model` (1 to 64 of `A-Z a-z 0-9 . _ : / @ -`, no leading `-`) goes to the program through the
//!   profile's `model_flag`; `bad_request` when the profile has none or fixes its model. Errors:
//!   `unknown_profile`, `task_too_long`, `limit_reached` (too many running, see `[limits]`),
//!   `depth_limit` (the caller's agent tree is already `max_depth` deep), `permission_unsupported`
//!   (the profile has no flags for the level), `permission_not_allowed` with `reason`
//!   `above_parent` (above the level of the sub-agent that asks) or `ceiling` (above the profile's
//!   `max_permission`).
//! - `agent_list {recursive?: true}` -> `{agents: [agent]}`: every descendant of the caller, or only
//!   the direct sub-agents when `recursive` is false.
//! - `agent_status {id}` -> agent.
//!   An agent is `{id, name, tool, status, started_at, depth, parent, report?}`; `status` is
//!   `running`, `waiting`, `reported` or `exited`; `depth` is 1 for a sub-agent of a terminal;
//!   `parent` is the id of the terminal that started it.
//! - `agent_read {id, lines?: 40}` -> `{text}`: the last `lines` (at most 200) lines of the screen,
//!   as plain text.
//! - `agent_send {id, text}` -> `{sent: true}`: types `text`, then Enter, while its program runs
//!   (`not_found` when it has ended, `needs_confirmation` when it shows a menu).
//! - `agent_close {id}` -> `{closed: true}`: closes the sub-agent's terminal (running or finished)
//!   and removes its row (`agent-closed`); afterwards the id is `not_found`. Its subtree closes
//!   too by default; the reply then lists the closed descendants under `agents` (each with its
//!   `final_text` when it had one).
//! - `agent_wait {ids?, timeout_ms?: 55000}` -> `{done: [agent], running: [agent]}`: returns when a
//!   watched sub-agent that had not finished reports or exits, when a sub-agent further down
//!   opens or a direct one waits for a confirmation (then `done` may be empty), at once when none is unfinished, or after `timeout_ms` (at
//!   most 55000).
//! - `agent_report {status: done|blocked|failed, summary, to?}` -> `{accepted: true}`; called by the
//!   sub-agent itself (others: `not_a_sub_agent`). `summary` holds at most 8000 characters. The
//!   report goes to the parent unless `to` names an ancestor agent; a `to` that is not an ancestor
//!   fails with `bad_request`.
//!
//! Every reply to the terminal at the top of a tree also has `new_descendants: [{id, name, tool,
//! parent, depth}]` when its sub-agents opened agents it was not told of yet. Every reply to a
//! parent has `needs_confirmation: [{id, name}]` when one of its sub-agents began to wait for a
//! confirmation in its terminal.

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::Value;

use super::protocol::{codes, BridgeError};
use super::{MethodRegistry, MethodResult};
use crate::agents::host::AgentHost;
use crate::agents::notices;
use crate::agents::permission::{Level, AUTO_AS_EDITS_NOTE};
use crate::agents::registry::{Report, ReportStatus};
use crate::agents::service::{self, SpawnRequest};
use crate::agents::AgentError;

pub const AGENT_SPAWN: &str = "agent_spawn";
pub const AGENT_LIST: &str = "agent_list";
pub const AGENT_STATUS: &str = "agent_status";
pub const AGENT_READ: &str = "agent_read";
pub const AGENT_SEND: &str = "agent_send";
pub const AGENT_WAIT: &str = "agent_wait";
pub const AGENT_CLOSE: &str = "agent_close";
pub const AGENT_REPORT: &str = "agent_report";

/// Longest `agent_wait`, below the clients' request timeout.
pub const MAX_WAIT_MS: u64 = 55_000;

/// Registers the eight sub-agent methods.
pub fn register<C: AgentHost>(registry: &mut MethodRegistry<C>) {
    registry.register(AGENT_SPAWN, agent_spawn::<C>);
    registry.register(AGENT_LIST, agent_list::<C>);
    registry.register(AGENT_STATUS, agent_status::<C>);
    registry.register(AGENT_READ, agent_read::<C>);
    registry.register(AGENT_SEND, agent_send::<C>);
    registry.register(AGENT_WAIT, agent_wait::<C>);
    registry.register(AGENT_CLOSE, agent_close::<C>);
    registry.register(AGENT_REPORT, agent_report::<C>);
}

impl From<AgentError> for BridgeError {
    fn from(error: AgentError) -> Self {
        match error {
            AgentError::NotInTerminal => BridgeError::new(
                codes::NOT_IN_TERMINAL,
                "The caller does not run in a Yerminal terminal",
            ),
            AgentError::NotFound => BridgeError::new(codes::NOT_FOUND, "No such sub-agent of this terminal"),
            AgentError::AgentEnded => BridgeError::new(
                codes::NOT_FOUND,
                "The program of this sub-agent has ended, so nothing was typed; read its last screen with agent_read",
            ),
            AgentError::NeedsConfirmation => BridgeError::new(
                codes::NEEDS_CONFIRMATION,
                "The sub-agent is waiting for a confirmation in its terminal, so nothing was typed; the user must \
                 answer it there (agent_read shows it)",
            ),
            AgentError::LimitReached(m) => BridgeError::new(codes::LIMIT_REACHED, m),
            AgentError::TaskTooLong(m) => BridgeError::new(codes::TASK_TOO_LONG, m),
            AgentError::NotASubAgent => {
                BridgeError::new(codes::NOT_A_SUB_AGENT, "Only a sub-agent terminal can report")
            }
            AgentError::DepthLimit(m) => BridgeError::new(codes::DEPTH_LIMIT, m),
            AgentError::UnknownProfile(tool) => {
                BridgeError::new(codes::UNKNOWN_PROFILE, format!("No agent profile named `{tool}`"))
            }
            AgentError::PermissionUnsupported(m) => BridgeError::new(codes::PERMISSION_UNSUPPORTED, m),
            AgentError::PermissionNotAllowed(reason, m) => {
                BridgeError::new(codes::PERMISSION_NOT_ALLOWED, m).with("reason", reason.as_str())
            }
            AgentError::BadRequest(m) => BridgeError::bad_request(m),
            AgentError::Internal(m) => BridgeError::internal(m),
        }
    }
}

fn parse<T: DeserializeOwned>(method: &str, params: Value) -> Result<T, BridgeError> {
    serde_json::from_value(params).map_err(|e| BridgeError::bad_request(format!("Bad {method} params: {e}")))
}

/// Runs `work` for the caller's terminal off the connection task (process lookups, starting a
/// terminal and rendering a screen all block).
async fn for_caller<C, T, F>(ctx: C, work: F) -> Result<T, BridgeError>
where
    C: AgentHost,
    T: Send + 'static,
    F: FnOnce(&C, &str) -> Result<T, AgentError> + Send + 'static,
{
    let pid = super::current_peer_pid();
    tokio::task::spawn_blocking(move || {
        let terminal = pid.and_then(|pid| ctx.terminal_of(pid)).ok_or(AgentError::NotInTerminal)?;
        work(&ctx, &terminal)
    })
    .await
    .map_err(|_| BridgeError::internal("The sub-agent request failed"))?
    .map_err(BridgeError::from)
}

/// [`for_caller`] for work that answers the request: the reply also carries the caller's news.
async fn reply_to_caller<C, F>(ctx: C, work: F) -> MethodResult
where
    C: AgentHost,
    F: FnOnce(&C, &str) -> Result<Value, AgentError> + Send + 'static,
{
    for_caller(ctx, move |host, caller| work(host, caller).map(|reply| notices::attach(host, caller, reply))).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SpawnParams {
    task: String,
    #[serde(default)]
    tool: Option<String>,
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    permission: Level,
}

async fn agent_spawn<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let p: SpawnParams = parse(AGENT_SPAWN, params)?;
    let (permission, model) = (p.permission, p.model);
    let request =
        SpawnRequest { task: p.task, tool: p.tool, cwd: p.cwd, name: p.name, model: model.clone(), permission };
    reply_to_caller(ctx, move |host, parent| {
        let record = service::spawn(host, parent, request)?;
        let mut reply = serde_json::json!({
            "id": record.id,
            "name": record.name,
            "cwd": record.cwd,
            "permission": record.permission.as_str(),
        });
        if record.permission != permission {
            reply["permission_note"] = AUTO_AS_EDITS_NOTE.into();
        }
        if let Some(model) = model {
            reply["model"] = model.into();
        }
        Ok(reply)
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListParams {
    /// Every descendant unless `false`.
    #[serde(default)]
    recursive: Option<bool>,
}

async fn agent_list<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let params = if params.is_null() { Value::Object(Default::default()) } else { params };
    let ListParams { recursive } = parse(AGENT_LIST, params)?;
    reply_to_caller(ctx, move |host, parent| {
        Ok(match recursive {
            Some(recursive) => service::list_with(host, parent, recursive),
            None => service::list(host, parent),
        })
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IdParams {
    id: String,
}

async fn agent_status<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let IdParams { id } = parse(AGENT_STATUS, params)?;
    reply_to_caller(ctx, move |host, parent| service::status(host, parent, &id)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadParams {
    id: String,
    #[serde(default)]
    lines: Option<usize>,
}

async fn agent_read<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let ReadParams { id, lines } = parse(AGENT_READ, params)?;
    reply_to_caller(ctx, move |host, parent| service::read(host, parent, &id, lines)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SendParams {
    id: String,
    text: String,
}

async fn agent_send<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let SendParams { id, text } = parse(AGENT_SEND, params)?;
    reply_to_caller(ctx, move |host, parent| service::send(host, parent, &id, &text)).await
}

async fn agent_close<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let IdParams { id } = parse(AGENT_CLOSE, params)?;
    reply_to_caller(ctx, move |host, parent| service::close(host, parent, &id)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WaitParams {
    #[serde(default)]
    ids: Option<Vec<String>>,
    #[serde(default)]
    timeout_ms: Option<u64>,
}

async fn agent_wait<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let params = if params.is_null() { Value::Object(Default::default()) } else { params };
    let WaitParams { ids, timeout_ms } = parse(AGENT_WAIT, params)?;
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(MAX_WAIT_MS).min(MAX_WAIT_MS));
    let (host, parent) = for_caller(ctx, |host, parent| Ok((host.clone(), parent.to_owned()))).await?;
    let reply = service::wait(&host, &parent, ids, timeout).await?;
    Ok(notices::attach(&host, &parent, reply))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReportParams {
    status: ReportStatus,
    summary: String,
    #[serde(default)]
    to: Option<String>,
}

async fn agent_report<C: AgentHost>(ctx: C, params: Value) -> MethodResult {
    let ReportParams { status, summary, to } = parse(AGENT_REPORT, params)?;
    reply_to_caller(ctx, move |host, child| {
        service::report_to(host, child, Report { status, summary }, to.as_deref())
    })
    .await
}
