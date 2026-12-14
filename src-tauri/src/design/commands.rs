//! Tauri commands of the design layer (the page's side). The logic is in `*_core` functions over
//! [`DesignHost`], so it runs in tests without an app; the commands only hand them the app.

use serde::Serialize;
use serde_json::json;

use super::host::DesignHost;
use super::index::{upsert_keys, ElementKey};
use super::model::{Item, Round, Target};
use super::notify::{notify_round, NotifyOutcome};
use super::rounds::{approve_round, list_rounds, submit_round};
use super::session::{self, Session};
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

#[tauri::command]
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

#[tauri::command]
pub fn design_rounds(app: tauri::AppHandle, project: String) -> Result<Vec<Round>, String> {
    rounds_core(&app, &project).map_err(String::from)
}

#[tauri::command]
pub fn design_round_approve(app: tauri::AppHandle, project: String, n: u32) -> Result<Round, String> {
    approve_core(&app, &project, n).map_err(String::from)
}

#[tauri::command]
pub fn design_session_current() -> Option<Session> {
    session::current()
}

#[tauri::command]
pub fn design_index_upsert(app: tauri::AppHandle, project: String, keys: Vec<ElementKey>) -> Result<Vec<String>, String> {
    upsert_core(&app, &project, &keys).map_err(String::from)
}
