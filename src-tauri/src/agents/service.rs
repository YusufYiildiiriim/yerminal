//! The sub-agent operations behind the `agent_*` bridge methods, for a caller terminal that the
//! bridge already resolved. Ownership: a terminal sees and controls the sub-agents it started and
//! everything below them.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

use super::host::{AgentHost, ResolvedProfile, StartSpec};
use super::notices;
use super::permission::{self, Level, NotAllowed, PermissionError};
use super::registry::{AgentRecord, AgentStatus, RegistryError, Report, ReportStatus};
use super::screen::{last_lines, DEFAULT_LINES, MAX_LINES};
use super::spawn::{display_name, task_args, TaskError};
use super::AgentError;

/// Event: a sub-agent terminal was started; the page lists it under its parent terminal.
pub const SPAWNED_EVENT: &str = "agent-spawned";
/// Event: a sub-agent terminal was closed through `agent_close`; the page drops its row.
pub const CLOSED_EVENT: &str = "agent-closed";
/// Event: a sub-agent's status changed.
pub const STATUS_EVENT: &str = "agent-status";
/// Tool used when `agent_spawn` names none.
pub const DEFAULT_TOOL: &str = "claude";
/// Environment variable a sub-agent gets: the session id of the terminal that started it.
pub const PARENT_ENV: &str = "YERMINAL_PARENT_SESSION_ID";
/// Most characters of an `agent_report` summary.
pub const MAX_SUMMARY_CHARS: usize = 8_000;

impl From<RegistryError> for AgentError {
    fn from(error: RegistryError) -> Self {
        match error {
            RegistryError::Depth { max } => AgentError::DepthLimit(format!(
                "The agent tree may be at most {max} levels deep; this agent cannot start sub-agents of its own"
            )),
            RegistryError::Limit(message) => AgentError::LimitReached(message),
            RegistryError::NotFound => AgentError::NotFound,
            RegistryError::NotASubAgent => AgentError::NotASubAgent,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct SpawnRequest {
    pub task: String,
    pub tool: Option<String>,
    pub cwd: Option<String>,
    pub name: Option<String>,
    /// How much the sub-agent may do without asking (default `ask`).
    pub permission: Level,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// A new terminal id: ASCII letters, digits and `-`, unique in this run.
fn new_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("agent-{:x}-{}", now_ms(), NEXT.fetch_add(1, Ordering::Relaxed))
}

/// The `agent-status` payload: `{id, status, report?}`.
pub fn status_payload(record: &AgentRecord) -> Value {
    let mut payload = json!({ "id": record.id, "status": record.status });
    if let Some(report) = &record.report {
        payload["report"] = json!(report);
    }
    payload
}

/// Refuses a level above the one `parent` has, when `parent` is a sub-agent itself: a sub-agent
/// cannot get around its own limits through a child.
fn check_parent_level<H: AgentHost>(host: &H, parent: &str, level: Level) -> Result<(), AgentError> {
    match host.registry().find(parent) {
        Some(own) if level > own.permission => Err(AgentError::PermissionNotAllowed(
            NotAllowed::AboveParent,
            format!(
                "This agent runs with the permission level `{}` and cannot start a sub-agent with `{}`",
                own.permission.as_str(),
                level.as_str()
            ),
        )),
        _ => Ok(()),
    }
}

/// The flags that give a sub-agent of `profile` in `cwd` the level `level`; refused, never
/// lowered, when the profile cannot or may not.
fn permission_args<H: AgentHost>(
    host: &H,
    profile: &ResolvedProfile,
    level: Level,
    cwd: &str,
) -> Result<Vec<String>, AgentError> {
    let name = level.as_str();
    permission::args_for(level, &profile.permission_args, profile.max_permission, || host.is_isolated_dir(cwd)).map_err(
        |error| match error {
            PermissionError::Unsupported => AgentError::PermissionUnsupported(format!(
                "The agent profile `{}` has no flags for the permission level `{name}`",
                profile.id
            )),
            PermissionError::NotAllowed(NotAllowed::Ceiling) => AgentError::PermissionNotAllowed(
                NotAllowed::Ceiling,
                format!(
                    "The agent profile `{}` allows at most the permission level `{}`; set `max_permission` to raise it",
                    profile.id,
                    profile.max_permission.as_str()
                ),
            ),
            PermissionError::NotAllowed(reason) => AgentError::PermissionNotAllowed(
                reason,
                format!("The permission level `{name}` needs a folder under `.temp` or a linked Git worktree; `{cwd}` is neither"),
            ),
        },
    )
}

/// Starts a sub-agent of `parent` running `request.task`; emits `agent-spawned`.
pub fn spawn<H: AgentHost>(host: &H, parent: &str, request: SpawnRequest) -> Result<AgentRecord, AgentError> {
    let registry = host.registry();
    check_parent_level(host, parent, request.permission)?;
    let tool = request.tool.as_deref().unwrap_or(DEFAULT_TOOL).to_owned();
    let profile = host
        .resolve_profile(&tool)
        .map_err(AgentError::Internal)?
        .ok_or_else(|| AgentError::UnknownProfile(tool.clone()))?;
    let base = host.working_directory(parent).unwrap_or_default();
    let wanted = match request.cwd.as_deref().filter(|c| !c.trim().is_empty()) {
        Some(cwd) if std::path::Path::new(cwd).is_absolute() || base.is_empty() => cwd.to_owned(),
        Some(cwd) => std::path::Path::new(&base).join(cwd).to_string_lossy().into_owned(),
        None => base,
    };
    let cwd = host.resolve_directory(&wanted).map_err(AgentError::BadRequest)?;
    let permission_args = permission_args(host, &profile, request.permission, &cwd)?;
    // Permission flags, then the prompt flag (when the profile has one), then the task; all of
    // them count toward the length.
    let flag: Vec<String> = permission_args.into_iter().chain(profile.prompt_flag.iter().cloned()).collect();
    let checked: Vec<String> = profile.args.iter().chain(&flag).cloned().collect();
    let task_arg = task_args(&profile.executable, &checked, &request.task).map_err(|error| match error {
        TaskError::Empty => AgentError::BadRequest("The task is empty".to_owned()),
        TaskError::TooLong { length, limit } => {
            AgentError::TaskTooLong(format!("The command line would be {length} characters; at most {limit} fit"))
        }
    })?;
    let args: Vec<String> = flag.into_iter().chain(task_arg).collect();
    let record = AgentRecord {
        id: new_id(),
        parent: parent.to_owned(),
        name: display_name(request.name.as_deref(), &request.task),
        tool: profile.id.clone(),
        cwd: cwd.clone(),
        permission: request.permission,
        started_at: now_ms(),
        status: AgentStatus::Running,
        report: None,
        final_text: None,
    };
    registry.add(record.clone(), &host.limits())?;
    let spec = StartSpec {
        id: record.id.clone(),
        profile_id: profile.id,
        cwd,
        env: vec![(PARENT_ENV.to_owned(), parent.to_owned())],
        args,
    };
    if let Err(error) = host.start(&spec) {
        registry.remove(&record.id);
        return Err(AgentError::Internal(format!("Could not start the sub-agent: {error}")));
    }
    host.emit(
        SPAWNED_EVENT,
        json!({
            "id": record.id,
            "parentId": record.parent,
            "name": record.name,
            "profileId": record.tool,
            "workingDirectory": record.cwd,
        }),
    );
    notices::announce(host, &record);
    Ok(record)
}

/// The views of `records`; how they finished counts as read, so their queued notices are withdrawn.
pub fn views_read<H: AgentHost>(host: &H, parent: &str, records: &[AgentRecord]) -> Vec<Value> {
    for record in records.iter().filter(|r| r.finished()) {
        host.withdraw_line(parent, &record.id);
    }
    let registry = host.registry();
    records
        .iter()
        .map(|record| {
            let mut view = record.view();
            view["depth"] = json!(registry.depth_of(&record.id));
            view["parent"] = json!(record.parent);
            view
        })
        .collect()
}

/// The direct sub-agents of `parent`.
pub fn list<H: AgentHost>(host: &H, parent: &str) -> Value {
    list_with(host, parent, false)
}

/// The sub-agents of `parent`: the direct ones, or every descendant when `recursive`.
pub fn list_with<H: AgentHost>(host: &H, parent: &str, recursive: bool) -> Value {
    let registry = host.registry();
    let records = if recursive { registry.descendants(parent) } else { registry.children(parent) };
    json!({ "agents": views_read(host, parent, &records) })
}

pub fn status<H: AgentHost>(host: &H, parent: &str, id: &str) -> Result<Value, AgentError> {
    let record = host.registry().owned(parent, id)?;
    Ok(views_read(host, parent, &[record]).remove(0))
}

/// The last `lines` lines the sub-agent's terminal shows (or showed when it exited).
pub fn read<H: AgentHost>(host: &H, parent: &str, id: &str, lines: Option<usize>) -> Result<Value, AgentError> {
    let record = host.registry().owned(parent, id)?;
    let lines = lines.unwrap_or(DEFAULT_LINES).clamp(1, MAX_LINES);
    let text = match host.screen(id) {
        Some(source) => last_lines(source.data.as_bytes(), source.cols, source.rows, lines),
        None => {
            let kept = record.final_text.unwrap_or_default();
            let all: Vec<&str> = kept.lines().collect();
            all[all.len().saturating_sub(lines)..].join("\n")
        }
    };
    Ok(json!({ "text": text }))
}

/// Types `text` into the sub-agent's terminal and submits it.
pub fn send<H: AgentHost>(host: &H, parent: &str, id: &str, text: &str) -> Result<Value, AgentError> {
    let record = host.registry().owned(parent, id)?;
    if record.status == AgentStatus::Exited || host.is_running(id) != Some(true) {
        return Err(AgentError::NotFound);
    }
    host.write_line(id, text).map_err(AgentError::Internal)?;
    Ok(json!({ "sent": true }))
}

/// What a closed descendant showed last: the kept text, or the screen it still had.
fn last_text<H: AgentHost>(host: &H, record: &AgentRecord) -> Option<String> {
    record.final_text.clone().or_else(|| {
        host.screen(&record.id).map(|source| last_lines(source.data.as_bytes(), source.cols, source.rows, MAX_LINES))
    })
}

/// `agent_close`: closes the sub-agent terminal `id` below `caller` (running or finished) like
/// the user closing it, and forgets it; emits `agent-closed` for each closed terminal. With
/// `close_cascade` its whole subtree closes first, children before parents, and the reply lists
/// them with their reports and last text under `agents`; without, its children move to its
/// parent. The records are taken out of the registry before the terminals close, so the watcher
/// never reports those exits. When a terminal does not close, it and the ones not yet closed go
/// back and any queued notice stays.
pub fn close<H: AgentHost>(host: &H, caller: &str, id: &str) -> Result<Value, AgentError> {
    let registry = host.registry();
    let taken = registry.take(caller, id, host.limits().close_cascade)?;
    let reparented = taken.reparented;
    let mut entries = taken.entries;
    let mut closed_below: Vec<Value> = Vec::new();
    let total = entries.len();
    for index in 0..total {
        let record = entries[0].1.clone();
        let text = last_text(host, &record);
        if let Err(error) = host.close(&record.id) {
            registry.restore(entries, &reparented);
            registry.wake();
            return Err(AgentError::Internal(format!("Could not close the sub-agent: {error}")));
        }
        entries.remove(0);
        host.withdraw_line(&record.parent, &record.id);
        notices::forget(host, caller, &record.id);
        host.emit(CLOSED_EVENT, json!({ "id": record.id, "parentId": record.parent }));
        if index + 1 < total {
            let mut view = record.view();
            if let Some(text) = text {
                view["final_text"] = json!(text);
            }
            closed_below.push(view);
        }
    }
    registry.wake();
    let mut reply = json!({ "closed": true });
    if !closed_below.is_empty() {
        reply["agents"] = json!(closed_below);
    }
    Ok(reply)
}

/// `agent_wait`: `{done: [agent], running: [agent]}` once a watched sub-agent finishes,
/// a sub-agent further down opens (see [`notices`]) or `timeout` passes.
pub async fn wait<H: AgentHost>(
    host: &H,
    parent: &str,
    ids: Option<Vec<String>>,
    timeout: Duration,
) -> Result<Value, AgentError> {
    let registry = host.registry();
    let (done, running) = registry.wait(parent, ids.as_deref(), timeout, || notices::pending(host, parent)).await?;
    Ok(json!({ "done": views_read(host, parent, &done), "running": views_read(host, parent, &running) }))
}

/// The line typed into the parent's terminal when a sub-agent finished (English, one line).
pub fn report_line(record: &AgentRecord) -> String {
    let AgentRecord { id, name, .. } = record;
    let outcome = match record.report.as_ref().map(|report| report.status) {
        Some(ReportStatus::Done) => "finished",
        Some(ReportStatus::Blocked) => "is blocked",
        Some(ReportStatus::Failed) => "could not finish",
        None => return format!("{name} closed without a report. Read its screen with agent_read ({id})."),
    };
    format!("{name} {outcome}. Read its report with agent_status ({id}).")
}

/// `agent_report` from the sub-agent terminal `child` to its parent; see [`report_to`].
pub fn report<H: AgentHost>(host: &H, child: &str, report: Report) -> Result<Value, AgentError> {
    report_to(host, child, report, None)
}

/// `agent_report` from the sub-agent terminal `child`: queues the notice for the parent, or for
/// the ancestor `to` when given, stores the report, wakes the waiters and emits `agent-status`.
/// The notice comes first: a waiter that reads the report at once then withdraws it.
pub fn report_to<H: AgentHost>(host: &H, child: &str, report: Report, to: Option<&str>) -> Result<Value, AgentError> {
    if report.summary.chars().count() > MAX_SUMMARY_CHARS {
        return Err(AgentError::BadRequest(format!("The summary is longer than {MAX_SUMMARY_CHARS} characters")));
    }
    let registry = host.registry();
    if let Some(to) = to {
        if !registry.is_sub_agent(child) {
            return Err(AgentError::NotASubAgent);
        }
        if !registry.is_ancestor(to, child) {
            return Err(AgentError::BadRequest(format!("`{to}` is not an ancestor of this agent")));
        }
    }
    let mut announced = registry.find(child).ok_or(AgentError::NotASubAgent)?;
    announced.report = Some(report.clone());
    let reader = to.unwrap_or(&announced.parent);
    host.queue_line(reader, child, &report_line(&announced));
    let record = registry.report(child, report).inspect_err(|_| host.withdraw_line(reader, child))?;
    host.emit(STATUS_EVENT, status_payload(&record));
    Ok(json!({ "accepted": true }))
}
