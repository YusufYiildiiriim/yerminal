//! The UI design skill of a project: guidance text the agent reads before it applies a design
//! round. Stored as `<app data>/design/<key>/skill.json`: `{ name, path? | text? }` with exactly
//! one of `path` (an `.md` file read at get time) and `text`. The content is at most
//! [`MAX_SKILL_BYTES`].

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::host::DesignHost;
use super::{lock, read_json, resolve_project, write_json, DesignError};

/// The largest skill content: the `text`, or the file behind `path`.
pub const MAX_SKILL_BYTES: usize = 64 * 1024;
const MAX_NAME_CHARS: usize = 80;

/// The stored skill.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Skill {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// A skill with its content loaded, the form the agent gets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SkillContent {
    pub name: String,
    pub content: String,
}

fn skill_file(data_dir: &Path, key: &str) -> std::path::PathBuf {
    data_dir.join("design").join(key).join("skill.json")
}

fn validate(skill: &Skill) -> Result<(), DesignError> {
    let bad = |m: &str| Err(DesignError::BadInput(m.to_owned()));
    let name = skill.name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        return bad("The skill `name` must be 1 to 80 characters without control characters");
    }
    match (&skill.path, &skill.text) {
        (Some(_), Some(_)) | (None, None) => bad("Give exactly one of the skill `path` and `text`"),
        (Some(path), None) => {
            if path.trim().is_empty() || path.chars().any(char::is_control) {
                return bad("The skill `path` must be a file path");
            }
            Ok(())
        }
        (None, Some(text)) if text.trim().is_empty() => bad("The skill `text` is empty"),
        (None, Some(text)) if text.len() > MAX_SKILL_BYTES => {
            Err(DesignError::BadInput(format!("The skill `text` is over {} KB", MAX_SKILL_BYTES / 1024)))
        }
        _ => Ok(()),
    }
}

/// The stored skill, or `None`.
pub fn get_skill(data_dir: &Path, key: &str) -> Result<Option<Skill>, DesignError> {
    let _one_at_a_time = lock();
    read_json(&skill_file(data_dir, key))
}

/// Stores `skill` (replacing any earlier one) and returns it with a trimmed name.
pub fn set_skill(data_dir: &Path, key: &str, mut skill: Skill) -> Result<Skill, DesignError> {
    validate(&skill)?;
    skill.name = skill.name.trim().to_owned();
    skill.path = skill.path.map(|p| p.trim().to_owned());
    let _one_at_a_time = lock();
    write_json(&skill_file(data_dir, key), &skill)?;
    Ok(skill)
}

/// Removes the skill; `true` when there was one.
pub fn clear_skill(data_dir: &Path, key: &str) -> Result<bool, DesignError> {
    let _one_at_a_time = lock();
    match std::fs::remove_file(skill_file(data_dir, key)) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(DesignError::Io(format!("Cannot remove the skill: {e}"))),
    }
}

/// The skill with its content: the text, or the file behind `path`, read now.
pub fn load_skill(data_dir: &Path, key: &str) -> Result<Option<SkillContent>, DesignError> {
    let Some(skill) = get_skill(data_dir, key)? else { return Ok(None) };
    let content = match (&skill.text, &skill.path) {
        (Some(text), _) => text.clone(),
        (None, Some(path)) => read_skill_file(Path::new(path))?,
        (None, None) => return Err(DesignError::BadInput("The stored skill has no content".into())),
    };
    Ok(Some(SkillContent { name: skill.name, content }))
}

fn read_skill_file(path: &Path) -> Result<String, DesignError> {
    let shown = path.display();
    let meta = std::fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => DesignError::NotFound(format!("The skill file {shown} does not exist")),
        _ => DesignError::Io(format!("Cannot read the skill file {shown}: {e}")),
    })?;
    if !meta.is_file() {
        return Err(DesignError::BadInput(format!("The skill path {shown} is not a file")));
    }
    if meta.len() > MAX_SKILL_BYTES as u64 {
        return Err(DesignError::BadInput(format!("The skill file {shown} is over {} KB", MAX_SKILL_BYTES / 1024)));
    }
    let bytes = std::fs::read(path).map_err(|e| DesignError::Io(format!("Cannot read the skill file {shown}: {e}")))?;
    String::from_utf8(bytes).map_err(|_| DesignError::BadInput(format!("The skill file {shown} is not UTF-8 text")))
}

fn data_dir<H: DesignHost>(host: &H) -> Result<std::path::PathBuf, DesignError> {
    host.data_dir().map_err(DesignError::Io)
}

pub fn skill_get_core<H: DesignHost>(host: &H, project: &str) -> Result<Option<Skill>, DesignError> {
    get_skill(&data_dir(host)?, &resolve_project(project)?.key)
}

pub fn skill_set_core<H: DesignHost>(host: &H, project: &str, skill: Skill) -> Result<Skill, DesignError> {
    set_skill(&data_dir(host)?, &resolve_project(project)?.key, skill)
}

pub fn skill_clear_core<H: DesignHost>(host: &H, project: &str) -> Result<bool, DesignError> {
    clear_skill(&data_dir(host)?, &resolve_project(project)?.key)
}

#[tauri::command(async)]
pub fn design_skill_get(app: tauri::AppHandle, project: String) -> Result<Option<Skill>, String> {
    skill_get_core(&app, &project).map_err(String::from)
}

#[tauri::command(async)]
pub fn design_skill_set(app: tauri::AppHandle, project: String, skill: Skill) -> Result<Skill, String> {
    skill_set_core(&app, &project, skill).map_err(String::from)
}

#[tauri::command(async)]
pub fn design_skill_clear(app: tauri::AppHandle, project: String) -> Result<bool, String> {
    skill_clear_core(&app, &project).map_err(String::from)
}
