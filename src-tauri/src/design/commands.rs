//! Tauri commands of the design layer (the page's side). The logic is in `*_core` functions over
//! [`DesignHost`], so it runs in tests without an app; the commands only hand them the app.

use serde::Serialize;
use serde_json::json;

use super::host::DesignHost;
use super::index::{upsert_keys, ElementKey};
use super::model::{Item, Rect01, Round, Target};
use super::notify::{notify_round, NotifyOutcome};
use super::rounds::{approve_round, list_rounds, submit_round};
use super::session::{self, Session};
use super::uia::{element_at_core, element_box_core, read_hosted, scan_core, ElementHit, ScanOutcome};
use super::{resolve_project, DesignError};

pub const ROUND_CHANGED_EVENT: &str = "design-round-changed";

/// A saved round and what became of telling the agent about it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Submitted {
    pub round: Round,
    pub notify: NotifyOutcome,
}

fn data_dir<H: DesignHost>(host: &H) -> Result<std::path::PathBuf, DesignError> {
    host.data_dir().map_err(DesignError::Io)
}

fn round_changed<H: DesignHost>(host: &H, root: &str, round: &Round) {
    host.emit(ROUND_CHANGED_EVENT, json!({ "project": root, "n": round.n, "status": round.status }));
}

/// Saves the user's round (`image` is kept only when `include_image` is set), then tells the agent.
pub fn submit_round_core<H: DesignHost>(
    host: &H,
    project: &str,
    target: Target,
    items: Vec<Item>,
    include_image: bool,
    image: Option<String>,
) -> Result<Submitted, DesignError> {
    let project = resolve_project(project)?;
    let image = if include_image { image } else { None };
    let round = submit_round(&data_dir(host)?, &project.key, target, items, image)?;
    round_changed(host, &project.root_text(), &round);
    let notify = match session::current_for(&project.key) {
        Some(session) => notify_round(host, &session, round.n),
        None => NotifyOutcome { notified: false, reason: "no_session" },
    };
    Ok(Submitted { round, notify })
}

pub fn rounds_core<H: DesignHost>(host: &H, project: &str) -> Result<Vec<Round>, DesignError> {
    list_rounds(&data_dir(host)?, &resolve_project(project)?.key)
}

pub fn approve_core<H: DesignHost>(host: &H, project: &str, n: u32) -> Result<Round, DesignError> {
    let project = resolve_project(project)?;
    let round = approve_round(&data_dir(host)?, &project.key, n)?;
    round_changed(host, &project.root_text(), &round);
    Ok(round)
}

pub fn upsert_core<H: DesignHost>(host: &H, project: &str, keys: &[ElementKey]) -> Result<Vec<String>, DesignError> {
    let project = resolve_project(project)?;
    upsert_keys(&data_dir(host)?, &project.key, &project.root_text(), keys)
}

#[tauri::command(async)]
pub fn design_submit_round(
    app: tauri::AppHandle,
    project: String,
    target: Target,
    items: Vec<Item>,
    include_image: bool,
    image: Option<String>,
) -> Result<Submitted, String> {
    submit_round_core(&app, &project, target, items, include_image, image).map_err(String::from)
}

#[tauri::command(async)]
pub fn design_rounds(app: tauri::AppHandle, project: String) -> Result<Vec<Round>, String> {
    rounds_core(&app, &project).map_err(String::from)
}

#[tauri::command(async)]
pub fn design_round_approve(app: tauri::AppHandle, project: String, n: u32) -> Result<Round, String> {
    approve_core(&app, &project, n).map_err(String::from)
}

#[tauri::command]
pub fn design_session_current() -> Option<Session> {
    session::current()
}

#[tauri::command(async)]
pub fn design_index_upsert(app: tauri::AppHandle, project: String, keys: Vec<ElementKey>) -> Result<Vec<String>, String> {
    upsert_core(&app, &project, &keys).map_err(String::from)
}

/// Reads the active hosted window's elements once (design mode opening) and, with a `project`,
/// writes them to its UI index. `adapter: "none"` when the window gives no usable tree.
#[tauri::command(async)]
pub fn design_scan(app: tauri::AppHandle, project: Option<String>) -> Result<ScanOutcome, String> {
    // Timing goes to stderr so a slow scan can be measured on real targets (UIA cost is per app).
    let started = std::time::Instant::now();
    let raw = read_hosted();
    let read_ms = started.elapsed().as_millis();
    let found = raw.as_ref().map_or(0, |r| r.found.len());
    let outcome = scan_core(&app, project.as_deref(), raw).map_err(String::from);
    eprintln!("[design-scan] {found} elements, read {read_ms} ms, total {} ms", started.elapsed().as_millis());
    outcome
}

/// The deepest element of the last scan at point (`x`, `y`) of the layer (fractions).
#[tauri::command]
pub fn design_element_at(x: f64, y: f64) -> Option<ElementHit> {
    element_at_core(x, y)
}

/// The box of element `el` in the project's UI index (a highlight that names only the element).
#[tauri::command(async)]
pub fn design_element_box(app: tauri::AppHandle, project: String, el: String) -> Result<Option<Rect01>, String> {
    element_box_core(&app, &project, &el).map_err(String::from)
}

/// Stops a program the design area started (closing the area or switching away from it). False:
/// `id` was not one of those programs (an app of the dock is never stopped here).
#[tauri::command(async)]
pub fn design_launched_stop(id: String) -> bool {
    super::launch::stop(&id)
}
