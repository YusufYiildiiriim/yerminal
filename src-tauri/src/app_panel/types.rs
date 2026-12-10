use super::*;

/// Chromium's custom caption height at 100% scale, measured on Windows 11 (2026-11-26).
pub(crate) const CAPTION_HEIGHT_AT_100: f64 = 31.0;

/// Follow loop period: a few window queries per tick, placement only when something changed.
#[cfg(windows)]
pub(crate) const FOLLOW_INTERVAL_MS: u64 = 40;
/// Shortest time between two repairs of a window that changed behind our back.
#[cfg(windows)]
pub(crate) const DRIFT_REPAIR_MIN_MS: u64 = 200;
/// How long a window shown again after a hide may still change its own size without that being
/// read as keeping its own aspect ratio (fit mode).
#[cfg(windows)]
pub(crate) const SHOW_SETTLE_MS: u64 = 1000;

/// Window class of Chromium-based browsers (Chrome, Edge, Brave).
pub const CHROMIUM_WINDOW_CLASS: &str = "Chrome_WidgetWin_1";

pub const NO_BROWSER_MESSAGE: &str = "No supported browser found. Install Brave or Microsoft Edge.";

/// Shown when the launch produced no new window (the browser may have only focused one that was already open).
pub const NO_NEW_WINDOW_MESSAGE: &str =
    "No new app window appeared. It is probably already open in your browser: close that window and try again.";

/// Dock content box from the webview, in device pixels relative to the main window client area.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct DockRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Device pixels, relative to the parent window client area.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PhysicalRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// One top-level window as seen by the enumeration (snapshot, no handles kept alive).
#[derive(Debug, Clone, PartialEq)]
pub struct TopWindow {
    pub hwnd: isize,
    pub pid: u32,
    pub class: String,
    pub title: String,
    pub visible: bool,
    pub has_owner: bool,
    /// Full path of the executable that owns the window (empty when it could not be read).
    pub exe: String,
    /// GWL_STYLE and GWL_EXSTYLE.
    pub style: u32,
    pub ex_style: u32,
}

impl From<app_panel_apps::FreeRect> for PhysicalRect {
    fn from(r: app_panel_apps::FreeRect) -> Self {
        PhysicalRect {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
        }
    }
}

impl From<PhysicalRect> for app_panel_apps::FreeRect {
    fn from(r: PhysicalRect) -> Self {
        app_panel_apps::FreeRect {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
        }
    }
}
