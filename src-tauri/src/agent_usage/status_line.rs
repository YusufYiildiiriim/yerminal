//! Adds a status line to the Claude sessions yerminal starts, so Claude reports its rate limits.
//!
//! The status line goes in through `--settings <file>`, which counts for that session only; the
//! user's own Claude settings are read, never written. The file lives in yerminal's data folder and
//! is also the switch: it exists only while the "Agent usage" setting is on. That way the backend
//! knows the setting before the webview has loaded, and a running session stops storing values as
//! soon as the setting is turned off.

use super::claude_limits::{write_atomic, CAPTURE_FLAG};
use crate::agents::spawn::{command_line_length, is_batch, BATCH_LINE_LIMIT, PROGRAM_LINE_LIMIT};
use serde_json::{json, Value};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const SETTINGS_FILE: &str = "claude-status-line.json";
const FOLDER: &str = "agent-usage";

/// Folder of the settings file and the stored limits.
pub fn data_folder(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join(FOLDER))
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

fn write_settings(dir: &Path, exe: &Path) -> Option<()> {
    let exe = crate::display_path::simplified(exe);
    let command = capture_command(exe.to_str()?, dir.to_str()?, cfg!(windows))?;
    let text = json!({ "statusLine": { "type": "command", "command": command } }).to_string();
    let path = dir.join(SETTINGS_FILE);
    if std::fs::read_to_string(&path).is_ok_and(|current| current == text) {
        return Some(());
    }
    std::fs::create_dir_all(dir).ok()?;
    write_atomic(&path, text.as_bytes()).ok()
}

/// Mirrors the "Agent usage" setting: writes the settings file, or removes it.
pub(super) fn set_enabled(dir: &Path, exe: &Path, enabled: bool) {
    if enabled && write_settings(dir, exe).is_some() {
        return;
    }
    let _ = std::fs::remove_file(dir.join(SETTINGS_FILE));
}

/// [`set_enabled`] for the running app.
pub fn configure(app: &AppHandle, enabled: bool) {
    if let (Some(dir), Ok(exe)) = (data_folder(app), std::env::current_exe()) {
        set_enabled(&dir, &exe, enabled);
    }
}

/// Whether a Claude settings file sets a status line. One that cannot be read counts as if it did.
fn sets_status_line(path: &Path) -> bool {
    match std::fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(settings)) => settings.contains_key("statusLine"),
            _ => true,
        },
        Err(error) => error.kind() != ErrorKind::NotFound,
    }
}

/// One Claude start and the folders that matter for it.
pub(super) struct Launch<'a> {
    pub command: &'a str,
    pub executable: &'a str,
    pub args: &'a [String],
    pub cwd: &'a Path,
    pub home: &'a Path,
    /// Claude's user folder, normally `.claude` in `home`.
    pub claude_dir: &'a Path,
    pub data_dir: &'a Path,
    pub exe: &'a Path,
}

impl Launch<'_> {
    /// The arguments to put in front of the others; `None` leaves the start as it is.
    pub fn status_line_args(&self) -> Option<[String; 2]> {
        let is_claude = Path::new(self.command).file_stem().is_some_and(|stem| stem.eq_ignore_ascii_case("claude"));
        let file = self.data_dir.join(SETTINGS_FILE);
        if !is_claude || !file.is_file() {
            return None;
        }
        if self.args.iter().any(|arg| arg == "--settings" || arg.starts_with("--settings=")) {
            return None;
        }
        // Every parent folder below the home folder counts: which one Claude takes as the project root
        // is its own choice.
        let project = self.cwd.ancestors().take_while(|folder| *folder != self.home).map(|folder| folder.join(".claude"));
        let own_status_line = std::iter::once(self.claude_dir.to_owned())
            .chain(project)
            .any(|dir| ["settings.json", "settings.local.json"].iter().any(|name| sets_status_line(&dir.join(name))));
        if own_status_line {
            return None;
        }
        // The app may have moved since the file was written.
        write_settings(self.data_dir, self.exe)?;
        let path = file.to_str()?.to_owned();
        let batch = is_batch(self.executable);
        // `cmd.exe` would act on these even inside quotes.
        if batch && path.contains(['%', '&', '|', '<', '>', '^', '!']) {
            return None;
        }
        let added = ["--settings".to_owned(), path];
        let all: Vec<String> = added.iter().chain(self.args).cloned().collect();
        let limit = if batch { BATCH_LINE_LIMIT } else { PROGRAM_LINE_LIMIT };
        (command_line_length(self.executable, &all) <= limit).then_some(added)
    }
}

/// `args` for starting `command` (found at `executable`) in `cwd`, with the status line where it applies.
pub fn with_status_line(app: &AppHandle, command: &str, executable: &str, cwd: &Path, args: Vec<String>) -> Vec<String> {
    let added = || {
        let home = app.path().home_dir().ok()?;
        let claude_dir = std::env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home.join(".claude"), PathBuf::from);
        let (data_dir, exe) = (data_folder(app)?, std::env::current_exe().ok()?);
        Launch {
            command,
            executable,
            args: &args,
            cwd,
            home: &home,
            claude_dir: &claude_dir,
            data_dir: &data_dir,
            exe: &exe,
        }
        .status_line_args()
    };
    match added() {
        Some(added) => added.into_iter().chain(args).collect(),
        None => args,
    }
}
