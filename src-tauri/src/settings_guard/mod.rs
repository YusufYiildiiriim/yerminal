//! Settings file guard (issue #165): the SHA-256 hash of each tracked settings file is kept in
//! `settings-hashes.txt` (`<file name>\t<hex>` lines) and its last good copy under
//! `last-good/<file name>`. No AppHandle: the folder path is a parameter.
//!
//! Public API:
//! - [`TRACKED`]: the tracked files (a new file is one more line).
//! - [`guarded_write`]: writes under a lock with tmp+rename, then updates the hash and last-good.
//! - [`check`]: [`CheckResult::Match`] | `Changed{..}` | `Untracked`. With no stored hash the
//!   current content is trusted ([`trust_first_sight`]) and no question is raised.
//! - [`accept`]: accepts the current content. [`reject`]: writes last-good back.
//!
//! Command and event contract: event `settings-external-change` `{file}`,
//! commands `settings_guard_pending`, `settings_guard_resolve(file, accept)`.

use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::Path;
use std::sync::Mutex;

pub const HASH_FILE: &str = "settings-hashes.txt";
pub const LAST_GOOD_DIR: &str = "last-good";
/// The tracked settings files.
pub const TRACKED: &[&str] = &["agents.toml", "app-panel-apps.json"];

static GUARD: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckResult {
    Match,
    Changed { stored: String, current: String },
    Untracked,
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    GUARD.lock().unwrap_or_else(|e| e.into_inner())
}

fn hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn is_hex_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn read_hashes(dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(raw) = fs::read(dir.join(HASH_FILE)) else {
        return map;
    };
    for line in String::from_utf8_lossy(&raw).lines() {
        if let Some((name, h)) = line.split_once('\t') {
            let (name, h) = (name.trim(), h.trim());
            if !name.is_empty() && is_hex_hash(h) {
                map.insert(name.to_string(), h.to_ascii_lowercase());
            }
        }
    }
    map
}

fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)
}

fn set_hash(dir: &Path, file: &str, hash: &str) -> io::Result<()> {
    let mut map = read_hashes(dir);
    map.insert(file.to_string(), hash.to_string());
    let mut names: Vec<_> = map.keys().cloned().collect();
    names.sort();
    let out: String = names.iter().map(|n| format!("{n}\t{}\n", map[n])).collect();
    write_atomic(&dir.join(HASH_FILE), out.as_bytes())
}

fn remove_hash(dir: &Path, file: &str) -> io::Result<()> {
    let mut map = read_hashes(dir);
    if map.remove(file).is_none() {
        return Ok(());
    }
    let mut names: Vec<_> = map.keys().cloned().collect();
    names.sort();
    let out: String = names.iter().map(|n| format!("{n}\t{}\n", map[n])).collect();
    write_atomic(&dir.join(HASH_FILE), out.as_bytes())
}

/// Whether the file name is tracked (other paths are written without the guard).
pub fn is_tracked(file: &str) -> bool {
    TRACKED.contains(&file)
}

/// The last good content when the file changed (deletion included); otherwise `None`.
pub fn last_good_if_changed(dir: &Path, file: &str) -> Option<Vec<u8>> {
    match check(dir, file) {
        CheckResult::Changed { .. } => fs::read(dir.join(LAST_GOOD_DIR).join(file)).ok(),
        _ => None,
    }
}

fn record(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    write_atomic(&dir.join(LAST_GOOD_DIR).join(file), bytes)?;
    set_hash(dir, file, &hex(bytes))
}

/// First-sight policy: with no stored hash the current content is trusted. If the policy
/// changes, only this function changes.
fn trust_first_sight(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    record(dir, file, bytes)
}

pub fn guarded_write(dir: &Path, file: &str, bytes: &[u8]) -> io::Result<()> {
    if matches!(check(dir, file), CheckResult::Changed { .. }) {
        eprintln!("[settings-guard] warning: overwriting pending external change in {file}");
    }
    let _g = lock();
    write_atomic(&dir.join(file), bytes)?;
    record(dir, file, bytes)
}

pub fn check(dir: &Path, file: &str) -> CheckResult {
    let _g = lock();
    if !TRACKED.contains(&file) && !read_hashes(dir).contains_key(file) {
        return CheckResult::Untracked;
    }
    let Ok(bytes) = fs::read(dir.join(file)) else {
        // A stored hash but no file: a deletion is an external change too (current is empty).
        return match read_hashes(dir).get(file) {
            Some(s) => CheckResult::Changed { stored: s.clone(), current: String::new() },
            None => CheckResult::Untracked,
        };
    };
    let current = hex(&bytes);
    match read_hashes(dir).get(file) {
        None => {
            let _ = trust_first_sight(dir, file, &bytes);
            CheckResult::Match
        }
        Some(s) if *s == current => CheckResult::Match,
        Some(s) => CheckResult::Changed { stored: s.clone(), current },
    }
}

pub fn accept(dir: &Path, file: &str) -> io::Result<()> {
    let _g = lock();
    match fs::read(dir.join(file)) {
        Ok(bytes) => record(dir, file, &bytes),
        // Silinme kabul edildi: hash ve last-good kalkar.
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let _ = fs::remove_file(dir.join(LAST_GOOD_DIR).join(file));
            remove_hash(dir, file)
        }
        Err(e) => Err(e),
    }
}

pub fn reject(dir: &Path, file: &str) -> io::Result<()> {
    let _g = lock();
    let good = fs::read(dir.join(LAST_GOOD_DIR).join(file))?;
    write_atomic(&dir.join(file), &good)
}

pub mod watch;
#[cfg(test)]
mod tests;
