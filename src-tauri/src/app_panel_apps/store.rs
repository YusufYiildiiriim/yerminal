use super::*;

/// The free rectangle of an app, when it is stored as free (otherwise it opens locked).
pub fn free_rect(windows: &WindowPrefs, id: &str) -> Option<FreeRect> {
    windows
        .get(id)
        .filter(|p| p.mode == DockMode::Free)
        .and_then(|p| p.rect)
}

/// Stores an app as free at `rect`, or as locked (`None`: the entry is dropped).
pub fn set_free_rect(windows: &mut WindowPrefs, id: &str, rect: Option<FreeRect>) {
    match rect {
        Some(rect) => {
            windows.insert(
                id.to_owned(),
                WindowPref {
                    mode: DockMode::Free,
                    rect: Some(rect),
                },
            );
        }
        None => {
            windows.remove(id);
        }
    }
}

/// Keeps the preferences of registered ids only (a ready-made id or a kept saved app), free with a
/// plausible rectangle; anything else is what this code would not have written.
pub(crate) fn sanitize_windows(windows: WindowPrefs, apps: &[CustomApp]) -> WindowPrefs {
    windows
        .into_iter()
        .filter(|(id, pref)| {
            let known = builtin(id).is_some() || apps.iter().any(|a| a.id == *id);
            known && pref.mode == DockMode::Free && pref.rect.is_some_and(|r| r.plausible())
        })
        .collect()
}

/// Entries that are not what this code would have written are dropped: wrong kind or id shape,
/// a repeated id or path, an unusable name or path.
pub(crate) fn sanitize(apps: Vec<CustomApp>) -> Vec<CustomApp> {
    let mut kept: Vec<CustomApp> = Vec::new();
    for mut app in apps {
        let Ok(name) = clean_name(&app.name) else {
            continue;
        };
        let own = app.id.starts_with(CUSTOM_PREFIX) && !kept.iter().any(|k| k.id == app.id);
        let fine = own
            && match app.kind.as_str() {
                CUSTOM_KIND => {
                    app.url.is_empty()
                        && check_exe_syntax(&app.exe_path).is_ok()
                        && !kept
                            .iter()
                            .any(|k| k.kind == CUSTOM_KIND && same_exe(&k.exe_path, &app.exe_path))
                }
                WEB_KIND => {
                    app.exe_path.is_empty()
                        && clean_url(&app.url).is_ok_and(|u| u == app.url)
                        && !kept
                            .iter()
                            .any(|k| k.kind == WEB_KIND && same_url(&k.url, &app.url))
                }
                _ => false,
            };
        if fine {
            app.name = name;
            if app.kind == WEB_KIND {
                app.args = String::new();
                kept.push(app);
                continue;
            }
            // Unusable arguments (hand-edited file) are dropped; the entry itself stays.
            app.args = clean_args(&app.args).unwrap_or_default();
            kept.push(app);
        }
    }
    kept
}

/// Guard identity of a store path: its directory and file name when it is a tracked settings file.
fn guarded(path: &Path) -> Option<(&Path, &str)> {
    let name = path.file_name()?.to_str()?;
    let dir = path.parent()?;
    crate::settings_guard::is_tracked(name).then_some((dir, name))
}

/// Missing file: empty. Broken file: empty, and the file is kept aside as `.corrupt` so the next
/// save does not destroy it silently. A file changed outside the app and not yet approved is not
/// read: the last known good content is used.
pub fn load(path: &Path) -> Vec<CustomApp> {
    load_store(path).apps
}

/// The whole store: saved apps and window preferences (see `load` for missing and broken files).
pub fn load_store(path: &Path) -> Store {
    let last_good = guarded(path)
        .and_then(|(dir, name)| crate::settings_guard::last_good_if_changed(dir, name));
    let from_disk = last_good.is_none();
    let bytes = match last_good {
        Some(good) => good,
        None => match std::fs::read(path) {
            Ok(b) => b,
            Err(_) => return Store::default(),
        },
    };
    match serde_json::from_slice::<StoreFile>(&bytes) {
        Ok(file) => {
            let apps = sanitize(file.apps);
            let windows = sanitize_windows(file.windows, &apps);
            Store { apps, windows }
        }
        Err(_) => {
            if from_disk {
                let _ = std::fs::rename(path, path.with_extension("json.corrupt"));
            }
            Store::default()
        }
    }
}

/// Saves the app list; the window preferences already in the file are kept.
pub fn save(path: &Path, apps: &[CustomApp]) -> std::io::Result<()> {
    let windows = load_store(path).windows;
    save_store(
        path,
        &Store {
            apps: apps.to_vec(),
            windows,
        },
    )
}

/// Through a temporary file and a rename, so a reader never sees half a file. Preferences of apps
/// that are no longer in the list are dropped.
pub fn save_store(path: &Path, store: &Store) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let file = StoreFile {
        version: 1,
        apps: store.apps.clone(),
        windows: sanitize_windows(store.windows.clone(), &store.apps),
    };
    let bytes = serde_json::to_vec_pretty(&file).map_err(std::io::Error::other)?;
    if let Some((dir, name)) = guarded(path) {
        // Tmp + rename, hash and last-good copy under the guard lock.
        return crate::settings_guard::guarded_write(dir, name, &bytes);
    }
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Serialises read-modify-write of the store and holds the pending pick.
pub(crate) static STORE_LOCK: Mutex<()> = Mutex::new(());
pub(crate) static PENDING: Mutex<Pending> = Mutex::new(Pending(None));

pub(crate) fn store_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map(|d| d.join(STORE_FILE))
        .map_err(|e| e.to_string())
}

/// Reads the store for `app_panel_open` (the registry decides what an id launches).
pub fn load_for(app: &tauri::AppHandle) -> Result<Vec<CustomApp>, String> {
    Ok(load(&store_path(app)?))
}

pub(crate) fn seed() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(1)
}

pub(crate) fn mutate(
    app: &tauri::AppHandle,
    change: impl FnOnce(&mut Vec<CustomApp>) -> Result<(), String>,
) -> Result<Vec<AppInfo>, String> {
    let path = store_path(app)?;
    let _one_at_a_time = STORE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut store = load_store(&path);
    change(&mut store.apps)?;
    save_store(&path, &store).map_err(|e| format!("Cannot save the app list: {e}"))?;
    Ok(list_all(&store.apps))
}

/// The stored free rectangle of an app (None: it opens locked).
pub fn stored_free_rect(app: &tauri::AppHandle, id: &str) -> Option<FreeRect> {
    let path = store_path(app).ok()?;
    let _one_at_a_time = STORE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    free_rect(&load_store(&path).windows, id)
}

/// Sets the stored mode of `ids` to what `current` says right now: `Some(Some(rect))` free,
/// `Some(None)` locked, `None` (the tab is no longer open) leaves the stored value alone.
/// Returns whether anything changed. Asking at write time, not taking a value read earlier, means a
/// write that lost a race against a mode change cannot store the old mode.
pub fn refresh_window_modes(
    windows: &mut WindowPrefs,
    ids: &[String],
    current: impl Fn(&str) -> Option<Option<FreeRect>>,
) -> bool {
    let before = windows.clone();
    for id in ids {
        if let Some(rect) = current(id) {
            set_free_rect(windows, id, rect);
        }
    }
    *windows != before
}

/// Stores the current window mode of apps (see `refresh_window_modes`); `current` is asked under
/// the store lock, so the last write always stores the latest mode. Written only when something changed.
pub fn store_window_modes(
    app: &tauri::AppHandle,
    ids: &[String],
    current: impl Fn(&str) -> Option<Option<FreeRect>>,
) -> Result<(), String> {
    let path = store_path(app)?;
    let _one_at_a_time = STORE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut store = load_store(&path);
    if !refresh_window_modes(&mut store.windows, ids, current) {
        return Ok(());
    }
    save_store(&path, &store).map_err(|e| format!("Cannot save the window mode: {e}"))
}
