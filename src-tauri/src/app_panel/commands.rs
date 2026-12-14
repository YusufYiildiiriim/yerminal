use super::*;

#[tauri::command(async)]
pub fn app_panel_open(
    app: tauri::AppHandle,
    id: String,
    rect: DockRect,
) -> Result<PanelState, String> {
    // A program the design area started (by the agent's request) is hosted by its window; the
    // page cannot name a program to start here.
    if let Some(hwnd) = crate::design::launch::hwnd_of(&id) {
        return imp::open_launched(&app, &id, hwnd, rect);
    }
    // Registered ids only: the registry decides what is launched, never the page.
    let launch = app_panel_apps::resolve(&id, &app_panel_apps::load_for(&app)?)?;
    imp::open(&app, &id, launch, rect)
}

#[tauri::command(async)]
pub fn app_panel_activate(
    app: tauri::AppHandle,
    id: String,
    rect: DockRect,
) -> Result<PanelState, String> {
    imp::activate(&app, &id, rect)
}

#[tauri::command(async)]
pub fn app_panel_place(app: tauri::AppHandle, rect: DockRect, seq: u64) -> Result<(), String> {
    imp::place(&app, rect, seq)
}

#[tauri::command(async)]
pub fn app_panel_close(
    app: tauri::AppHandle,
    id: String,
    rect: DockRect,
) -> Result<PanelState, String> {
    imp::close(&app, &id, rect)
}

/// "Close apps" choice when yerminal is closed: closes every hosted window (the browsers stay open).
#[tauri::command(async)]
pub fn app_panel_close_all() -> Result<PanelState, String> {
    Ok(imp::close_all())
}

/// Switches a tab between locked (fills the dock box) and free (moved and resized by the user,
/// kept inside the dock box). The choice is remembered for the app.
#[tauri::command(async)]
pub fn app_panel_set_mode(
    app: tauri::AppHandle,
    id: String,
    free: bool,
    rect: DockRect,
) -> Result<PanelState, String> {
    imp::set_mode(&app, &id, free, rect)
}

/// Hides or shows the hosted window (an HTML dialog or menu must not end up under it). `seq`
/// numbers the requests upward so an older one that arrives late is dropped (see `accept_visible`).
#[tauri::command(async)]
pub fn app_panel_set_visible(visible: bool, seq: u64) -> Result<(), String> {
    imp::set_visible(visible, seq)
}

/// One still frame of the active hosted window (the visible part only), taken just before the
/// window is hidden for a dialog. Raw bytes (see `snapshot_bytes`); an error means "no image".
#[tauri::command(async)]
pub fn app_panel_snapshot() -> Result<tauri::ipc::Response, String> {
    imp::snapshot().map(tauri::ipc::Response::new)
}

/// Starts a program for the design area and waits for its window (see `crate::design::launch`).
pub fn launch_for_design(
    spec: &crate::design::launch::LaunchSpec,
) -> Result<crate::design::launch::Started, crate::design::launch::LaunchError> {
    imp::start_for_design(spec)
}

/// Live hosted apps and the active one; entries whose window vanished are dropped.
#[tauri::command(async)]
pub fn app_panel_state() -> Result<PanelState, String> {
    Ok(imp::state())
}

/// Start-up fallback for windows a dead yerminal left behind (see `app_panel_rescue`).
pub fn rescue_orphans(app: &tauri::AppHandle) {
    imp::rescue_orphans(app);
}

/// Gives every hosted window back to the desktop (called on exit and from the panic hook).
pub fn release_all() {
    imp::release_all(false);
}

/// Panic hook: must never block, so the lock is only tried.
pub fn install_panic_release() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        imp::release_all(true);
        previous(info);
    }));
}

/// Debug builds only (experiment): opens `YERMINAL_APP_PANEL_DEBUG_OPEN=<url>` in the dock a few
/// seconds after start, on a fixed dock box, so the lifecycle can be measured without clicking.
#[cfg(debug_assertions)]
pub fn debug_autoopen(app: tauri::AppHandle) {
    let Ok(url) = std::env::var("YERMINAL_APP_PANEL_DEBUG_OPEN") else {
        return;
    };
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5));
        let rect = DockRect {
            x: 500.0,
            y: 150.0,
            width: 640.0,
            height: 420.0,
        };
        let result = imp::open_url(
            &app,
            "debug",
            &url,
            "Example Domain",
            app_panel_apps::WindowMode::default(),
            rect,
        );
        eprintln!("[app-panel debug] open -> {:?}", result.map(|s| s.apps));
        // Capture measurement: three frames (cold, then warm) and the last one dumped as a raw file.
        if let Ok(dump) = std::env::var("YERMINAL_APP_PANEL_SNAPSHOT_DUMP") {
            std::thread::sleep(std::time::Duration::from_secs(4));
            for round in 0..3 {
                let started = std::time::Instant::now();
                let frame = imp::snapshot();
                eprintln!(
                    "[app-panel debug] snapshot {round}: {:?} in {:?}",
                    frame.as_ref().map(|b| b.len()),
                    started.elapsed()
                );
                if let (Ok(bytes), 2) = (frame, round) {
                    let _ = std::fs::write(&dump, bytes);
                }
            }
        }
    });
}

/// The hosted app's own icon as a PNG data URL (see `icon` for where it is read from); None when
/// the app is not hosted or no icon could be read. The page falls back to its own mark then.
#[tauri::command(async)]
pub fn app_panel_app_icon(id: String) -> Result<Option<String>, String> {
    Ok(imp::app_icon(&id))
}
