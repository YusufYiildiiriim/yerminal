//! Adds a status line to the user's Claude settings, so Claude reports its rate limits.
//!
//! This happens only with the user's permission: the frontend passes `on` when the "Agent usage"
//! setting is on and the user allowed the status line. Without it no Claude file is opened. A status
//! line the user wrote or changed is never replaced or removed.
//!
//! What yerminal wrote is kept in a record in its own data folder. The record tells its entry from
//! the user's, and it is also the switch of the capture side: a Claude session that is still running
//! stores nothing once the status line is off.

use super::claude_limits::{write_atomic, CAPTURE_FLAG, LIMITS_FILE};
use super::settings_text::{parse, status_line_value, with_status_line, without_status_line};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsString;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

pub(super) const RECORD_FILE: &str = "claude-status-line.json";
const FOLDER: &str = "agent-usage";
/// Claude may write its settings at the same moment; the edit then starts over.
const ATTEMPTS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StatusLineState {
    /// No permission, or agent usage is off.
    Off,
    Active,
    /// The user has a status line of their own.
    Own,
    /// The user took yerminal's entry out of the file; it is not put back by itself.
    Removed,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusLineReport {
    pub state: StatusLineState,
    /// The Claude settings file this is about.
    pub settings_file: Option<String>,
    pub error: Option<String>,
}

/// The entry yerminal wrote last, and where.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Record {
    settings_file: PathBuf,
    command: String,
    /// False while an entry still waits to be removed.
    on: bool,
}

fn read_record(dir: &Path) -> Option<Record> {
    serde_json::from_slice(&std::fs::read(dir.join(RECORD_FILE)).ok()?).ok()
}

/// Stores the record, or deletes it for `None`.
fn store_record(dir: &Path, record: Option<&Record>) -> Result<(), String> {
    let path = dir.join(RECORD_FILE);
    let result = match record {
        Some(record) => std::fs::create_dir_all(dir)
            .and_then(|()| write_atomic(&path, &serde_json::to_vec(record).map_err(std::io::Error::other)?)),
        None => std::fs::remove_file(&path).or_else(|error| if error.kind() == ErrorKind::NotFound { Ok(()) } else { Err(error) }),
    };
    result.map_err(|error| format!("yerminal could not update its data folder: {error}"))
}

/// Whether captured limits may be stored.
pub(super) fn is_on(dir: &Path) -> bool {
    read_record(dir).is_some_and(|record| record.on)
}

/// Folder of the record and the stored limits.
pub fn data_folder(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join(FOLDER))
}

/// Claude's user settings; `config_dir` is the value of `CLAUDE_CONFIG_DIR`.
pub(super) fn settings_path(config_dir: Option<OsString>, home: &Path) -> Result<PathBuf, String> {
    let folder = match config_dir.filter(|value| !value.is_empty()) {
        Some(folder) => PathBuf::from(folder),
        None => home.join(".claude"),
    };
    if !folder.is_absolute() {
        return Err("CLAUDE_CONFIG_DIR is not an absolute path, so yerminal cannot find Claude Code's settings file.".to_owned());
    }
    Ok(folder.join("settings.json"))
}

/// The command line Claude runs. On Windows Claude uses Git Bash or PowerShell, and no quoting of a
/// program path works in both: a path of plain characters goes in bare, any other through
/// `powershell.exe`. `None` when a path holds a character that is not safe in either.
pub(super) fn capture_command(exe: &str, dir: &str, windows: bool) -> Option<String> {
    if !windows {
        let quote = |text: &str| format!("'{}'", text.replace('\'', r"'\''"));
        return Some(format!("{} {CAPTURE_FLAG} {}", quote(exe), quote(dir)));
    }
    let (exe, dir) = (exe.replace('\\', "/"), dir.replace('\\', "/"));
    let only = |extra: &str| exe.chars().chain(dir.chars()).all(|c| c.is_alphanumeric() || extra.contains(c));
    if only("/:._-") {
        Some(format!("{exe} {CAPTURE_FLAG} {dir}"))
    } else if only("/:._- ~()+,@#=[]{}") {
        Some(format!("powershell.exe -NoProfile -Command \"& '{exe}' {CAPTURE_FLAG} '{dir}'\""))
    } else {
        None
    }
}

/// The settings text; `None` when there is no file yet.
fn read_settings(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        // A link to a missing file is not a missing file.
        Err(error) if error.kind() == ErrorKind::NotFound && std::fs::symlink_metadata(path).is_err() => Ok(None),
        Err(error) => Err(format!("yerminal could not read {}: {error}. It was not changed.", path.display())),
    }
}

fn status_line(path: &Path, text: &str) -> Result<Option<Value>, String> {
    let settings = parse(text).ok_or_else(|| format!("{} is not valid JSON, so yerminal did not change it.", path.display()))?;
    Ok(settings.get("statusLine").cloned())
}

/// Replaces the settings file as a whole. `false` when it no longer holds `seen`.
fn replace_settings(path: &Path, seen: Option<&str>, text: &str) -> Result<bool, String> {
    let write = || -> std::io::Result<bool> {
        // A linked settings file stays a link; the file it points to is replaced.
        let target = if seen.is_some() { std::fs::canonicalize(path)? } else { path.to_owned() };
        if let Some(folder) = target.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let tmp = target.with_extension(format!("json.yerminal-{}.tmp", std::process::id()));
        let result = write_like(&tmp, seen.is_some().then_some(&target), text).and_then(|()| {
            if read_settings(path).ok().is_none_or(|now| now.as_deref() != seen) {
                return Ok(false);
            }
            std::fs::rename(&tmp, &target).map(|()| true)
        });
        if !matches!(result, Ok(true)) {
            let _ = std::fs::remove_file(&tmp);
        }
        result
    };
    write().map_err(|error| format!("yerminal could not write {}: {error}. It was not changed.", path.display()))
}

/// Writes a private file, then gives it the access rights of `model`.
fn write_like(path: &Path, model: Option<&PathBuf>, text: &str) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(text.as_bytes())?;
    #[cfg(unix)]
    if let Some(model) = model {
        file.set_permissions(std::fs::metadata(model)?.permissions())?;
    }
    #[cfg(not(unix))]
    let _ = model;
    file.sync_all()
}

fn busy(path: &Path) -> String {
    format!("{} keeps changing, so yerminal left it alone.", path.display())
}

/// Takes yerminal's own entry out again. Without a record nothing was written, and nothing is read.
fn switch_off(dir: &Path) -> Result<(), String> {
    let Some(record) = read_record(dir) else {
        return store_record(dir, None);
    };
    let path = &record.settings_file;
    let remove = || {
        for _ in 0..ATTEMPTS {
            let Some(text) = read_settings(path)? else { return Ok(()) };
            if status_line(path, &text)? != Some(status_line_value(&record.command)) {
                return Ok(());
            }
            let edited = without_status_line(&text).ok_or_else(|| format!("yerminal could not edit {}.", path.display()))?;
            if replace_settings(path, Some(&text), &edited)? {
                return Ok(());
            }
        }
        Err(busy(path))
    };
    match remove() {
        Ok(()) => store_record(dir, None),
        Err(error) => {
            // Tried again at the next start; until then nothing is captured.
            store_record(dir, Some(&Record { on: false, ..record.clone() }))?;
            Err(error)
        }
    }
}

fn switch_on(dir: &Path, settings: &Path, exe: &Path) -> Result<StatusLineState, String> {
    let exe = crate::display_path::simplified(exe);
    let command = exe
        .to_str()
        .zip(dir.to_str())
        .and_then(|(exe, dir)| capture_command(exe, dir, cfg!(windows)))
        .ok_or("The folder yerminal is installed in has a character that a status line command cannot hold.")?;
    let mut record = read_record(dir);
    if record.as_ref().is_some_and(|record| record.settings_file != settings) {
        switch_off(dir)?;
        record = None;
    }
    let wanted = Record { settings_file: settings.to_owned(), command, on: true };

    for _ in 0..ATTEMPTS {
        let text = read_settings(settings)?;
        let current = text.as_deref().map(|text| status_line(settings, text)).transpose()?.flatten();
        match &current {
            Some(line) if *line == status_line_value(&wanted.command) => {
                store_record(dir, Some(&wanted))?;
                return Ok(StatusLineState::Active);
            }
            // The entry of an earlier yerminal location is brought up to date below.
            Some(line) if record.as_ref().is_some_and(|record| *line == status_line_value(&record.command)) => {}
            Some(line) => {
                // Changed by the user, yet it still calls yerminal: it works and stays theirs.
                let calls_capture = line["command"].as_str().is_some_and(|command| command.contains(CAPTURE_FLAG));
                store_record(dir, calls_capture.then_some(&wanted))?;
                return Ok(if calls_capture { StatusLineState::Active } else { StatusLineState::Own });
            }
            None if record.as_ref().is_some_and(|record| record.on) => return Ok(StatusLineState::Removed),
            None => {}
        }
        let edited = with_status_line(text.as_deref().unwrap_or("{}\n"), &wanted.command)
            .ok_or_else(|| format!("yerminal could not edit {}.", settings.display()))?;
        // The record goes first: an entry without one could not be told from the user's.
        store_record(dir, Some(&wanted))?;
        match replace_settings(settings, text.as_deref(), &edited) {
            Ok(true) => return Ok(StatusLineState::Active),
            Ok(false) => store_record(dir, record.as_ref())?,
            Err(error) => {
                store_record(dir, record.as_ref())?;
                return Err(error);
            }
        }
    }
    Err(busy(settings))
}

/// Brings the Claude settings in line with `on`.
pub(super) fn apply(dir: &Path, settings: &Path, exe: &Path, on: bool) -> Result<StatusLineState, String> {
    let state = if on { switch_on(dir, settings, exe) } else { switch_off(dir).map(|()| StatusLineState::Off) };
    // Without the status line the stored limits would only grow old.
    if !on || matches!(state, Ok(StatusLineState::Own | StatusLineState::Removed)) {
        let _ = std::fs::remove_file(dir.join(LIMITS_FILE));
    }
    state
}

/// [`apply`] for the running app.
pub fn configure(app: &AppHandle, on: bool) -> StatusLineReport {
    static RUNNING: Mutex<()> = Mutex::new(());
    let _running = RUNNING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let settings = app
        .path()
        .home_dir()
        .map_err(|_| "Home folder is unavailable".to_owned())
        .and_then(|home| settings_path(std::env::var_os("CLAUDE_CONFIG_DIR"), &home));
    let result = settings.clone().and_then(|settings| {
        let dir = data_folder(app).ok_or("Data folder is unavailable")?;
        let exe = std::env::current_exe().map_err(|error| error.to_string())?;
        apply(&dir, &settings, &exe, on)
    });
    StatusLineReport {
        state: *result.as_ref().unwrap_or(&StatusLineState::Failed),
        settings_file: settings.ok().map(|path| path.display().to_string()),
        error: result.err(),
    }
}
