//! Apps of the right dock: the ready-made catalog (browser `--app` windows) and the user's own
//! apps (any local `.exe`, added once with a name).
//!
//! Safety: the page never supplies an executable path; it types the arguments only when it saves
//! or edits an app, and they are checked here (length, no control characters). A custom app is added by
//! a native file picker that this side opens; the chosen path is checked here and kept here
//! (`Pending`), and the page only sends the display name afterwards. `app_panel_open` takes a
//! registered id and nothing else: a ready-made id launches its fixed url in the user's browser,
//! a custom id launches the stored path with its stored arguments (plain text, split here by the
//! Windows quoting rules, handed over as an argument list, never through a shell). The registry is a small JSON file
//! in the app data folder; entries that do not pass the path check are ignored when loaded, so a
//! hand-edited file cannot point the launcher at a relative, network or device path.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const STORE_FILE: &str = "app-panel-apps.json";
pub const MAX_NAME_LEN: usize = 60;
pub const MAX_ARGS_LEN: usize = 1024;
const CUSTOM_KIND: &str = "custom";
const CUSTOM_PREFIX: &str = "custom-";

/// How a hosted browser app window shows its top: with its own caption (the whole window sits on
/// the dock box, like a window moved into it), or cropped so only the page shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum WindowMode {
    #[default]
    Caption,
    Crop,
}

/// A ready-made app: a site shown in the user's browser as an `--app` window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BuiltinApp {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    /// How the app's window title ends (or equals): picks the new window out of the ones a launch opens.
    pub title_hint: &'static str,
    /// How its window is hosted (caption shown by default; cropping is the other mode).
    pub mode: WindowMode,
}

pub const BUILTIN_APPS: [BuiltinApp; 3] = [
    BuiltinApp { id: "youtube-music", name: "YouTube Music", url: "https://music.youtube.com", title_hint: "YouTube Music", mode: WindowMode::Caption },
    BuiltinApp { id: "youtube", name: "YouTube", url: "https://www.youtube.com", title_hint: "YouTube", mode: WindowMode::Caption },
    BuiltinApp { id: "x", name: "X", url: "https://x.com", title_hint: "X", mode: WindowMode::Caption },
];

pub fn builtin(id: &str) -> Option<&'static BuiltinApp> {
    BUILTIN_APPS.iter().find(|app| app.id == id)
}

/// A user app: a local executable started with the stored arguments (plain text, may be empty).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CustomApp {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub kind: String,
    /// Older store files have no such field: they start without arguments.
    #[serde(default)]
    pub args: String,
}

/// What the page sees of an app: id, display name, kind, the arguments (text the page itself
/// typed) and the executable's file name. Never the path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppInfo {
    pub id: String,
    pub name: String,
    pub kind: &'static str,
    pub args: String,
    pub exe_name: String,
}

/// What a registered id launches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launch {
    Browser(&'static BuiltinApp),
    Custom(CustomApp),
}

pub fn list_all(custom: &[CustomApp]) -> Vec<AppInfo> {
    let ready = BUILTIN_APPS.iter().map(|a| AppInfo { id: a.id.to_owned(), name: a.name.to_owned(), kind: "builtin", args: String::new(), exe_name: String::new() });
    let own = custom.iter().map(|a| AppInfo {
        id: a.id.clone(),
        name: a.name.clone(),
        kind: CUSTOM_KIND,
        args: a.args.clone(),
        exe_name: Path::new(&a.exe_path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
    });
    ready.chain(own).collect()
}

/// Registered ids only: a ready-made id or a saved custom id. Anything else (a path, a url) is refused.
pub fn resolve(id: &str, custom: &[CustomApp]) -> Result<Launch, String> {
    if let Some(app) = builtin(id) {
        return Ok(Launch::Browser(app));
    }
    custom
        .iter()
        .find(|a| a.id == id)
        .cloned()
        .map(Launch::Custom)
        .ok_or_else(|| "Unknown app".to_owned())
}

// ---------------------------------------------------------------------------
// Path and name checks
// ---------------------------------------------------------------------------

/// Syntax of an acceptable executable path: absolute on a drive letter (`C:\` or `C:/`), no
/// network, device or `\\?\` form, no `.`/`..` segment, no stream suffix, no wildcard or control
/// character, and the file name ends in `.exe`.
pub fn check_exe_syntax(raw: &str) -> Result<(), String> {
    const NOT_ABSOLUTE: &str = "Choose an .exe file on a local drive";
    let bytes = raw.as_bytes();
    let drive_root = bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/');
    if !drive_root {
        return Err(NOT_ABSOLUTE.to_owned());
    }
    if raw.chars().any(|c| c.is_control() || "<>\"|?*".contains(c)) || raw[2..].contains(':') {
        return Err("The path contains characters that are not allowed".to_owned());
    }
    let segments: Vec<&str> = raw[3..].split(['\\', '/']).collect();
    if segments.iter().any(|s| *s == "." || *s == ".." || (!s.is_empty() && (s.ends_with(' ') || s.ends_with('.')))) {
        return Err("The path must not contain relative parts".to_owned());
    }
    let file = segments.last().copied().unwrap_or("");
    if file.len() <= 4 || !file.to_ascii_lowercase().ends_with(".exe") {
        return Err("Choose an .exe file".to_owned());
    }
    Ok(())
}

/// Full check of a picked path: syntax, a local (not network) drive, and the file exists.
pub fn validate_exe(raw: &str, exists: &dyn Fn(&Path) -> bool, is_remote: &dyn Fn(&Path) -> bool) -> Result<PathBuf, String> {
    check_exe_syntax(raw)?;
    let path = PathBuf::from(raw);
    if is_remote(&path) {
        return Err("Apps on a network drive cannot be added".to_owned());
    }
    if !exists(&path) {
        return Err("That file does not exist".to_owned());
    }
    Ok(path)
}

/// Check of a stored path right before it is started.
pub fn revalidate(raw: &str) -> Result<PathBuf, String> {
    validate_exe(raw, &|p| p.is_file(), &is_remote_drive)
}

/// Suggested display name: the file name without `.exe`.
pub fn default_name(exe_path: &str) -> String {
    Path::new(exe_path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn clean_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("Enter a name for the app".to_owned());
    }
    if name.chars().any(char::is_control) {
        return Err("The name contains characters that are not allowed".to_owned());
    }
    if name.chars().count() > MAX_NAME_LEN {
        return Err(format!("The name is longer than {MAX_NAME_LEN} characters"));
    }
    Ok(name.to_owned())
}

/// Arguments are plain text typed by the user: trimmed, at most `MAX_ARGS_LEN` characters, and
/// free of line breaks, NUL and any other control character (a tab included: words are split by spaces).
pub fn clean_args(raw: &str) -> Result<String, String> {
    let args = raw.trim();
    if args.chars().any(char::is_control) {
        return Err("The arguments contain characters that are not allowed".to_owned());
    }
    if args.chars().count() > MAX_ARGS_LEN {
        return Err(format!("The arguments are longer than {MAX_ARGS_LEN} characters"));
    }
    Ok(args.to_owned())
}

/// Splits the argument text into an argument list by the Windows command line rules
/// (`CommandLineToArgvW`): spaces and tabs separate words outside double quotes; a quote toggles
/// grouping and is dropped; `2n` backslashes before a quote give `n` backslashes (the quote then
/// toggles), `2n+1` give `n` backslashes and a literal quote; backslashes elsewhere are literal;
/// two quotes inside a quoted part make one literal quote. No shell is involved: `&`, `|`, `;`,
/// `$env:X`, `%X%` and backticks are ordinary characters.
pub fn split_args(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quoted = false;
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '\\' => {
                let mut slashes = 0;
                while i < chars.len() && chars[i] == '\\' {
                    slashes += 1;
                    i += 1;
                }
                started = true;
                if i < chars.len() && chars[i] == '"' {
                    word.extend(std::iter::repeat_n('\\', slashes / 2));
                    if slashes % 2 == 1 {
                        word.push('"');
                        i += 1;
                    }
                    // an even count leaves the quote to the next round, where it toggles
                } else {
                    word.extend(std::iter::repeat_n('\\', slashes));
                }
            }
            '"' => {
                started = true;
                if quoted && chars.get(i + 1) == Some(&'"') {
                    word.push('"');
                    i += 2;
                } else {
                    quoted = !quoted;
                    i += 1;
                }
            }
            c if (c == ' ' || c == '\t') && !quoted => {
                if started {
                    out.push(std::mem::take(&mut word));
                    started = false;
                }
                i += 1;
            }
            c => {
                started = true;
                word.push(c);
                i += 1;
            }
        }
    }
    if started {
        out.push(word);
    }
    out
}

fn same_exe(a: &str, b: &str) -> bool {
    crate::app_panel::same_path(a, b)
}

// ---------------------------------------------------------------------------
// List operations
// ---------------------------------------------------------------------------

/// `seed` makes the id (the caller passes the clock); a taken id moves on to the next number.
fn new_id(existing: &[CustomApp], seed: u128) -> String {
    let mut n = seed;
    loop {
        let id = format!("{CUSTOM_PREFIX}{n:x}");
        if !existing.iter().any(|a| a.id == id) && builtin(&id).is_none() {
            return id;
        }
        n = n.wrapping_add(1);
    }
}

pub fn add(list: &mut Vec<CustomApp>, name: &str, exe_path: &str, args: &str, seed: u128) -> Result<CustomApp, String> {
    let name = clean_name(name)?;
    let args = clean_args(args)?;
    check_exe_syntax(exe_path)?;
    if list.iter().any(|a| same_exe(&a.exe_path, exe_path)) {
        return Err("That app is already in the list".to_owned());
    }
    let app = CustomApp { id: new_id(list, seed), name, exe_path: exe_path.to_owned(), kind: CUSTOM_KIND.to_owned(), args };
    list.push(app.clone());
    Ok(app)
}

/// Changes the name and the arguments of a saved app. The executable path is never touched: to
/// point an entry at another file, remove it and add it again through the file picker.
pub fn update(list: &mut [CustomApp], id: &str, name: &str, args: &str) -> Result<(), String> {
    let name = clean_name(name)?;
    let args = clean_args(args)?;
    let app = list.iter_mut().find(|a| a.id == id).ok_or("Unknown app")?;
    app.name = name;
    app.args = args;
    Ok(())
}

pub fn remove(list: &mut Vec<CustomApp>, id: &str) -> Result<CustomApp, String> {
    let index = list.iter().position(|a| a.id == id).ok_or("Unknown app")?;
    Ok(list.remove(index))
}

/// The path picked by the file dialog, waiting for the page to name it. Only the newest pick is kept.
#[derive(Debug, Default)]
pub struct Pending(Option<String>);

impl Pending {
    pub fn set(&mut self, path: String) {
        self.0 = Some(path);
    }

    pub fn take(&mut self) -> Option<String> {
        self.0.take()
    }
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize)]
struct StoreFile {
    version: u32,
    apps: Vec<CustomApp>,
    /// Older store files have no window preferences: every app starts locked.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    windows: BTreeMap<String, WindowPref>,
}

/// Where a hosted window sits on the dock: locked (fills the dock box, the default) or free.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockMode {
    Locked,
    Free,
}

/// A free window's outer rectangle in device pixels, relative to the top left corner of the dock
/// box. Pixels, not fractions of the dock: the size the user chose must not change when the dock is
/// resized; it is only clamped into a smaller dock when placed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FreeRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Largest coordinate or size a stored rectangle may have (anything above is a hand-edited file).
const MAX_FREE_COORD: i32 = 32_768;

impl FreeRect {
    fn plausible(&self) -> bool {
        let size = 1..=MAX_FREE_COORD;
        let place = -MAX_FREE_COORD..=MAX_FREE_COORD;
        size.contains(&self.width) && size.contains(&self.height) && place.contains(&self.x) && place.contains(&self.y)
    }
}

/// The stored window preference of one app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowPref {
    pub mode: DockMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<FreeRect>,
}

/// Window preferences by app id (a ready-made id or a saved app id). Absence means locked.
pub type WindowPrefs = BTreeMap<String, WindowPref>;

/// Everything the store file holds.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Store {
    pub apps: Vec<CustomApp>,
    pub windows: WindowPrefs,
}

/// The free rectangle of an app, when it is stored as free (otherwise it opens locked).
pub fn free_rect(windows: &WindowPrefs, id: &str) -> Option<FreeRect> {
    windows.get(id).filter(|p| p.mode == DockMode::Free).and_then(|p| p.rect)
}

/// Stores an app as free at `rect`, or as locked (`None`: the entry is dropped).
pub fn set_free_rect(windows: &mut WindowPrefs, id: &str, rect: Option<FreeRect>) {
    match rect {
        Some(rect) => {
            windows.insert(id.to_owned(), WindowPref { mode: DockMode::Free, rect: Some(rect) });
        }
        None => {
            windows.remove(id);
        }
    }
}

/// Keeps the preferences of registered ids only (a ready-made id or a kept saved app), free with a
/// plausible rectangle; anything else is what this code would not have written.
fn sanitize_windows(windows: WindowPrefs, apps: &[CustomApp]) -> WindowPrefs {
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
fn sanitize(apps: Vec<CustomApp>) -> Vec<CustomApp> {
    let mut kept: Vec<CustomApp> = Vec::new();
    for mut app in apps {
        let Ok(name) = clean_name(&app.name) else { continue };
        let fine = app.kind == CUSTOM_KIND
            && app.id.starts_with(CUSTOM_PREFIX)
            && check_exe_syntax(&app.exe_path).is_ok()
            && !kept.iter().any(|k| k.id == app.id || same_exe(&k.exe_path, &app.exe_path));
        if fine {
            app.name = name;
            // Unusable arguments (hand-edited file) are dropped; the entry itself stays.
            app.args = clean_args(&app.args).unwrap_or_default();
            kept.push(app);
        }
    }
    kept
}

/// Missing file: empty. Broken file: empty, and the file is kept aside as `.corrupt` so the next
/// save does not destroy it silently.
pub fn load(path: &Path) -> Vec<CustomApp> {
    load_store(path).apps
}

/// The whole store: saved apps and window preferences (see `load` for missing and broken files).
pub fn load_store(path: &Path) -> Store {
    let Ok(bytes) = std::fs::read(path) else { return Store::default() };
    match serde_json::from_slice::<StoreFile>(&bytes) {
        Ok(file) => {
            let apps = sanitize(file.apps);
            let windows = sanitize_windows(file.windows, &apps);
            Store { apps, windows }
        }
        Err(_) => {
            let _ = std::fs::rename(path, path.with_extension("json.corrupt"));
            Store::default()
        }
    }
}

/// Saves the app list; the window preferences already in the file are kept.
pub fn save(path: &Path, apps: &[CustomApp]) -> std::io::Result<()> {
    let windows = load_store(path).windows;
    save_store(path, &Store { apps: apps.to_vec(), windows })
}

/// Through a temporary file and a rename, so a reader never sees half a file. Preferences of apps
/// that are no longer in the list are dropped.
pub fn save_store(path: &Path, store: &Store) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    let file = StoreFile { version: 1, apps: store.apps.clone(), windows: sanitize_windows(store.windows.clone(), &store.apps) };
    std::fs::write(&tmp, serde_json::to_vec_pretty(&file).map_err(std::io::Error::other)?)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Serialises read-modify-write of the store and holds the pending pick.
static STORE_LOCK: Mutex<()> = Mutex::new(());
static PENDING: Mutex<Pending> = Mutex::new(Pending(None));

fn store_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map(|d| d.join(STORE_FILE)).map_err(|e| e.to_string())
}

/// Reads the store for `app_panel_open` (the registry decides what an id launches).
pub fn load_for(app: &tauri::AppHandle) -> Result<Vec<CustomApp>, String> {
    Ok(load(&store_path(app)?))
}

fn seed() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(1)
}

fn mutate(app: &tauri::AppHandle, change: impl FnOnce(&mut Vec<CustomApp>) -> Result<(), String>) -> Result<Vec<AppInfo>, String> {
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
pub fn refresh_window_modes(windows: &mut WindowPrefs, ids: &[String], current: impl Fn(&str) -> Option<Option<FreeRect>>) -> bool {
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
pub fn store_window_modes(app: &tauri::AppHandle, ids: &[String], current: impl Fn(&str) -> Option<Option<FreeRect>>) -> Result<(), String> {
    let path = store_path(app)?;
    let _one_at_a_time = STORE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let mut store = load_store(&path);
    if !refresh_window_modes(&mut store.windows, ids, current) {
        return Ok(());
    }
    save_store(&path, &store).map_err(|e| format!("Cannot save the window mode: {e}"))
}

#[cfg(windows)]
fn is_remote_drive(path: &Path) -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    const DRIVE_REMOTE: u32 = 4;
    let Some(letter) = path.to_string_lossy().chars().next() else { return true };
    let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { GetDriveTypeW(root.as_ptr()) == DRIVE_REMOTE }
}

#[cfg(not(windows))]
fn is_remote_drive(_path: &Path) -> bool {
    false
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PickedApp {
    pub default_name: String,
}

#[tauri::command(async)]
pub fn app_panel_apps_list(app: tauri::AppHandle) -> Result<Vec<AppInfo>, String> {
    Ok(list_all(&load_for(&app)?))
}

/// Opens the native file picker (this side, on the page's request) and keeps the checked path
/// here. `None` when the picker was cancelled.
#[tauri::command(async)]
pub fn app_panel_app_pick(app: tauri::AppHandle) -> Result<Option<PickedApp>, String> {
    use tauri_plugin_dialog::DialogExt;
    let Some(chosen) = app.dialog().file().set_title("Choose an app to add").add_filter("Programs", &["exe"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    let path = validate_exe(&path.to_string_lossy(), &|p| p.is_file(), &is_remote_drive)?;
    let path = path.to_string_lossy().into_owned();
    let picked = PickedApp { default_name: default_name(&path) };
    PENDING.lock().unwrap_or_else(|p| p.into_inner()).set(path);
    Ok(Some(picked))
}

/// Saves the pending pick under the given name (empty: the file name). Needs a pick first; the
/// page cannot name a path.
#[tauri::command(async)]
pub fn app_panel_app_register(app: tauri::AppHandle, name: String, args: Option<String>) -> Result<Vec<AppInfo>, String> {
    let path = PENDING.lock().unwrap_or_else(|p| p.into_inner()).take().ok_or("Choose an app first")?;
    let name = if name.trim().is_empty() { default_name(&path) } else { name };
    let args = args.unwrap_or_default();
    mutate(&app, |list| add(list, &name, &path, &args, seed()).map(|_| ()))
}

/// Name and arguments of a saved app; the path stays as picked.
#[tauri::command(async)]
pub fn app_panel_app_update(app: tauri::AppHandle, id: String, name: String, args: Option<String>) -> Result<Vec<AppInfo>, String> {
    let args = args.unwrap_or_default();
    mutate(&app, |list| update(list, &id, &name, &args))
}

/// Removes the entry from the list only; an open window of that app is left alone.
#[tauri::command(async)]
pub fn app_panel_app_remove(app: tauri::AppHandle, id: String) -> Result<Vec<AppInfo>, String> {
    mutate(&app, |list| remove(list, &id).map(|_| ()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    const CHARMAP: &str = r"C:\Windows\System32\charmap.exe";
    fn exists(_: &Path) -> bool {
        true
    }
    fn local(_: &Path) -> bool {
        false
    }

    #[test]
    fn a_plain_absolute_exe_path_is_accepted() {
        assert!(validate_exe(CHARMAP, &exists, &local).is_ok());
        assert!(validate_exe("D:/Tools/postman/Postman.EXE", &exists, &local).is_ok());
    }

    #[test]
    fn relative_unc_device_and_parent_paths_are_refused() {
        for bad in [
            "charmap.exe",
            r"Windows\System32\charmap.exe",
            r"\\server\share\x.exe",
            "//server/share/x.exe",
            r"\\?\C:\Windows\System32\charmap.exe",
            r"\\.\pipe\x.exe",
            r"C:\Tools\..\Windows\charmap.exe",
            r"C:Tools\x.exe",
            r"C:\Tools\x.exe:stream",
            r"C:\Tools\x?.exe",
            "",
        ] {
            assert!(validate_exe(bad, &exists, &local).is_err(), "should refuse {bad:?}");
        }
    }

    #[test]
    fn only_exe_files_that_exist_on_a_local_drive_are_accepted() {
        assert!(validate_exe(r"C:\Tools\run.bat", &exists, &local).is_err());
        assert!(validate_exe(r"C:\Tools\run.exe.txt", &exists, &local).is_err());
        assert!(validate_exe(r"C:\Tools\folder.exe\", &exists, &local).is_err());
        assert!(validate_exe(CHARMAP, &|_: &Path| false, &local).is_err());
        assert!(validate_exe(CHARMAP, &exists, &|_: &Path| true).is_err());
    }

    #[test]
    fn default_name_is_the_file_stem() {
        assert_eq!(default_name(CHARMAP), "charmap");
        assert_eq!(default_name("D:/Tools/Android Studio/bin/studio64.exe"), "studio64");
    }

    #[test]
    fn names_are_trimmed_and_must_be_short_and_printable() {
        assert_eq!(clean_name("  Postman ").unwrap(), "Postman");
        assert!(clean_name("   ").is_err());
        assert!(clean_name("a\nb").is_err());
        assert!(clean_name(&"x".repeat(MAX_NAME_LEN + 1)).is_err());
        assert!(clean_name(&"x".repeat(MAX_NAME_LEN)).is_ok());
    }

    #[test]
    fn ids_are_generated_here_and_never_collide() {
        let mut list = Vec::new();
        let a = add(&mut list, "A", CHARMAP, "", 7).unwrap();
        let b = add(&mut list, "B", r"C:\Tools\b.exe", "", 7).unwrap();
        assert!(a.id.starts_with("custom-"));
        assert_ne!(a.id, b.id);
        assert_eq!(a.kind, "custom");
        assert!(builtin(&a.id).is_none());
    }

    #[test]
    fn the_same_exe_is_not_listed_twice() {
        let mut list = Vec::new();
        add(&mut list, "A", CHARMAP, "", 1).unwrap();
        assert!(add(&mut list, "B", &CHARMAP.to_lowercase().replace('\\', "/"), "", 2).is_err());
        assert_eq!(list.len(), 1);
    }

    #[test]
    fn update_and_remove_work_on_custom_apps_only() {
        let mut list = Vec::new();
        let app = add(&mut list, "A", CHARMAP, "", 1).unwrap();
        update(&mut list, &app.id, " Map ", " -x  y ").unwrap();
        assert_eq!((list[0].name.as_str(), list[0].args.as_str()), ("Map", "-x  y"));
        assert!(update(&mut list, &app.id, "", "").is_err());
        assert!(update(&mut list, &app.id, "Map", "a\nb").is_err());
        assert_eq!(list[0].args, "-x  y", "a refused update changes nothing");
        assert!(update(&mut list, "youtube", "Y", "").is_err());
        assert!(remove(&mut list, "youtube").is_err());
        assert_eq!(remove(&mut list, &app.id).unwrap().exe_path, CHARMAP);
        assert!(list.is_empty());
    }

    #[test]
    fn arguments_split_on_spaces_and_tabs() {
        assert_eq!(split_args("-avd Medium_Phone"), ["-avd", "Medium_Phone"]);
        assert_eq!(split_args("  a   b\tc  "), ["a", "b", "c"]);
        assert!(split_args("").is_empty());
        assert!(split_args("   ").is_empty());
    }

    #[test]
    fn double_quotes_group_words_and_vanish() {
        assert_eq!(split_args(r#"-name "My Phone" x"#), ["-name", "My Phone", "x"]);
        assert_eq!(split_args(r#"a"b c"d"#), ["ab cd"]);
        assert_eq!(split_args(r#""""#), [""]);
        assert_eq!(split_args(r#"--path="C:\Program Files\x""#), [r"--path=C:\Program Files\x"]);
        // An unterminated quote runs to the end, as Windows does.
        assert_eq!(split_args(r#"a "b c"#), ["a", "b c"]);
    }

    #[test]
    fn backslashes_only_count_before_a_quote() {
        assert_eq!(split_args(r"C:\dir\file a\b"), [r"C:\dir\file", r"a\b"]);
        // 2n backslashes + quote: n backslashes, the quote toggles grouping.
        assert_eq!(split_args(r#"a\\"b c" d"#), [r"a\b c", "d"]);
        // 2n+1 backslashes + quote: n backslashes and a literal quote.
        assert_eq!(split_args(r#"\"x"#), [r#""x"#]);
        assert_eq!(split_args(r#"a\\\"b"#), [r#"a\"b"#]);
        // A closing quote right after a path with a trailing doubled backslash.
        assert_eq!(split_args(r#""C:\dir\\" y"#), [r"C:\dir\", "y"]);
        // Inside a quoted part, two quotes make one literal quote.
        assert_eq!(split_args(r#""a ""b"" c""#), [r#"a "b" c"#]);
    }

    #[test]
    fn shell_syntax_is_plain_text() {
        assert_eq!(split_args("a & b | c ; $env:X > out"), ["a", "&", "b", "|", "c", ";", "$env:X", ">", "out"]);
        assert_eq!(split_args(r"%LOCALAPPDATA%\x `echo` $(y)"), [r"%LOCALAPPDATA%\x", "`echo`", "$(y)"]);
    }

    #[test]
    fn arguments_are_trimmed_short_and_printable() {
        assert_eq!(clean_args("  -avd Medium_Phone ").unwrap(), "-avd Medium_Phone");
        assert_eq!(clean_args("").unwrap(), "");
        assert_eq!(clean_args("   ").unwrap(), "");
        for bad in ["a\nb", "a\rb", "a\0b", "a\x07b", "a\tb", "a\u{85}b"] {
            assert!(clean_args(bad).is_err(), "should refuse {bad:?}");
        }
        assert!(clean_args(&"x".repeat(MAX_ARGS_LEN)).is_ok());
        assert!(clean_args(&"x".repeat(MAX_ARGS_LEN + 1)).is_err());
        assert!(clean_args(&"\u{e9}".repeat(MAX_ARGS_LEN)).is_ok(), "the limit counts characters");
    }

    #[test]
    fn an_app_keeps_its_arguments_and_the_page_sees_them_but_no_path() {
        let mut list = Vec::new();
        let app = add(&mut list, "Phone", CHARMAP, " -avd Medium_Phone ", 1).unwrap();
        assert_eq!(app.args, "-avd Medium_Phone");
        assert!(add(&mut list, "B", r"C:\Tools\b.exe", "bad\narg", 2).is_err());
        assert_eq!(list.len(), 1);
        let info = list_all(&list).pop().unwrap();
        assert_eq!((info.args.as_str(), info.exe_name.as_str()), ("-avd Medium_Phone", "charmap.exe"));
        assert!(!serde_json::to_string(&info).unwrap().contains("System32"));
    }

    #[test]
    fn old_store_entries_without_arguments_load_with_empty_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(
            &path,
            r#"{"version":1,"apps":[{"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"}]}"#,
        )
        .unwrap();
        let list = load(&path);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].args, "");
    }

    #[test]
    fn bad_or_overlong_stored_arguments_are_dropped_but_the_entry_stays() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        let long = "x".repeat(MAX_ARGS_LEN + 1);
        let body = format!(
            r#"{{"version":1,"apps":[
              {{"id":"custom-1","name":"Good","exe_path":"C:\\Tools\\a.exe","kind":"custom","args":"-avd X"}},
              {{"id":"custom-2","name":"Ctl","exe_path":"C:\\Tools\\b.exe","kind":"custom","args":"a\nb"}},
              {{"id":"custom-3","name":"Long","exe_path":"C:\\Tools\\c.exe","kind":"custom","args":"{long}"}}
            ]}}"#
        );
        std::fs::write(&path, body).unwrap();
        let list = load(&path);
        assert_eq!(list.iter().map(|a| a.args.as_str()).collect::<Vec<_>>(), ["-avd X", "", ""]);
    }

    #[test]
    fn the_catalog_lives_here_with_https_urls() {
        let ids: Vec<_> = BUILTIN_APPS.iter().map(|a| a.id).collect();
        assert_eq!(ids, ["youtube-music", "youtube", "x"]);
        assert!(BUILTIN_APPS.iter().all(|a| a.url.starts_with("https://") && !a.title_hint.is_empty()));
        assert_eq!(builtin("x").unwrap().name, "X");
    }

    #[test]
    fn listing_puts_ready_made_apps_first_then_the_saved_ones() {
        let mut list = Vec::new();
        add(&mut list, "Postman", CHARMAP, "", 1).unwrap();
        let infos = list_all(&list);
        assert_eq!(infos.len(), 4);
        assert_eq!((infos[0].id.as_str(), infos[0].kind), ("youtube-music", "builtin"));
        assert_eq!((infos[3].name.as_str(), infos[3].kind), ("Postman", "custom"));
    }

    #[test]
    fn resolve_knows_registered_ids_only() {
        let mut list = Vec::new();
        let app = add(&mut list, "A", CHARMAP, "", 1).unwrap();
        assert!(matches!(resolve("x", &list), Ok(Launch::Browser(a)) if a.id == "x"));
        assert!(matches!(resolve(&app.id, &list), Ok(Launch::Custom(a)) if a.exe_path == CHARMAP));
        assert!(resolve("C:/Windows/System32/cmd.exe", &list).is_err());
        assert!(resolve("custom-unknown", &list).is_err());
    }

    #[test]
    fn the_store_round_trips_and_a_missing_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        assert!(load(&path).is_empty());
        let mut list = Vec::new();
        add(&mut list, "A", CHARMAP, "", 1).unwrap();
        save(&path, &list).unwrap();
        assert_eq!(load(&path), list);
        assert!(!dir.path().join("app-panel-apps.json.tmp").exists());
    }

    #[test]
    fn a_broken_store_falls_back_to_empty_and_is_kept_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(&path, "{ not json").unwrap();
        assert!(load(&path).is_empty());
        assert!(dir.path().join("app-panel-apps.json.corrupt").exists());
    }

    #[test]
    fn tampered_entries_are_dropped_on_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(
            &path,
            r#"{"version":1,"apps":[
              {"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"},
              {"id":"custom-2","name":"Unc","exe_path":"\\\\evil\\share\\x.exe","kind":"custom"},
              {"id":"custom-3","name":"Rel","exe_path":"x.exe","kind":"custom"},
              {"id":"x","name":"Shadow","exe_path":"C:\\Tools\\x.exe","kind":"custom"},
              {"id":"custom-1","name":"Dup","exe_path":"C:\\Tools\\dup.exe","kind":"custom"}
            ]}"#,
        )
        .unwrap();
        let list = load(&path);
        assert_eq!(list.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["Ok"]);
    }

    // #74: the window mode and the free rectangle live in the same store file, per app id.

    const FREE: FreeRect = FreeRect { x: 20, y: 30, width: 300, height: 400 };

    #[test]
    fn a_free_window_preference_round_trips_with_the_app_list() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        let mut store = Store::default();
        let app = add(&mut store.apps, "Phone", CHARMAP, "", 1).unwrap();
        set_free_rect(&mut store.windows, "x", Some(FREE));
        set_free_rect(&mut store.windows, &app.id, Some(FreeRect { x: 0, y: 0, width: 411, height: 914 }));
        save_store(&path, &store).unwrap();
        let back = load_store(&path);
        assert_eq!(back, store);
        assert_eq!(free_rect(&back.windows, "x"), Some(FREE));
        let text = std::fs::read_to_string(&path).unwrap();
        let json: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(json["windows"]["x"], serde_json::json!({ "mode": "free", "rect": { "x": 20, "y": 30, "width": 300, "height": 400 } }));
    }

    #[test]
    fn an_app_without_a_stored_preference_starts_locked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(&path, r#"{"version":1,"apps":[]}"#).unwrap();
        let store = load_store(&path);
        assert!(store.windows.is_empty());
        assert_eq!(free_rect(&store.windows, "x"), None);
        assert_eq!(free_rect(&load_store(&dir.path().join("missing.json")).windows, "x"), None);
    }

    #[test]
    fn locking_an_app_again_drops_its_preference() {
        let mut windows = Default::default();
        set_free_rect(&mut windows, "x", Some(FREE));
        set_free_rect(&mut windows, "x", None);
        assert!(windows.is_empty());
    }

    #[test]
    fn saving_the_app_list_keeps_the_window_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        let mut store = Store::default();
        set_free_rect(&mut store.windows, "youtube", Some(FREE));
        save_store(&path, &store).unwrap();
        let mut list = load(&path);
        add(&mut list, "A", CHARMAP, "", 1).unwrap();
        save(&path, &list).unwrap();
        let back = load_store(&path);
        assert_eq!(back.apps, list);
        assert_eq!(free_rect(&back.windows, "youtube"), Some(FREE));
    }

    #[test]
    fn stored_preferences_for_unknown_apps_or_with_bad_rectangles_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(
            &path,
            r#"{"version":1,"apps":[{"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"}],
              "windows":{
                "x":{"mode":"free","rect":{"x":20,"y":30,"width":300,"height":400}},
                "custom-1":{"mode":"free","rect":{"x":0,"y":0,"width":411,"height":914}},
                "custom-9":{"mode":"free","rect":{"x":0,"y":0,"width":10,"height":10}},
                "C:/Windows/System32/cmd.exe":{"mode":"free","rect":{"x":0,"y":0,"width":10,"height":10}},
                "youtube":{"mode":"free","rect":{"x":0,"y":0,"width":0,"height":10}},
                "youtube-music":{"mode":"free","rect":{"x":0,"y":0,"width":99999,"height":10}}
              }}"#,
        )
        .unwrap();
        let store = load_store(&path);
        assert_eq!(store.windows.keys().map(String::as_str).collect::<Vec<_>>(), ["custom-1", "x"]);
    }

    #[test]
    fn a_locked_or_rectangle_less_entry_counts_as_locked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STORE_FILE);
        std::fs::write(&path, r#"{"version":1,"apps":[],"windows":{"x":{"mode":"locked"},"youtube":{"mode":"free"}}}"#).unwrap();
        let store = load_store(&path);
        assert_eq!(free_rect(&store.windows, "x"), None);
        assert_eq!(free_rect(&store.windows, "youtube"), None);
    }

    #[test]
    fn a_write_stores_the_current_mode_so_a_stale_rectangle_never_revives_a_locked_app() {
        // The follow loop saw "x" moved while it was free; the user locked it before the write.
        // The write asks for the mode right now (under the store lock), not for the old rectangle.
        let mut windows = WindowPrefs::new();
        let ids = ["x".to_owned()];
        assert!(!refresh_window_modes(&mut windows, &ids, |_| Some(None)));
        assert_eq!(free_rect(&windows, "x"), None);
        // Still free: the current rectangle is stored.
        assert!(refresh_window_modes(&mut windows, &ids, |_| Some(Some(FREE))));
        assert_eq!(free_rect(&windows, "x"), Some(FREE));
        // A tab that is no longer open keeps what was stored.
        assert!(!refresh_window_modes(&mut windows, &ids, |_| None));
        assert_eq!(free_rect(&windows, "x"), Some(FREE));
        // Locked now: the entry goes.
        assert!(refresh_window_modes(&mut windows, &ids, |_| Some(None)));
        assert!(windows.is_empty());
    }

    #[test]
    fn a_picked_path_is_held_once_and_consumed_by_register() {
        let mut pending = Pending::default();
        assert!(pending.take().is_none());
        pending.set(CHARMAP.to_owned());
        pending.set(r"C:\Tools\b.exe".to_owned());
        assert_eq!(pending.take().as_deref(), Some(r"C:\Tools\b.exe"));
        assert!(pending.take().is_none());
    }
}
