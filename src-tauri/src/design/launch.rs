//! Desktop targets the agent starts: `design_open {target: {command, args?, cwd?}}`.
//!
//! Yerminal starts the program itself (an argument list, never through a shell), waits for a
//! visible top-level window of that process or one below it, and hands the window to the app
//! panel's hosting under a design-only id (`design-launch-<pid>`), so the design area hosts it the
//! same way as an app of the dock. Programs started here are remembered; closing the design area
//! stops them (the whole process tree). Nothing here touches apps of the dock.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use super::DesignError;

/// Prefix of the hosting id of a program the design area started.
pub const LAUNCHED_PREFIX: &str = "design-launch-";
/// How long a started program has to show a window.
pub const LAUNCH_TIMEOUT: Duration = Duration::from_secs(15);
pub const MAX_COMMAND_LEN: usize = 1024;
pub const MAX_ARGS: usize = 64;
pub const MAX_ARG_LEN: usize = 4096;

/// A checked request to start a program.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchSpec {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
}

impl LaunchSpec {
    /// A short name for the program (its file name without extension).
    pub fn name(&self) -> String {
        let file = self.command.rsplit(['/', '\\']).next().unwrap_or(&self.command);
        let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem);
        if stem.is_empty() { file.to_owned() } else { stem.to_owned() }
    }
}

/// Why a program could not be shown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaunchError {
    /// The program could not be started (not found, not allowed).
    Spawn(String),
    /// It started but showed no window in time; it was stopped again.
    NoWindow(String),
    /// Starting programs for the design area is not available on this platform.
    Unsupported(String),
}

/// What a successful start gave: the process and its window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Started {
    pub pid: u32,
    pub hwnd: isize,
}

/// Checks `command`, `args` and `cwd` from a client. No shell runs the command, so its text is
/// not quoted or expanded; batch files are refused because Windows can only run them through
/// `cmd.exe`. `cwd` is absolute or relative to `root` (the project) and must be a folder; none
/// means the project root.
pub fn validate(command: &str, args: &[String], cwd: Option<&str>, root: &Path) -> Result<LaunchSpec, DesignError> {
    let bad = |m: &str| Err(DesignError::BadInput(m.to_owned()));
    let command = command.trim();
    if command.is_empty() {
        return bad("`target.command` must name a program");
    }
    if command.chars().count() > MAX_COMMAND_LEN || command.chars().any(char::is_control) {
        return bad("`target.command` is too long or holds control characters");
    }
    let lower = command.to_ascii_lowercase();
    if lower.ends_with(".bat") || lower.ends_with(".cmd") {
        return bad("`target.command` cannot be a batch file (it would run through a shell); pass the program itself");
    }
    if args.len() > MAX_ARGS {
        return Err(DesignError::BadInput(format!("`target.args` holds more than {MAX_ARGS} arguments")));
    }
    if args.iter().any(|a| a.chars().count() > MAX_ARG_LEN || a.contains('\0')) {
        return bad("An argument in `target.args` is too long or holds a NUL character");
    }
    let cwd = match cwd.map(str::trim) {
        None | Some("") => root.to_path_buf(),
        Some(dir) if dir.chars().any(char::is_control) => return bad("`target.cwd` holds control characters"),
        Some(dir) => {
            let dir = Path::new(dir);
            if dir.is_absolute() { dir.to_path_buf() } else { root.join(dir) }
        }
    };
    if !cwd.is_dir() {
        return bad("`target.cwd` is not a folder");
    }
    Ok(LaunchSpec { command: command.to_owned(), args: args.to_vec(), cwd })
}

/// The hosting id of a started process.
pub fn host_id(pid: u32) -> String {
    format!("{LAUNCHED_PREFIX}{pid}")
}

/// A program the design area started and still holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launched {
    pub id: String,
    pub pid: u32,
    pub hwnd: isize,
    /// Start time of the process (a reused pid has another and is never stopped).
    pub start_time: Option<u64>,
}

static LAUNCHED: Mutex<Vec<Launched>> = Mutex::new(Vec::new());

fn table() -> std::sync::MutexGuard<'static, Vec<Launched>> {
    LAUNCHED.lock().unwrap_or_else(|p| p.into_inner())
}

/// Remembers a started program and returns its hosting id.
pub fn remember(started: Started) -> String {
    let id = host_id(started.pid);
    let start_time = process_start(started.pid);
    let mut all = table();
    all.retain(|l| l.id != id);
    all.push(Launched { id: id.clone(), pid: started.pid, hwnd: started.hwnd, start_time });
    id
}

/// The window of a started program (the app panel hosts it under `id`).
pub fn hwnd_of(id: &str) -> Option<isize> {
    table().iter().find(|l| l.id == id).map(|l| l.hwnd)
}

/// Forgets the program `id` and stops its process tree. False when `id` is not one of ours.
pub fn stop(id: &str) -> bool {
    let taken = {
        let mut all = table();
        let at = all.iter().position(|l| l.id == id);
        at.map(|i| all.remove(i))
    };
    match taken {
        Some(launched) => {
            stop_tree(launched.pid, launched.start_time);
            true
        }
        None => false,
    }
}

/// Stops every program the design area started (the app exits).
pub fn stop_all() {
    let all = std::mem::take(&mut *table());
    for launched in all {
        stop_tree(launched.pid, launched.start_time);
    }
}

/// `root` and every process below it, children before their parents. `parents` maps a process
/// to its parent; a parent cycle or a deep tree ends the walk.
pub fn tree_of(root: u32, parents: &[(u32, u32)]) -> Vec<u32> {
    let mut found = vec![root];
    let mut i = 0;
    while i < found.len() && found.len() < 4096 {
        let parent = found[i];
        for &(pid, of) in parents {
            if of == parent && pid != parent && !found.contains(&pid) {
                found.push(pid);
            }
        }
        i += 1;
    }
    found.reverse();
    found
}

fn process_start(pid: u32) -> Option<u64> {
    let mut system = System::new().ok()?;
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[Pid::from_u32(pid)]), true, ProcessRefreshKind::nothing());
    system.process(Pid::from_u32(pid)).map(|p| p.start_time())
}

/// Kills `pid` and the processes below it (when `start_time` is known it must still match).
pub fn stop_tree(pid: u32, start_time: Option<u64>) {
    let Ok(mut system) = System::new() else { return };
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let Some(root) = system.process(Pid::from_u32(pid)) else { return };
    if start_time.is_some_and(|t| t != root.start_time()) {
        return;
    }
    let born = root.start_time();
    let parents: Vec<(u32, u32)> = system
        .processes()
        .iter()
        .filter(|(_, p)| p.start_time() >= born)
        .filter_map(|(id, p)| p.parent().map(|parent| (id.as_u32(), parent.as_u32())))
        .collect();
    for id in tree_of(pid, &parents) {
        if let Some(process) = system.process(Pid::from_u32(id)) {
            let _ = process.kill();
        }
    }
}
