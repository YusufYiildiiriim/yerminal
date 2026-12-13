use super::*;

/// Held for the whole of an open (launch and wait for the window).
pub(crate) static OPEN_LOCK: Mutex<()> = Mutex::new(());

pub fn open(
    app: &AppHandle,
    id: &str,
    launch: Launch,
    rect: DockRect,
) -> Result<PanelState, String> {
    match launch {
        Launch::Browser(ready) => open_url(app, id, ready.url, ready.title_hint, ready.mode, rect),
        Launch::Custom(own) => {
            // The stored path is checked again: the file may have gone or been replaced since it was saved.
            let exe = app_panel_apps::revalidate(&own.exe_path)?;
            let args = app_panel_apps::split_args(&own.args);
            open_with(
                app,
                id,
                true,
                app_panel_apps::WindowMode::default(),
                rect,
                || obtain_own_window(&exe, &args),
            )
        }
    }
}

/// Opens a site as a browser `--app` window (the url comes from the catalog; debug builds use it directly).
pub fn open_url(
    app: &AppHandle,
    id: &str,
    url: &str,
    hint: &str,
    mode: app_panel_apps::WindowMode,
    rect: DockRect,
) -> Result<PanelState, String> {
    open_with(app, id, false, mode, rect, || obtain_window(url, hint))
}

pub(crate) fn open_with(
    app: &AppHandle,
    id: &str,
    custom: bool,
    mode: app_panel_apps::WindowMode,
    rect: DockRect,
    obtain: impl FnOnce() -> Result<isize, String>,
) -> Result<PanelState, String> {
    let (main, scale) = main_window(app)?;
    // Opens run one at a time: two launches at once would see each other's new window.
    let _one_at_a_time = OPEN_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let known = {
        let mut panel = lock_panel();
        remember_rescue_dir(&mut panel, app);
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(round_rect(rect)));
        panel.registry.activate(id)
    };
    if known {
        apply_now();
        return Ok(lock_panel().registry.state());
    }
    // A newly opened app starts locked unless its stored preference says free.
    let free = app_panel_apps::stored_free_rect(app, id).map(PhysicalRect::from);
    let hwnd = obtain()?;
    let saved = capture(hwnd);
    {
        let mut panel = lock_panel();
        panel.shown = true;
        remember_rescue_dir(&mut panel, app);
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(round_rect(rect)));
        if !panel.registry.add(Entry {
            id: id.to_owned(),
            hwnd,
            saved,
            custom,
            mode,
            free,
        }) {
            return Err("This app is already open".to_owned());
        }
        ensure_follower(&mut panel, app);
    }
    apply_now();
    Ok(lock_panel().registry.state())
}

pub fn activate(app: &AppHandle, id: &str, rect: DockRect) -> Result<PanelState, String> {
    let (main, scale) = main_window(app)?;
    {
        let mut panel = lock_panel();
        panel.registry.prune(window_exists);
        panel.registry.activate(id);
        panel.restore = true;
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(round_rect(rect)));
    }
    apply_now();
    Ok(lock_panel().registry.state())
}

pub fn set_mode(
    app: &AppHandle,
    id: &str,
    free: bool,
    rect: DockRect,
) -> Result<PanelState, String> {
    let (main, scale) = main_window(app)?;
    let dock = round_rect(rect);
    let origin = client_origin(main).unwrap_or((0, 0));
    {
        let mut panel = lock_panel();
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(dock));
        let entry = panel
            .registry
            .entries()
            .iter()
            .find(|e| e.id == id)
            .cloned()
            .ok_or("This app is not open")?;
        let next = match (free, entry.free) {
            (false, _) => None,
            (true, Some(kept)) => Some(kept),
            // Locked -> free: the window keeps the rectangle it has now (clamped into the dock).
            (true, None) => {
                let applied = panel.applied;
                let shown = applied.visible && applied.hwnd == Some(entry.hwnd);
                let outer = applied.placed.filter(|_| shown).map(|p| p.outer);
                Some(start_free_rect(outer, to_screen(dock, origin)))
            }
        };
        panel.registry.set_free(id, next);
        panel.free_dirty.retain(|d| d != id);
        panel.replace = true;
    }
    apply_now();
    // A preference only: the mode is applied even when it cannot be stored.
    let _ = app_panel_apps::store_window_modes(app, &[id.to_owned()], current_mode);
    Ok(lock_panel().registry.state())
}

pub fn place(app: &AppHandle, rect: DockRect, seq: u64) -> Result<(), String> {
    let (main, scale) = main_window(app)?;
    {
        let mut panel = lock_panel();
        if !accept_place_seq(&mut panel.place_seq, seq) {
            return Ok(());
        }
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(round_rect(rect)));
    }
    apply_now();
    Ok(())
}

/// Closes one hosted window with WM_CLOSE. The browser process is not touched.
pub fn close(app: &AppHandle, id: &str, rect: DockRect) -> Result<PanelState, String> {
    let (main, scale) = main_window(app)?;
    let removed = lock_panel().registry.remove(id);
    if let Some(entry) = removed {
        close_entries(std::slice::from_ref(&entry));
    }
    {
        let mut panel = lock_panel();
        (panel.main, panel.scale, panel.dock) = (main, scale, Some(round_rect(rect)));
    }
    apply_now();
    Ok(lock_panel().registry.state())
}

/// "Close apps" on exit: every hosted window gets WM_CLOSE; the ones that stay open are given back.
pub fn close_all() -> PanelState {
    let entries = lock_panel().registry.drain();
    close_entries(&entries);
    apply_now();
    lock_panel().registry.state()
}

/// Posts WM_CLOSE to each window, waits once (shared limit) and hands back the ones still open
/// (the page vetoed the close, e.g. an unload prompt). Nothing is killed.
pub(crate) fn close_entries(entries: &[Entry]) {
    for entry in entries {
        unsafe {
            PostMessageW(hwnd_of(entry.hwnd), WM_CLOSE, 0, 0);
        }
    }
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline && entries.iter().any(|e| window_exists(e.hwnd)) {
        std::thread::sleep(Duration::from_millis(50));
    }
    // `release` does nothing for a window that is already gone.
    for entry in entries {
        release(entry);
    }
}

#[link(name = "user32")]
extern "system" {
    fn PrintWindow(hwnd: HWND, hdc: isize, flags: u32) -> i32;
}

/// PW_RENDERFULLCONTENT: asks DirectComposition/GPU based windows (Chromium) to render too.
pub(crate) const PW_RENDERFULLCONTENT: u32 = 2;

/// Renders the whole window into a top-down BGRA buffer (alpha forced opaque).
pub(crate) fn print_window(hwnd: isize, width: i32, height: i32) -> Option<Vec<u8>> {
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
        ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    if width <= 0 || height <= 0 {
        return None;
    }
    let h = hwnd_of(hwnd);
    unsafe {
        let screen = GetDC(std::ptr::null_mut());
        if screen.is_null() {
            return None;
        }
        let dc = CreateCompatibleDC(screen);
        let bitmap = CreateCompatibleBitmap(screen, width, height);
        let mut result = None;
        if !dc.is_null() && !bitmap.is_null() {
            let old = SelectObject(dc, bitmap as _);
            if PrintWindow(h, dc as isize, PW_RENDERFULLCONTENT) != 0 {
                let mut info: BITMAPINFO = std::mem::zeroed();
                info.bmiHeader = BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // negative: top-down rows
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    biSizeImage: 0,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                };
                let mut buf = vec![0u8; (width as usize) * (height as usize) * 4];
                // The bitmap must not be selected into a DC while GetDIBits reads it.
                SelectObject(dc, old);
                let rows = GetDIBits(
                    dc,
                    bitmap,
                    0,
                    height as u32,
                    buf.as_mut_ptr() as *mut _,
                    &mut info,
                    DIB_RGB_COLORS,
                );
                if rows == height {
                    for px in buf.chunks_exact_mut(4) {
                        px[3] = 255;
                    }
                    result = Some(buf);
                }
            }
        }
        if !bitmap.is_null() {
            DeleteObject(bitmap as _);
        }
        if !dc.is_null() {
            DeleteDC(dc);
        }
        ReleaseDC(std::ptr::null_mut(), screen);
        result
    }
}

/// The visible part (clip box) of the active hosted window as a raw frame. Taken while the
/// window is still shown; the panel lock is not held during the capture.
pub fn snapshot() -> Result<Vec<u8>, String> {
    #[cfg(debug_assertions)]
    let started = Instant::now();
    let (hwnd, clip, dock, main) = {
        let panel = lock_panel();
        let active = panel
            .registry
            .active_id()
            .and_then(|id| panel.registry.entries().iter().find(|e| e.id == id))
            .map(|e| e.hwnd);
        match (
            active,
            panel.applied.visible,
            panel.applied.placed,
            panel.applied.suspended,
            panel.dock,
        ) {
            (Some(hwnd), true, Some(placed), false, Some(dock)) => {
                (hwnd, placed.clip, dock, panel.main)
            }
            _ => return Err("No visible hosted window to capture".to_owned()),
        }
    };
    let live = live_state(hwnd).ok_or("Hosted window is gone")?;
    let origin = client_origin(main).ok_or("Main window is gone")?;
    let full = print_window(hwnd, live.outer.width, live.outer.height).ok_or("Capture failed")?;
    let (w, h, pixels) =
        crop_bgra(&full, live.outer.width, live.outer.height, clip).ok_or("Nothing to capture")?;
    if looks_blank(&pixels) {
        return Err("Capture was blank".to_owned());
    }
    #[cfg(debug_assertions)]
    if std::env::var_os("YERMINAL_APP_PANEL_SNAPSHOT_LOG").is_some() {
        eprintln!(
            "[app-panel snapshot] {w}x{h} {} bytes in {:?}",
            pixels.len(),
            started.elapsed()
        );
    }
    let offset = snapshot_offset(live.outer, clip, to_screen(dock, origin));
    Ok(snapshot_bytes(w as u32, h as u32, offset, &pixels))
}

pub fn set_visible(visible: bool, seq: u64) -> Result<(), String> {
    {
        let mut panel = lock_panel();
        let panel = &mut *panel;
        if !accept_visible(&mut panel.shown, &mut panel.visible_seq, visible, seq) {
            return Ok(());
        }
    }
    apply_now();
    Ok(())
}

pub fn state() -> PanelState {
    let mut panel = lock_panel();
    panel.registry.prune(window_exists);
    panel.registry.state()
}

/// How long the exit path waits for a lock or for the windows to answer. Longer than that and
/// yerminal exits anyway; the watchdog (rescue file left in place) finishes the job.
pub(crate) const EXIT_WAIT: Duration = Duration::from_millis(2000);

/// A release gave up waiting for a hung window: the rescue file must stay for the watchdog.
pub(crate) static RELEASE_ABANDONED: AtomicBool = AtomicBool::new(false);

pub fn release_all(non_blocking: bool) {
    let limit = if non_blocking {
        Duration::ZERO
    } else {
        EXIT_WAIT
    };
    // The driver lock keeps a pass from placing a window again while it is given back; a pass
    // stuck on a hung window must not hold the exit, so the wait is bounded.
    let mut driver = try_lock_for(&DRIVER, limit);
    let Some(mut panel) = try_lock_for(&PANEL, limit) else {
        return;
    };
    panel.applied = Applied::default();
    let rescue_path = panel
        .rescue_dir
        .clone()
        .map(|d| d.join(app_panel_rescue::rescue_file_name(std::process::id())));
    let drained = panel.registry.drain();
    drop(panel);
    if let Some(d) = driver.as_mut() {
        d.applied = Applied::default();
        d.rescue_last = None;
    }
    let finished = if non_blocking {
        drained.iter().for_each(release);
        true
    } else {
        // Window calls can block on a hung browser: bounded, never an endless exit.
        run_bounded(limit, move || drained.iter().for_each(release)).is_some()
    };
    let abandoned_before = if finished {
        RELEASE_ABANDONED.load(Ordering::SeqCst)
    } else {
        RELEASE_ABANDONED.swap(true, Ordering::SeqCst)
    };
    if rescue_file_may_go(finished, abandoned_before) {
        if let Some(path) = rescue_path {
            let _ = std::fs::remove_file(path);
        }
    }
}
