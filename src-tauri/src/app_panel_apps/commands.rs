use super::*;

#[cfg(windows)]
pub(crate) fn is_remote_drive(path: &Path) -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    const DRIVE_REMOTE: u32 = 4;
    let Some(letter) = path.to_string_lossy().chars().next() else {
        return true;
    };
    let root: Vec<u16> = format!("{letter}:\\")
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe { GetDriveTypeW(root.as_ptr()) == DRIVE_REMOTE }
}

#[cfg(not(windows))]
pub(crate) fn is_remote_drive(_path: &Path) -> bool {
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
    let Some(chosen) = app
        .dialog()
        .file()
        .set_title("Choose an app to add")
        .add_filter("Programs", &["exe"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = chosen.into_path().map_err(|e| e.to_string())?;
    let path = validate_exe(&path.to_string_lossy(), &|p| p.is_file(), &is_remote_drive)?;
    let path = path.to_string_lossy().into_owned();
    let picked = PickedApp {
        default_name: default_name(&path),
    };
    PENDING.lock().unwrap_or_else(|p| p.into_inner()).set(path);
    Ok(Some(picked))
}

/// Saves the pending pick under the given name (empty: the file name). Needs a pick first; the
/// page cannot name a path.
#[tauri::command(async)]
pub fn app_panel_app_register(
    app: tauri::AppHandle,
    name: String,
    args: Option<String>,
) -> Result<Vec<AppInfo>, String> {
    let path = PENDING
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
        .ok_or("Choose an app first")?;
    let name = if name.trim().is_empty() {
        default_name(&path)
    } else {
        name
    };
    let args = args.unwrap_or_default();
    mutate(&app, |list| {
        add(list, &name, &path, &args, seed()).map(|_| ())
    })
}

/// Name and arguments of a saved app; the path stays as picked.
#[tauri::command(async)]
pub fn app_panel_app_update(
    app: tauri::AppHandle,
    id: String,
    name: String,
    args: Option<String>,
) -> Result<Vec<AppInfo>, String> {
    let args = args.unwrap_or_default();
    mutate(&app, |list| update(list, &id, &name, &args))
}

/// Removes the entry from the list only; an open window of that app is left alone.
#[tauri::command(async)]
pub fn app_panel_app_remove(app: tauri::AppHandle, id: String) -> Result<Vec<AppInfo>, String> {
    mutate(&app, |list| remove(list, &id).map(|_| ()))
}
