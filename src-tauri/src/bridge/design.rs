//! The design methods of the bridge: `design_open`, `design_get_round`, `design_resolve`,
//! `design_highlight` and `design_index_link`. Every request names the `project` (an absolute
//! path; the project root is the first folder at or above it that holds `.git`) and nothing
//! else outside the listed fields (`bad_request`). The work is in [`crate::design`].
//!
//! - `design_open {project, target?: {app_id} | {url} | {command, args?, cwd?}}` -> `{project,
//!   session: true, pending: [n], launched?: {app_id, pid}}`; asks the page to open design mode
//!   (`design-open`). `target` holds exactly one of the three. Unknown `app_id`: `not_found`. `url`:
//!   http(s) only, plain http only on `localhost`/`127.0.0.1` (the design area shows the page
//!   itself; the agent starts its dev server first). `command`: Yerminal starts the program (no
//!   shell; `cwd` absolute or relative to the project, default the project) and waits for its
//!   window: it could not start: `launch_failed`; no window in time: `no_window` (it was stopped);
//!   not Windows: `unsupported_platform`.
//! - `design_get_round {project, n?}` -> `{round}`; no `n`: the newest open round. Items carry the
//!   `ref` and `stale` of their element. No such round: `not_found`.
//! - `design_get_skill {project}` -> `{name, content}` or `null`: the UI design skill of the project
//!   (the text, or the file behind its path read now; over 64 KB: `bad_request`). `design_get_round`
//!   also answers `skill_name` when a skill is attached.
//! - `design_resolve {project, n, note, items?: [id]}` -> `{n, status, done: [id]}`; no `items`:
//!   all done. Calling it again updates the note (`design-round-changed`).
//! - `design_highlight {project, el? | area?, label?}` -> `{shown: true}`; exactly one of `el` and
//!   `area`; no open session for the project: `no_session` (`design-highlight`).
//! - `design_index_link {project, el, ref}` -> `{el, ref, stale: false}`; unknown `el`: `not_found`.

use std::path::Path;

use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

use super::protocol::{codes, BridgeError};
use super::{MethodRegistry, MethodResult};
use crate::design::index::{link_element, refresh_refs};
use crate::design::launch::{self, LaunchError};
use crate::design::model::{check_text, is_element_id, Rect01};
use crate::design::rounds::{get_round, open_numbers, resolve_round};
use crate::design::skill::{get_skill, load_skill};
use crate::design::session::{self, OpenTarget, Session};
use crate::design::{resolve_project, DesignError, DesignHost, Project};

pub const DESIGN_OPEN: &str = "design_open";
pub const DESIGN_GET_ROUND: &str = "design_get_round";
pub const DESIGN_GET_SKILL: &str = "design_get_skill";
pub const DESIGN_RESOLVE: &str = "design_resolve";
pub const DESIGN_HIGHLIGHT: &str = "design_highlight";
pub const DESIGN_INDEX_LINK: &str = "design_index_link";

pub const OPEN_EVENT: &str = "design-open";
pub const HIGHLIGHT_EVENT: &str = "design-highlight";
pub use crate::design::commands::ROUND_CHANGED_EVENT;

/// Registers the six design methods.
pub fn register<C: DesignHost>(registry: &mut MethodRegistry<C>) {
    registry.register(DESIGN_OPEN, design_open::<C>);
    registry.register(DESIGN_GET_ROUND, design_get_round::<C>);
    registry.register(DESIGN_GET_SKILL, design_get_skill::<C>);
    registry.register(DESIGN_RESOLVE, design_resolve::<C>);
    registry.register(DESIGN_HIGHLIGHT, design_highlight::<C>);
    registry.register(DESIGN_INDEX_LINK, design_index_link::<C>);
}

impl From<DesignError> for BridgeError {
    fn from(error: DesignError) -> Self {
        match error {
            DesignError::BadInput(m) => BridgeError::bad_request(m),
            DesignError::NotFound(m) => BridgeError::new(codes::NOT_FOUND, m),
            DesignError::Io(m) => BridgeError::internal(m),
        }
    }
}

impl From<LaunchError> for BridgeError {
    fn from(error: LaunchError) -> Self {
        match error {
            LaunchError::Spawn(m) => BridgeError::new(codes::LAUNCH_FAILED, m),
            LaunchError::NoWindow(m) => BridgeError::new(codes::NO_WINDOW, m),
            LaunchError::Unsupported(m) => BridgeError::new(codes::UNSUPPORTED_PLATFORM, m),
        }
    }
}

fn parse<T: DeserializeOwned>(method: &str, params: Value) -> Result<T, BridgeError> {
    serde_json::from_value(params).map_err(|e| BridgeError::bad_request(format!("Bad {method} params: {e}")))
}

fn data_dir<C: DesignHost>(ctx: &C) -> Result<std::path::PathBuf, BridgeError> {
    ctx.data_dir().map_err(|e| BridgeError::internal(format!("Cannot find the app data folder: {e}")))
}

/// Runs blocking file work off the connection task.
async fn blocking<T, F>(work: F) -> Result<T, BridgeError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, BridgeError> + Send + 'static,
{
    tokio::task::spawn_blocking(work).await.map_err(|_| BridgeError::internal("The design request failed"))?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenParams {
    project: String,
    #[serde(default)]
    target: Option<Value>,
}

/// Reads `target`: an object with exactly one of `app_id`, `url` and `command`.
fn open_target(raw: Option<Value>) -> Result<Option<OpenTarget>, BridgeError> {
    let Some(raw) = raw.filter(|v| !v.is_null()) else { return Ok(None) };
    let Some(fields) = raw.as_object() else {
        return Err(BridgeError::bad_request("`target` must be an object"));
    };
    let kinds = ["app_id", "url", "command"].iter().filter(|k| fields.contains_key(**k)).count();
    if kinds != 1 {
        return Err(BridgeError::bad_request("`target` needs exactly one of `app_id`, `url` and `command`"));
    }
    serde_json::from_value(raw).map(Some).map_err(|e| BridgeError::bad_request(format!("Bad target: {e}")))
}

/// A page the design area can show: http(s); plain http only on this machine (the frame policy
/// of the app allows nothing else).
fn check_url(url: &str) -> Result<(), BridgeError> {
    let url = crate::app_panel_apps::clean_url(url).map_err(|e| BridgeError::bad_request(format!("target.url: {e}")))?;
    let lower = url.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("http://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let host_port = authority.rsplit('@').next().unwrap_or(authority);
        let host = host_port.rsplit_once(':').map_or(host_port, |(h, _)| h);
        if host != "localhost" && host != "127.0.0.1" {
            return Err(BridgeError::bad_request(
                "target.url: plain http is only allowed for localhost and 127.0.0.1; use https",
            ));
        }
    }
    Ok(())
}

async fn design_open<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: OpenParams = parse(DESIGN_OPEN, params)?;
    let target = open_target(params.target)?;
    let client = super::current_client();
    let caller_pid = super::current_peer_pid();
    blocking(move || {
        let project = resolve_project(&params.project)?;
        if !Path::new(params.project.trim()).is_dir() {
            return Err(BridgeError::bad_request("`project` is not a folder"));
        }
        let pending = open_numbers(&data_dir(&ctx)?, &project.key)?;
        let mut shown = target.as_ref().map(|t| json!(t));
        let mut launched = None;
        match &target {
            Some(OpenTarget::App { app_id }) if !ctx.app_exists(app_id) => {
                return Err(BridgeError::new(codes::NOT_FOUND, format!("There is no app `{app_id}` in the dock")));
            }
            Some(OpenTarget::Url { url }) => check_url(url)?,
            Some(OpenTarget::Command { command, args, cwd }) => {
                let spec = launch::validate(command, args, cwd.as_deref(), &project.root)?;
                let started = ctx.launch(&spec)?;
                let id = launch::remember(started);
                shown = Some(json!({ "app_id": id, "name": spec.name(), "launched": true }));
                launched = Some(json!({ "app_id": id, "pid": started.pid }));
            }
            _ => {}
        }
        let root = project.root_text();
        let terminal_id = caller_pid.and_then(|pid| crate::design::caller::terminal_of(&ctx, pid));
        session::set(Session { project_key: project.key, root: root.clone(), client, caller_pid, terminal_id, target });
        ctx.emit(OPEN_EVENT, json!({ "project": root, "target": shown, "pending": pending }));
        let mut reply = json!({ "project": root, "session": true, "pending": pending });
        if let Some(launched) = launched {
            reply["launched"] = launched;
        }
        Ok(reply)
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GetRoundParams {
    project: String,
    #[serde(default)]
    n: Option<u32>,
}

async fn design_get_round<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: GetRoundParams = parse(DESIGN_GET_ROUND, params)?;
    blocking(move || {
        let project = resolve_project(&params.project)?;
        let dir = data_dir(&ctx)?;
        let mut round = get_round(&dir, &project.key, params.n)?;
        let index = refresh_refs(&dir, &project.key, &project.root)?;
        index.annotate(&mut round.items);
        let mut reply = json!({ "round": round });
        if let Some(skill) = get_skill(&dir, &project.key)? {
            reply["skill_name"] = json!(skill.name);
        }
        Ok(reply)
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GetSkillParams {
    project: String,
}

async fn design_get_skill<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: GetSkillParams = parse(DESIGN_GET_SKILL, params)?;
    blocking(move || {
        let project = resolve_project(&params.project)?;
        Ok(json!(load_skill(&data_dir(&ctx)?, &project.key)?))
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ResolveParams {
    project: String,
    n: u32,
    note: String,
    #[serde(default)]
    items: Option<Vec<String>>,
}

async fn design_resolve<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: ResolveParams = parse(DESIGN_RESOLVE, params)?;
    blocking(move || {
        let project = resolve_project(&params.project)?;
        let resolved = resolve_round(&data_dir(&ctx)?, &project.key, params.n, &params.note, params.items.as_deref())?;
        ctx.emit(
            ROUND_CHANGED_EVENT,
            json!({ "project": project.root_text(), "n": resolved.n, "status": resolved.status }),
        );
        Ok(json!({ "n": resolved.n, "status": resolved.status, "done": resolved.done }))
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HighlightParams {
    project: String,
    #[serde(default)]
    el: Option<String>,
    #[serde(default)]
    area: Option<Rect01>,
    #[serde(default)]
    label: Option<String>,
}

async fn design_highlight<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: HighlightParams = parse(DESIGN_HIGHLIGHT, params)?;
    blocking(move || {
        let project: Project = resolve_project(&params.project)?;
        match (&params.el, &params.area) {
            (Some(el), None) if is_element_id(el) => {}
            (Some(_), None) => return Err(BridgeError::bad_request("`el` must look like E12")),
            (None, Some(area)) if area.is_valid() => {}
            (None, Some(_)) => return Err(BridgeError::bad_request("`area` fractions must be between 0 and 1")),
            _ => return Err(BridgeError::bad_request("Give exactly one of `el` and `area`")),
        }
        if let Some(label) = &params.label {
            check_text("`label`", label).map_err(BridgeError::bad_request)?;
        }
        if session::current_for(&project.key).is_none() {
            return Err(BridgeError::new(codes::NO_SESSION, "Design mode is not open for this project; call design_open first"));
        }
        ctx.emit(
            HIGHLIGHT_EVENT,
            json!({ "project": project.root_text(), "el": params.el, "area": params.area, "label": params.label }),
        );
        Ok(json!({ "shown": true }))
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IndexLinkParams {
    project: String,
    el: String,
    #[serde(rename = "ref")]
    reference: String,
}

async fn design_index_link<C: DesignHost>(ctx: C, params: Value) -> MethodResult {
    let params: IndexLinkParams = parse(DESIGN_INDEX_LINK, params)?;
    blocking(move || {
        let project = resolve_project(&params.project)?;
        let stored = link_element(&data_dir(&ctx)?, &project.key, &project.root, &params.el, &params.reference)?;
        Ok(json!({ "el": params.el, "ref": stored, "stale": false }))
    })
    .await
}
