use super::*;

/// Leaves the maximised state without activating the window (`SW_RESTORE` would take the
/// focus away from whatever the user is typing into). The restored size is set at the same time.
pub(crate) fn restore_without_focus(hwnd: isize, bounds: PhysicalRect) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowPlacement, SetWindowPlacement, WINDOWPLACEMENT,
    };
    let h = hwnd_of(hwnd);
    unsafe {
        let mut wp: WINDOWPLACEMENT = std::mem::zeroed();
        wp.length = std::mem::size_of::<WINDOWPLACEMENT>() as u32;
        if GetWindowPlacement(h, &mut wp) == 0 {
            ShowWindow(h, SW_RESTORE);
            return;
        }
        wp.rcNormalPosition = RECT {
            left: bounds.x,
            top: bounds.y,
            right: bounds.x + bounds.width,
            bottom: bounds.y + bounds.height,
        };
        wp.showCmd = SW_SHOWNOACTIVATE as u32;
        SetWindowPlacement(h, &wp);
    }
}

/// Places the hosted window so that what it shows (page, or caption and page) covers `dock` exactly. The insets and the
/// band above the page are read from the live window; if resizing changed them (an infobar
/// can wrap at another width), the window is placed once more. Returns the band used.
pub(crate) fn place_window(
    hwnd: isize,
    dock: PhysicalRect,
    scale: f64,
    hosting: Hosting,
    fit: bool,
) -> (i32, Option<Placed>) {
    let h = hwnd_of(hwnd);
    flatten(hwnd);
    // A maximised window ignores MoveWindow (it snaps back to the monitor): leave that state first.
    if unsafe { IsZoomed(h) } != 0 {
        restore_without_focus(hwnd, dock);
    }
    let mut frame = measure_frame(hwnd, scale, hosting);
    // Fit mode: the ratio is the live one of the visible area, read once before the window is
    // moved (the window itself decides it; nothing is remembered per model).
    let aspect = if fit {
        client_size(hwnd).and_then(|(w, h)| aspect_of(w, h - frame.1))
    } else {
        None
    };
    let target = aspect.map_or(dock, |a| fit_within(dock, a));
    let mut placed = hosted_frame(target, frame.0, frame.1);
    unsafe {
        MoveWindow(
            h,
            placed.0.x,
            placed.0.y,
            placed.0.width,
            placed.0.height,
            TRUE,
        )
    };
    let after = measure_frame(hwnd, scale, hosting);
    if after != frame {
        frame = after;
        placed = hosted_frame(target, frame.0, frame.1);
        unsafe {
            MoveWindow(
                h,
                placed.0.x,
                placed.0.y,
                placed.0.width,
                placed.0.height,
                TRUE,
            )
        };
    }
    let v = placed.1;
    unsafe {
        let region = CreateRectRgn(v.x, v.y, v.x + v.width, v.y + v.height);
        SetWindowRgn(h, region, TRUE);
    }
    // Read back what the window really looks like (Chromium may clamp the size), so a later
    // difference means somebody changed it and not that we asked for something unreachable.
    let placed = live_state(hwnd).map(|live| Placed {
        outer: live.outer,
        clip: live.clip.unwrap_or(v),
    });
    (frame.1, placed)
}

/// Free mode: puts the window's outer rectangle at `outer` (screen pixels) unless it is already
/// there, and clips it to the part that lies over the dock box. Its frame and caption stay
/// inside the region, so the user can move and resize it. Returns what was read back.
pub(crate) fn place_free(
    hwnd: isize,
    outer: PhysicalRect,
    dock: PhysicalRect,
    clip_only: bool,
) -> Option<Placed> {
    let h = hwnd_of(hwnd);
    flatten(hwnd);
    // During a drag the window belongs to the mouse: no restore, no move, only the clip.
    if !clip_only && unsafe { IsZoomed(h) } != 0 {
        restore_without_focus(hwnd, outer);
    }
    if let Some(to) = free_move(clip_only, live_state(hwnd).map(|live| live.outer), outer) {
        unsafe { MoveWindow(h, to.x, to.y, to.width, to.height, TRUE) };
    }
    // The window may have refused the size (a minimum size): clip what it really is.
    let now = live_state(hwnd).map_or(outer, |live| live.outer);
    let v = free_clip(now, dock);
    unsafe {
        let region = CreateRectRgn(v.x, v.y, v.x + v.width, v.y + v.height);
        SetWindowRgn(h, region, TRUE);
    }
    live_state(hwnd).map(|live| Placed {
        outer: live.outer,
        clip: live.clip.unwrap_or(v),
    })
}

/// True while the window's thread runs a move or size loop (the user drags its caption or an edge).
pub(crate) fn in_move_size(hwnd: isize) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetGUIThreadInfo, GUITHREADINFO, GUI_INMOVESIZE,
    };
    unsafe {
        let thread = GetWindowThreadProcessId(hwnd_of(hwnd), std::ptr::null_mut());
        if thread == 0 {
            return false;
        }
        let mut info: GUITHREADINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        GetGUIThreadInfo(thread, &mut info) != 0 && info.flags & GUI_INMOVESIZE != 0
    }
}

pub(crate) fn main_window(app: &AppHandle) -> Result<(isize, f64), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window is missing".to_owned())?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    Ok((hwnd, scale))
}

pub(crate) fn client_origin(main: isize) -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    let mut origin = POINT { x: 0, y: 0 };
    (unsafe { ClientToScreen(hwnd_of(main), &mut origin) } != 0).then_some((origin.x, origin.y))
}
