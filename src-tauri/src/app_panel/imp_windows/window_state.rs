use super::*;

/// Remembers where the window was. Follow mode never reparents or restyles it.
pub(crate) fn capture(hwnd: isize) -> Saved {
    let mut r = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe { GetWindowRect(hwnd_of(hwnd), &mut r) };
    Saved {
        x: r.left,
        y: r.top,
        width: r.right - r.left,
        height: r.bottom - r.top,
    }
}

/// Gives the window back to the desktop: no clip region, original geometry, visible.
/// Does nothing when the window is already gone.
pub(crate) fn release(entry: &Entry) {
    if !window_exists(entry.hwnd) {
        return;
    }
    let h = hwnd_of(entry.hwnd);
    let g = restore_geometry(&entry.saved);
    unsafe {
        SetWindowRgn(h, std::ptr::null_mut(), TRUE);
        restore_backdrop(entry.hwnd);
        let border = app_panel_rescue::BORDER_DEFAULT as i32;
        DwmSetWindowAttribute(h, DWMWA_BORDER_COLOR, &border, 4);
        MoveWindow(h, g.x, g.y, g.width, g.height, TRUE);
        ShowWindow(h, SW_SHOWNOACTIVATE);
    }
    restore_side_tools(entry.hwnd);
}

/// Outer rectangle, clip box and maximised state of the window right now.
pub(crate) fn live_state(hwnd: isize) -> Option<Live> {
    let h = hwnd_of(hwnd);
    unsafe {
        let mut w = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(h, &mut w) == 0 {
            return None;
        }
        let mut c = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        // 0 = error (no region), 1 = empty region, 2 and 3 = a region with a box.
        let clip = (GetWindowRgnBox(h, &mut c) > 0).then_some(PhysicalRect {
            x: c.left,
            y: c.top,
            width: c.right - c.left,
            height: c.bottom - c.top,
        });
        Some(Live {
            outer: PhysicalRect {
                x: w.left,
                y: w.top,
                width: w.right - w.left,
                height: w.bottom - w.top,
            },
            clip,
            zoomed: IsZoomed(h) != 0,
        })
    }
}

/// True while the hosted window covers its monitor (the page went full screen).
pub(crate) fn window_is_fullscreen(
    hwnd: isize,
    target: Option<PhysicalRect>,
    zoomed: bool,
) -> bool {
    let h = hwnd_of(hwnd);
    unsafe {
        let mut w = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        if GetWindowRect(h, &mut w) == 0 {
            return false;
        }
        let monitor = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(monitor, &mut info) == 0 {
            return false;
        }
        let m = info.rcMonitor;
        let window = PhysicalRect {
            x: w.left,
            y: w.top,
            width: w.right - w.left,
            height: w.bottom - w.top,
        };
        let monitor = PhysicalRect {
            x: m.left,
            y: m.top,
            width: m.right - m.left,
            height: m.bottom - m.top,
        };
        is_fullscreen(window, monitor, target, zoomed)
    }
}

pub(crate) fn measure(hwnd: isize) -> Option<Insets> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;
    let h = hwnd_of(hwnd);
    unsafe {
        let mut w = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let mut c = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let mut origin = POINT { x: 0, y: 0 };
        if GetWindowRect(h, &mut w) == 0
            || GetClientRect(h, &mut c) == 0
            || ClientToScreen(h, &mut origin) == 0
        {
            return None;
        }
        let window = PhysicalRect {
            x: w.left,
            y: w.top,
            width: w.right - w.left,
            height: w.bottom - w.top,
        };
        Some(measure_insets(
            window,
            (origin.x, origin.y),
            (c.right, c.bottom),
        ))
    }
}

unsafe extern "system" fn find_content(hwnd: HWND, lparam: LPARAM) -> i32 {
    let found = &mut *(lparam as *mut Option<HWND>);
    if class_name(hwnd) == "Chrome_RenderWidgetHostHWND" {
        *found = Some(hwnd);
        return 0;
    }
    TRUE
}

/// Top of the page widget relative to the top of the outer window, in device pixels.
pub(crate) fn content_offset(hwnd: isize) -> Option<i32> {
    let h = hwnd_of(hwnd);
    let mut found: Option<HWND> = None;
    let mut w = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let mut c = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    unsafe {
        EnumChildWindows(
            h,
            Some(find_content),
            &mut found as *mut Option<HWND> as LPARAM,
        );
        let content = found?;
        if GetWindowRect(h, &mut w) == 0 || GetWindowRect(content, &mut c) == 0 || c.bottom <= c.top
        {
            return None;
        }
    }
    Some(c.top - w.top)
}

/// Width and height of the client area (device pixels).
pub(crate) fn client_size(hwnd: isize) -> Option<(i32, i32)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;
    let mut c = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    (unsafe { GetClientRect(hwnd_of(hwnd), &mut c) } != 0).then_some((c.right, c.bottom))
}

/// Insets and the live height of the band cut away above what the dock shows (see
/// `hosted_band`): an own app's frame type is detected from the live window (client
/// rectangle, and the page widget when it is Chromium based); a browser `--app` window shows
/// its caption, or in crop mode loses the caption band Chromium draws inside its client area.
pub(crate) fn measure_frame(hwnd: isize, scale: f64, hosting: Hosting) -> (Insets, i32) {
    let insets = measure(hwnd).unwrap_or_default();
    if hosting == Hosting::Whole {
        let whole = live_state(hwnd).map_or(insets, |live| {
            whole_insets(live.outer, visible_bounds(hwnd), insets)
        });
        return (whole, hosted_band(hosting, None, whole.top, scale, None));
    }
    if hosting == Hosting::Caption {
        return (insets, hosted_band(hosting, None, insets.top, scale, None));
    }
    let offset = content_offset(hwnd);
    if hosting == Hosting::Own {
        return (
            insets,
            hosted_band(hosting, offset, insets.top, scale, None),
        );
    }
    let mut bands = BANDS.lock().unwrap_or_else(|p| p.into_inner());
    bands.retain(|b| window_exists(b.0));
    let known = bands.iter().find(|b| b.0 == hwnd).map(|b| (b.1, b.2));
    if let Some(band) = measured_band(offset, insets.top) {
        bands.retain(|b| b.0 != hwnd);
        bands.push((hwnd, band, scale));
    }
    (
        insets,
        hosted_band(hosting, offset, insets.top, scale, known),
    )
}

/// The visible frame of the window without its invisible resize borders, in screen pixels
/// (`DWMWA_EXTENDED_FRAME_BOUNDS`); None when DWM does not answer.
pub(crate) fn visible_bounds(hwnd: isize) -> Option<PhysicalRect> {
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    let mut r = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let size = std::mem::size_of::<RECT>() as u32;
    let hr = unsafe {
        DwmGetWindowAttribute(
            hwnd_of(hwnd),
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut r as *mut RECT as *mut i32,
            size,
        )
    };
    (hr == 0).then_some(PhysicalRect {
        x: r.left,
        y: r.top,
        width: r.right - r.left,
        height: r.bottom - r.top,
    })
}

/// Last band measured on each hosted browser window while its page widget existed:
/// (window, band, scale it was measured at).
pub(crate) static BANDS: Mutex<Vec<(isize, i32, f64)>> = Mutex::new(Vec::new());
