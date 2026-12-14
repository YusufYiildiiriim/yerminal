//! Ayar klasörleri için izleyici + bekleyen soru kuyruğu (issue #165). UI sözleşmesi:
//! olay `settings-external-change` `{file}`, komutlar `settings_guard_pending`,
//! `settings_guard_resolve(file, accept)`.

use super::{accept, check, reject, CheckResult, TRACKED};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT: &str = "settings-external-change";
pub const CLEARED_EVENT: &str = "settings-external-change-cleared";
const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Default)]
pub struct PendingState(pub Mutex<Vec<String>>);

#[derive(Clone, Serialize)]
struct ChangePayload {
    file: String,
}

/// Dosya adına göre ayar klasörü (agents.toml: config, mağaza: data).
fn dir_of(app: &AppHandle, file: &str) -> Option<PathBuf> {
    match file {
        "agents.toml" => app.path().app_config_dir().ok(),
        "app-panel-apps.json" => app.path().app_data_dir().ok(),
        _ => None,
    }
}

fn watched_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = TRACKED.iter().filter_map(|f| dir_of(app, f)).collect();
    dirs.dedup();
    dirs
}

/// Kuyruğa ekler; yeni eklendiyse true (aynı dosya iki kez girmez).
pub(crate) fn enqueue(pending: &Mutex<Vec<String>>, file: &str) -> bool {
    let mut q = pending.lock().unwrap_or_else(|e| e.into_inner());
    if q.iter().any(|f| f == file) {
        return false;
    }
    q.push(file.to_owned());
    true
}

/// Denetler; (kuyruğa yeni eklenenler, kuyruktan düşenler) döndürür.
/// Düşen = kuyrukta bekleyen ama artık eşleşen (ör. Yerminal kendisi kaydetti).
pub(crate) fn scan_dir_diff(
    dir: &Path,
    files: &[&str],
    pending: &Mutex<Vec<String>>,
) -> (Vec<String>, Vec<String>) {
    let mut added = Vec::new();
    let mut cleared = Vec::new();
    for file in files {
        match check(dir, file) {
            CheckResult::Changed { .. } => {
                if enqueue(pending, file) {
                    added.push((*file).to_owned());
                }
            }
            CheckResult::Match => {
                let mut q = pending.lock().unwrap_or_else(|e| e.into_inner());
                if q.iter().any(|f| f == file) {
                    q.retain(|f| f != file);
                    cleared.push((*file).to_owned());
                }
            }
            CheckResult::Untracked => {}
        }
    }
    (added, cleared)
}

/// Klasörde izlenen dosyaları denetler; kuyruğa yeni eklenenleri döndürür.
pub(crate) fn scan_dir(dir: &Path, files: &[&str], pending: &Mutex<Vec<String>>) -> Vec<String> {
    scan_dir_diff(dir, files, pending).0
}

fn scan_all(app: &AppHandle, emit: bool) {
    let state = app.state::<PendingState>();
    for file in TRACKED {
        let Some(dir) = dir_of(app, file) else { continue };
        let (added, cleared) = scan_dir_diff(&dir, &[file], &state.0);
        if !emit {
            continue;
        }
        for f in added {
            let _ = app.emit(EVENT, ChangePayload { file: f });
        }
        for f in cleared {
            let _ = app.emit(CLEARED_EVENT, ChangePayload { file: f });
        }
    }
}

/// Açılış denetimi: bekleyenleri kuyruğa alır (UI açılınca `pending` ile sorar).
pub fn startup_check(app: &AppHandle) {
    scan_all(app, false);
}

pub fn start(app: AppHandle) {
    let dirs = watched_dirs(&app);
    std::thread::spawn(move || {
        let (tx, rx) = mpsc::channel::<()>();
        let Ok(mut watcher) = notify::recommended_watcher(move |r: Result<notify::Event, notify::Error>| {
            if r.is_ok() {
                let _ = tx.send(());
            }
        }) else {
            return;
        };
        for dir in &dirs {
            let _ = std::fs::create_dir_all(dir);
            let _ = watcher.watch(dir, RecursiveMode::NonRecursive);
        }
        while rx.recv().is_ok() {
            while rx.recv_timeout(DEBOUNCE).is_ok() {}
            scan_all(&app, true);
        }
    });
}

/// Kullanıcı kararı: kabul ya da last-good'a geri dön; kuyruktan çıkar.
pub(crate) fn resolve_in(
    dir: &Path,
    file: &str,
    accept_it: bool,
    pending: &Mutex<Vec<String>>,
) -> Result<(), String> {
    let r = if accept_it { accept(dir, file) } else { reject(dir, file) };
    r.map_err(|e| format!("Could not resolve {file}: {e}"))?;
    pending.lock().unwrap_or_else(|e| e.into_inner()).retain(|f| f != file);
    Ok(())
}

#[tauri::command]
pub fn settings_guard_pending(state: tauri::State<'_, PendingState>) -> Vec<String> {
    state.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[tauri::command]
pub fn settings_guard_resolve(
    app: AppHandle,
    state: tauri::State<'_, PendingState>,
    file: String,
    accept: bool,
) -> Result<(), String> {
    let dir = dir_of(&app, &file).ok_or_else(|| format!("Unknown settings file: {file}"))?;
    resolve_in(&dir, &file, accept, &state.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings_guard::guarded_write;
    use std::fs;

    const F: &str = "agents.toml";

    #[test]
    fn enqueue_has_no_duplicates() {
        let q = Mutex::new(Vec::new());
        assert!(enqueue(&q, F));
        assert!(!enqueue(&q, F));
        assert_eq!(q.lock().unwrap().len(), 1);
    }

    #[test]
    fn scan_queues_change_once_and_resolve_clears() {
        let d = tempfile::tempdir().unwrap();
        let q = Mutex::new(Vec::new());
        guarded_write(d.path(), F, b"a = 1").unwrap();
        assert!(scan_dir(d.path(), &[F], &q).is_empty());
        fs::write(d.path().join(F), b"evil").unwrap();
        assert_eq!(scan_dir(d.path(), &[F], &q), vec![F.to_owned()]);
        assert!(scan_dir(d.path(), &[F], &q).is_empty());
        resolve_in(d.path(), F, false, &q).unwrap();
        assert!(q.lock().unwrap().is_empty());
        assert_eq!(fs::read(d.path().join(F)).unwrap(), b"a = 1");
    }

    #[test]
    fn resolve_accept_keeps_new_content() {
        let d = tempfile::tempdir().unwrap();
        let q = Mutex::new(Vec::new());
        guarded_write(d.path(), F, b"a = 1").unwrap();
        fs::write(d.path().join(F), b"a = 2").unwrap();
        scan_dir(d.path(), &[F], &q);
        resolve_in(d.path(), F, true, &q).unwrap();
        assert!(q.lock().unwrap().is_empty());
        assert!(scan_dir(d.path(), &[F], &q).is_empty());
        assert_eq!(fs::read(d.path().join(F)).unwrap(), b"a = 2");
    }
}
