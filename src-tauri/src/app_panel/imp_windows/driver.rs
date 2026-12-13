use super::*;

/// Brings the screen in line with the panel state (see `run_pass`; runs under the driver lock
/// only, never under the panel lock). The hosted window stays a top-level window with no owner
/// or parent; it is moved onto the dock box in screen pixels and the main window is kept
/// directly below it.
pub(crate) fn execute(i: &Inputs, d: &mut Driver) {
    if !window_exists(i.main) {
        return;
    }
    let Some(origin) = client_origin(i.main) else {
        return;
    };
    let active = i.active;
    // A hosted window that does not answer is left alone this pass (a call into it would block).
    if i.entries.iter().any(|e| is_hung(e.hwnd)) {
        let mut panel = lock_panel();
        requeue_restore(&mut panel.restore, i.restore);
        requeue_restore(&mut panel.replace, i.replace);
        return;
    }
    let screen = i.dock.map(|d| to_screen(d, origin));
    let live = active.and_then(live_state);
    let free = active
        .and_then(|hwnd| i.entries.iter().find(|e| e.hwnd == hwnd))
        .and_then(|e| e.free);
    // A move or resize by the user is seen as the window's move/size loop; it ended when the
    // loop that ran on the last pass (same window) is gone.
    let moving = free.is_some() && active.is_some_and(in_move_size);
    let moving_before = d.dragging.is_some() && d.dragging == active;
    d.dragging = if moving { active } else { None };
    let wanted = Wanted {
        hwnd: active,
        shown: i.shown,
        main_minimized: unsafe { IsIconic(hwnd_of(i.main)) } != 0,
        screen,
        app_minimized: active.is_some_and(|hwnd| unsafe { IsIconic(hwnd_of(hwnd)) } != 0),
        fullscreen: active
            .is_some_and(|hwnd| window_is_fullscreen(hwnd, screen, live.is_some_and(|l| l.zoomed))),
        live,
        fitted: active.is_some_and(|hwnd| d.fitted.contains(&hwnd)),
        restore: i.restore,
        free,
        moving,
        drag_ended: moving_before && !moving,
        settling: d.applied.hwnd == active
            && d.reshown_at
                .is_some_and(|at| at.elapsed() < Duration::from_millis(SHOW_SETTLE_MS)),
    };
    let mut plan = plan_follow(&forget_for_replace(d.applied, i.replace), &wanted);
    // A repair that only came from drift is rate limited: a window that keeps changing itself
    // right after each placement must not be moved every tick. A free window is never fought
    // (it is only re-clipped or kept inside the dock), so its clip follows a drag at once.
    let repair_only = plan.place.is_some()
        && plan.free.is_none()
        && d.applied.hwnd == active
        && d.applied.rect == screen;
    if repair_only
        && d.placed_at
            .is_some_and(|at| at.elapsed() < Duration::from_millis(DRIFT_REPAIR_MIN_MS))
    {
        plan.place = None;
    }
    // Page content can move inside the window after it was placed (the first draw, an infobar
    // appearing or going away): re-place at the same box when the measured band changed.
    if let (Some(hwnd), None, false, true, false, None) = (
        active,
        plan.place,
        plan.hide,
        d.applied.visible,
        wanted.fullscreen,
        free,
    ) {
        if d.applied.hwnd == active && d.applied.rect.is_some() && !wanted.app_minimized {
            flatten(hwnd);
            let hosting = i
                .entries
                .iter()
                .find(|e| e.hwnd == hwnd)
                .map_or(Hosting::Crop, Entry::hosting);
            if measure_frame(hwnd, i.scale, hosting).1 != d.band {
                plan.place = d.applied.rect;
                plan.fit = d.applied.fit;
            }
        }
    }
    let scale = i.scale;
    let hosting = i
        .entries
        .iter()
        .find(|e| Some(e.hwnd) == active)
        .map_or(Hosting::Crop, Entry::hosting);
    // Fit mode belongs to one window and survives hiding and full screen.
    let kept_fit = d.applied.fit && d.applied.hwnd == active;
    if plan.hide {
        for entry in &i.entries {
            unsafe { ShowWindow(hwnd_of(entry.hwnd), SW_HIDE) };
        }
    } else if plan.hide_others {
        for entry in i.entries.iter().filter(|e| Some(e.hwnd) != active) {
            unsafe { ShowWindow(hwnd_of(entry.hwnd), SW_HIDE) };
        }
    }
    if let (Some(hwnd), true) = (active, plan.suspend) {
        unsafe { SetWindowRgn(hwnd_of(hwnd), std::ptr::null_mut(), TRUE) };
    }
    if let (Some(hwnd), true, Some(rect)) = (active, plan.restore, plan.place) {
        restore_without_focus(hwnd, plan.free.unwrap_or(rect));
    }
    // The same window coming back after yerminal hid it (an HTML dialog or menu needed the area)
    // is shown before it is placed: a hidden Chromium window answers a move/size late, so a
    // size read back from it is not the size it ends up with.
    let shown_first = plan.show
        && !plan.restore
        && !wanted.fullscreen
        && !wanted.app_minimized
        && d.applied.hwnd == active
        && !d.applied.visible;
    if let (Some(hwnd), true) = (active, shown_first) {
        unsafe { ShowWindow(hwnd_of(hwnd), SW_SHOWNOACTIVATE) };
        d.reshown_at = Some(Instant::now());
    }
    let mut placed = d.applied.placed;
    if let (Some(hwnd), Some(rect)) = (active, plan.place) {
        match plan.free {
            Some(outer) => placed = place_free(hwnd, outer, rect, plan.clip_only),
            None => {
                let (band, after) = place_window(hwnd, rect, scale, hosting, plan.fit);
                d.band = band;
                placed = after;
            }
        }
        d.placed_at = Some(Instant::now());
    }
    if let (Some(hwnd), Some(rel)) = (active, plan.remember) {
        d.remembered.push((hwnd, rel));
    }
    if let (Some(hwnd), true, false) = (active, plan.show, shown_first) {
        unsafe { ShowWindow(hwnd_of(hwnd), SW_SHOWNOACTIVATE) };
    }
    let visible = !plan.hide && (plan.show || d.applied.visible && wanted.hwnd == d.applied.hwnd);
    if let (Some(hwnd), true, false) = (active, visible, wanted.fullscreen) {
        // Only reorder while yerminal or the app window is the one in use, and only when the
        // main window is not already directly below the app window.
        // Asynchronous: the app window belongs to another process, and a call that waits for
        // it would hang with it.
        const FLAGS: u32 = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS;
        unsafe {
            let (m, h) = (hwnd_of(i.main), hwnd_of(hwnd));
            let above = GetWindow(m, GW_HWNDPREV);
            let main_prev = (!above.is_null()).then_some(above as isize);
            match z_action(GetForegroundWindow() as isize, i.main, hwnd, main_prev) {
                ZAction::Keep => {}
                ZAction::MainBelowApp => {
                    SetWindowPos(m, h, 0, 0, 0, 0, FLAGS);
                }
                ZAction::AppAboveMain { after } => {
                    SetWindowPos(
                        h,
                        after.map_or(std::ptr::null_mut(), hwnd_of),
                        0,
                        0,
                        0,
                        0,
                        FLAGS,
                    );
                }
            }
        }
    }
    d.applied = if plan.forget_placement {
        Applied {
            rect: None,
            placed: None,
            ..d.applied
        }
    } else if plan.hide {
        Applied {
            hwnd: active,
            visible: false,
            rect: None,
            suspended: false,
            placed: None,
            fit: kept_fit,
        }
    } else if wanted.fullscreen && visible {
        // The next placement happens when the window is back to normal size.
        Applied {
            hwnd: active,
            visible,
            rect: None,
            suspended: true,
            placed: None,
            fit: kept_fit,
        }
    } else {
        Applied {
            hwnd: active,
            visible,
            rect: if plan.place.is_some() {
                plan.place
            } else {
                d.applied.rect
            },
            suspended: false,
            placed,
            fit: if plan.place.is_some() {
                plan.fit
            } else {
                kept_fit
            },
        }
    };
    d.fitted.retain(|h| i.entries.iter().any(|e| e.hwnd == *h));
    if let (true, Some(hwnd)) = (d.applied.fit, d.applied.hwnd) {
        if !d.fitted.contains(&hwnd) {
            d.fitted.push(hwnd);
        }
    }
    let owners: Vec<isize> = i
        .entries
        .iter()
        .filter(|e| e.custom)
        .map(|e| e.hwnd)
        .collect();
    if !owners.is_empty() {
        d.ticks = d.ticks.wrapping_add(1);
        hide_side_tools(
            &owners,
            plan.place.is_some() || plan.show || d.ticks % TOOL_LOOK_EVERY == 0,
        );
    }
    sync_rescue(i, d);
}

/// Side toolbars are looked for at every placement and about once a second (25 passes of 40 ms):
/// a program can create its toolbar after its main window.
pub(crate) const TOOL_LOOK_EVERY: u32 = 25;

/// Side toolbars hidden while their owner is hosted: (owner, toolbar, outer rectangle when hidden).
pub(crate) static TOOLS: Mutex<Vec<(isize, isize, PhysicalRect)>> = Mutex::new(Vec::new());

unsafe extern "system" fn collect_owned(hwnd: HWND, lparam: LPARAM) -> i32 {
    let found = &mut *(lparam as *mut Vec<OwnedWindow>);
    found.push(OwnedWindow {
        hwnd: hwnd as isize,
        owner: GetWindow(hwnd, GW_OWNER) as isize,
        visible: IsWindowVisible(hwnd) != 0,
        ex_style: GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32,
    });
    TRUE
}

pub(crate) fn owned_windows() -> Vec<OwnedWindow> {
    let mut found: Vec<OwnedWindow> = Vec::new();
    unsafe {
        EnumWindows(
            Some(collect_owned),
            &mut found as *mut Vec<OwnedWindow> as LPARAM,
        )
    };
    found
}

/// Hides the side toolbars of hosted own apps (see `side_tools`): new ones are looked for when
/// `discover` is set, known ones are hidden again whenever their program shows them.
pub(crate) fn hide_side_tools(owners: &[isize], discover: bool) {
    let all = if discover {
        owned_windows()
    } else {
        Vec::new()
    };
    let mut tools = TOOLS.lock().unwrap_or_else(|p| p.into_inner());
    tools.retain(|t| window_exists(t.1));
    if discover {
        for &owner in owners {
            let mut known: Vec<isize> =
                tools.iter().filter(|t| t.0 == owner).map(|t| t.1).collect();
            let before = known.len();
            remember_tools(&mut known, &side_tools(owner, &all));
            for &tool in &known[before..] {
                if let Some(live) = live_state(tool) {
                    tools.push((owner, tool, live.outer));
                }
            }
        }
    }
    let hide: Vec<isize> = tools
        .iter()
        .filter(|t| owners.contains(&t.0))
        .map(|t| t.1)
        .collect();
    drop(tools);
    for tool in hide {
        if unsafe { IsWindowVisible(hwnd_of(tool)) } != 0 {
            unsafe { ShowWindow(hwnd_of(tool), SW_HIDE) };
        }
    }
}

/// Shows the side toolbars of `owner` again (its program docks them back to its window). The
/// wait for the list is bounded: this also runs from the panic hook.
pub(crate) fn restore_side_tools(owner: isize) {
    let Some(mut tools) = try_lock_for(&TOOLS, Duration::from_millis(200)) else {
        return;
    };
    let mine: Vec<isize> = tools.iter().filter(|t| t.0 == owner).map(|t| t.1).collect();
    tools.retain(|t| t.0 != owner);
    drop(tools);
    for tool in mine.into_iter().filter(|t| window_exists(*t)) {
        unsafe { ShowWindow(hwnd_of(tool), SW_SHOWNOACTIVATE) };
    }
}

/// True when the window's owner does not process messages: a call into it would block.
pub(crate) fn is_hung(raw: isize) -> bool {
    unsafe { IsHungAppWindow(hwnd_of(raw)) != 0 }
}

/// One pass over the screen, for the commands and the follow loop.
pub(crate) fn apply_now() {
    run_pass(execute);
}

/// Writes the rescue file when what it must contain changed, and starts the watchdog the
/// first time. Cheap when nothing changed (in-memory comparison only).
pub(crate) fn sync_rescue(i: &Inputs, d: &mut Driver) {
    let Some(dir) = i.rescue_dir.clone() else {
        return;
    };
    let path = dir.join(app_panel_rescue::rescue_file_name(std::process::id()));
    if i.entries.is_empty() {
        if d.rescue_last.take().is_some() {
            let _ = std::fs::remove_file(&path);
        }
        return;
    }
    let backdrops = BACKDROPS.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let tools = TOOLS.lock().unwrap_or_else(|p| p.into_inner()).clone();
    let mut windows: Vec<RescueWindow> = i
        .entries
        .iter()
        .map(|e| {
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(hwnd_of(e.hwnd), &mut pid) };
            RescueWindow {
                hwnd: e.hwnd,
                pid,
                class: class_name(hwnd_of(e.hwnd)),
                x: e.saved.x,
                y: e.saved.y,
                width: e.saved.width,
                height: e.saved.height,
                backdrop: backdrops
                    .iter()
                    .find(|(w, _)| *w == e.hwnd)
                    .map(|(_, v)| *v),
                hidden: !(d.applied.visible && d.applied.hwnd == Some(e.hwnd)),
            }
        })
        .collect();
    // Hidden side toolbars come after their owners, so a rescue shows them once the owner is back.
    windows.extend(
        tools
            .iter()
            .filter(|t| i.entries.iter().any(|e| e.hwnd == t.0))
            .map(|&(_, tool, r)| {
                let mut pid = 0u32;
                unsafe { GetWindowThreadProcessId(hwnd_of(tool), &mut pid) };
                RescueWindow {
                    hwnd: tool,
                    pid,
                    class: class_name(hwnd_of(tool)),
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    backdrop: None,
                    hidden: true,
                }
            }),
    );
    let file = RescueFile {
        owner_pid: std::process::id(),
        owner_started: app_panel_rescue::own_start_time(),
        windows,
    };
    if d.rescue_last.as_ref() == Some(&file) {
        return;
    }
    if app_panel_rescue::write_atomic(&path, &file).is_ok() {
        d.rescue_last = Some(file);
        if !d.watchdog {
            d.watchdog = spawn_watchdog(&path);
        }
    }
}
