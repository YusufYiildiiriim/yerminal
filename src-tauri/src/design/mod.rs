//! Design mode: rounds of design requests and the UI index (element ids with their source places).
//!
//! The app side of the `design_*` bridge methods and of the page's design commands. The page
//! (the design layer over a hosted app) saves a *round* of requests ([`rounds`]); the agent reads
//! it through the bridge, changes the code, links elements to source lines ([`index`]) and resolves
//! the round. Nothing here draws or starts anything.
//!
//! Storage, per project (a project is identified by [`project_key`]):
//! - `<app data>/design/<key>/rounds.json`
//! - `<app data>/ui-index/<key>.json`
//!
//! Files are written through a temporary file and a rename; every read-modify-write runs under
//! [`DESIGN_LOCK`]; a file that cannot be parsed is kept aside as `.corrupt`.

/// The caller lookup lives in [`crate::terminal::caller`]; design mode reaches it through its host.
pub mod caller {
    pub use crate::terminal::caller::*;

    /// The terminal of the host that the process `pid` runs in.
    pub fn terminal_of<H: super::DesignHost>(host: &H, pid: u32) -> Option<String> {
        let caller = caller_for_pid(&host.terminal_roots(), pid)?;
        host.remember_agent(&caller);
        Some(caller.terminal)
    }
}
pub mod commands;
pub mod host;
pub mod index;
pub mod launch;
pub mod model;
pub mod notify;
pub mod page_meta;
pub mod rounds;
pub mod session;
pub mod skill;
pub mod stale;
pub mod uia;

#[cfg(test)]
pub(crate) mod tests;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::de::DeserializeOwned;
use serde::Serialize;
use sha2::{Digest, Sha256};

pub use host::DesignHost;

/// Serialises every read-modify-write of the design files (one lock for rounds and index).
static DESIGN_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn lock() -> MutexGuard<'static, ()> {
    DESIGN_LOCK.lock().unwrap_or_else(|p| p.into_inner())
}

/// Why a design operation failed. The bridge maps these to `bad_request`, `not_found` and
/// `internal_error`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesignError {
    BadInput(String),
    NotFound(String),
    Io(String),
}

impl std::fmt::Display for DesignError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DesignError::BadInput(m) | DesignError::NotFound(m) | DesignError::Io(m) => f.write_str(m),
        }
    }
}

impl From<DesignError> for String {
    fn from(error: DesignError) -> Self {
        error.to_string()
    }
}

/// The project a request is about: its key and its root folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Project {
    pub key: String,
    pub root: PathBuf,
}

impl Project {
    /// The root as text, the form the bridge answers with.
    pub fn root_text(&self) -> String {
        self.root.to_string_lossy().into_owned()
    }
}

/// Checks a project path from a client (absolute, no control characters) and finds its root.
pub fn resolve_project(path: &str) -> Result<Project, DesignError> {
    let path = path.trim();
    if path.is_empty() || path.chars().any(char::is_control) {
        return Err(DesignError::BadInput("`project` must be a path".into()));
    }
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(DesignError::BadInput("`project` must be an absolute path".into()));
    }
    let root = find_root(path);
    Ok(Project { key: project_key(&root), root })
}

/// The first folder at or above `path` that holds `.git`; `path` itself when none does.
pub fn find_root(path: &Path) -> PathBuf {
    path.ancestors().find(|dir| dir.join(".git").exists()).unwrap_or(path).to_path_buf()
}

/// A path in its comparable form: `/` separators, no trailing `/`, lower case on Windows.
pub fn normalize(path: &Path) -> String {
    let mut text = path.to_string_lossy().into_owned();
    if cfg!(windows) {
        text = text.replace('\\', "/").to_lowercase();
    }
    let text = text.strip_prefix("//?/").unwrap_or(&text);
    text.trim_end_matches('/').to_owned()
}

/// Project identity: the first 16 hex digits of `sha256(normalize(root))`, where the root is the
/// first folder at or above `path` that holds `.git` (the path itself when none does).
pub fn project_key(path: impl AsRef<Path>) -> String {
    let root = find_root(path.as_ref());
    hex(&Sha256::digest(normalize(&root).as_bytes()))[..16].to_owned()
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The current time in RFC 3339 (UTC, seconds).
pub(crate) fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

pub fn rounds_file(data_dir: &Path, key: &str) -> PathBuf {
    data_dir.join("design").join(key).join("rounds.json")
}

pub fn index_file(data_dir: &Path, key: &str) -> PathBuf {
    data_dir.join("ui-index").join(format!("{key}.json"))
}

/// Reads a JSON file. Missing: `None`. Broken: `None`, and the file is moved to `.corrupt` so the
/// next write does not destroy it.
pub(crate) fn read_json<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, DesignError> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(DesignError::Io(format!("Cannot read {}: {e}", path.display()))),
    };
    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(Some(value)),
        Err(_) => {
            let aside = path.with_extension("json.corrupt");
            let _ = std::fs::remove_file(&aside);
            let _ = std::fs::rename(path, aside);
            Ok(None)
        }
    }
}

/// Writes a JSON file through a temporary file and a rename.
pub(crate) fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), DesignError> {
    let io = |e: std::io::Error| DesignError::Io(format!("Cannot save {}: {e}", path.display()));
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| DesignError::Io(e.to_string()))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).map_err(io)?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io(e)
    })
}
