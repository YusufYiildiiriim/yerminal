use super::*;
use crate::design::launch::{stop_tree, LaunchError, LaunchSpec, Started, LAUNCH_TIMEOUT};

/// Same executable in watchdog mode: no window, no Tauri, only waits for this process to end.
pub(crate) fn spawn_watchdog(path: &Path) -> bool {
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    Command::new(exe)
        .arg(app_panel_rescue::WATCHDOG_FLAG)
        .arg(std::process::id().to_string())
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .is_ok()
}

/// Remembers where the rescue file lives (called by every command that has the app handle).
pub(crate) fn remember_rescue_dir(panel: &mut Panel, app: &AppHandle) {
    if panel.rescue_dir.is_none() {
        panel.rescue_dir = app.path().app_data_dir().ok();
    }
}

/// Start-up fallback: windows left behind by a yerminal that died are given back.
pub fn rescue_orphans(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        app_panel_rescue::rescue_orphans(&dir);
    }
}

/// Starts the follow loop (once). Light polling: a few window queries every 40 ms, no
/// placement unless something moved; it stops when the last hosted window is gone.
pub(crate) fn ensure_follower(panel: &mut Panel, app: &AppHandle) {
    use tauri::Emitter;
    if panel.following {
        return;
    }
    panel.following = true;
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(FOLLOW_INTERVAL_MS));
        let (finished, changed) = {
            let mut panel = lock_panel();
            let gone = panel.registry.prune(window_exists);
            let changed = (!gone.is_empty()).then(|| panel.registry.state());
            let done = panel.registry.entries().is_empty() || !window_exists(panel.main);
            if done {
                panel.following = false;
            }
            (done, changed)
        };
        if let Some(state) = changed {
            let _ = app.emit(STATE_EVENT, state);
        }
        if finished {
            run_pass(|i, d| {
                d.applied = Applied::default();
                sync_rescue(i, d);
            });
            return;
        }
        apply_now();
        store_moved_rects(&app);
    });
}

/// Stores the rectangles free windows were moved to (the follow loop saw the user finish a move
/// or resize). Outside both locks: only the bookkeeping is copied under the panel lock.
pub(crate) fn store_moved_rects(app: &AppHandle) {
    let ids = std::mem::take(&mut lock_panel().free_dirty);
    if !ids.is_empty() {
        // A preference only: the window keeps working when it cannot be written.
        let _ = app_panel_apps::store_window_modes(app, &ids, current_mode);
    }
}

/// The mode of an open tab right now (None: not open). Asked under the store lock, so a write
/// always stores the latest mode; the order is always store lock, then panel lock.
pub(crate) fn current_mode(id: &str) -> Option<Option<app_panel_apps::FreeRect>> {
    lock_panel()
        .registry
        .entries()
        .iter()
        .find(|e| e.id == id)
        .map(|e| e.free.map(Into::into))
}

/// Launches the app and waits for the window that appears because of it. Windows that existed
/// before the launch (the user's own) are never taken; if none appears, the user is told.
pub(crate) fn obtain_window(url: &str, hint: &str) -> Result<isize, String> {
    let browser = find_browser()?;
    let before: Vec<isize> = top_windows().iter().map(|w| w.hwnd).collect();
    // The child handle is dropped on purpose: the launcher is either the user's browser
    // itself or a stub that hands over and exits. Neither is ever killed from here.
    #[allow(unused_mut)]
    let mut args = app_launch_args(url);
    // Debug builds only: lets an experiment use a throwaway profile (never set in production).
    #[cfg(debug_assertions)]
    if let Ok(dir) = std::env::var("YERMINAL_APP_PANEL_PROFILE_DIR") {
        args.insert(0, format!("--user-data-dir={dir}"));
    }
    Command::new(&browser.exe)
        .args(args)
        .spawn()
        .map_err(|e| format!("Cannot start {}: {e}", browser.name))?;
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        if let Some(found) = pick_new_window(
            &before,
            &top_windows(),
            CHROMIUM_WINDOW_CLASS,
            hint,
            &browser.exe.to_string_lossy(),
        ) {
            return Ok(found);
        }
        if Instant::now() >= deadline {
            return Err(NO_NEW_WINDOW_MESSAGE.to_owned());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Starts one of the user's own apps (the stored path and its stored arguments as an argument
/// list, never through a shell; its own folder as the
/// working directory, no inherited streams) and waits for the window it opens: owned by the
/// started exe or by a process below it. If none appears the user is told; the process that
/// was started is never killed from here.
pub(crate) fn obtain_own_window(exe: &Path, args: &[String]) -> Result<isize, String> {
    use std::process::Stdio;
    let before: Vec<isize> = top_windows().iter().map(|w| w.hwnd).collect();
    let mut command = Command::new(exe);
    command.args(args);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    let child = command
        .spawn()
        .map_err(|e| format!("Cannot start the app: {e}"))?;
    let exe_text = exe.to_string_lossy().into_owned();
    let deadline = Instant::now() + Duration::from_secs(15);
    wait_for_own_window(&before, child.id(), &exe_text, deadline)
        .ok_or_else(|| NO_OWN_WINDOW_MESSAGE.to_owned())
}

/// Waits until a new framed top-level window of `exe` or of a process below `launched` shows
/// (see `pick_custom_window`); None at `deadline`.
pub(crate) fn wait_for_own_window(
    before: &[isize],
    launched: u32,
    exe: &str,
    deadline: Instant,
) -> Option<isize> {
    loop {
        let windows = top_windows();
        // The process table is read at most once per round, and only when a new window of an
        // unknown program needs to be checked against the process tree.
        let mut parents: Option<std::collections::HashMap<u32, u32>> = None;
        let mut in_tree = |pid: u32| {
            let map = parents.get_or_insert_with(process_parents);
            descends_from(pid, launched, &|p| map.get(&p).copied())
        };
        if let Some(found) = pick_custom_window(before, &windows, exe, &mut in_tree) {
            return Some(found);
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// Starts a program for the design area (`design_open {target: {command}}`): an argument list,
/// never a shell, no console window of its own, no inherited streams. Waits for a window of that
/// process or one below it; when none shows in time the started process tree is stopped again.
pub fn start_for_design(spec: &LaunchSpec) -> Result<Started, LaunchError> {
    use std::os::windows::process::CommandExt;
    use std::process::Stdio;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let before: Vec<isize> = top_windows().iter().map(|w| w.hwnd).collect();
    let child = Command::new(&spec.command)
        .args(&spec.args)
        .current_dir(&spec.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| LaunchError::Spawn(format!("Cannot start `{}`: {e}", spec.command)))?;
    let pid = child.id();
    match wait_for_own_window(&before, pid, "", Instant::now() + LAUNCH_TIMEOUT) {
        Some(hwnd) => Ok(Started { pid, hwnd }),
        None => {
            stop_tree(pid, None);
            Err(LaunchError::NoWindow(format!(
                "`{}` started but showed no window within {} s; it was stopped",
                spec.command,
                LAUNCH_TIMEOUT.as_secs()
            )))
        }
    }
}

/// Hosts the window of a program the design area started (see `crate::design::launch`) the same
/// way as one of the user's own apps.
pub fn open_launched(
    app: &AppHandle,
    id: &str,
    hwnd: isize,
    rect: DockRect,
) -> Result<PanelState, String> {
    if !window_exists(hwnd) {
        return Err("The program the agent started has closed its window".to_owned());
    }
    let mode = app_panel_apps::WindowMode::default();
    open_with(app, id, true, mode, rect, || Ok(hwnd))
}
