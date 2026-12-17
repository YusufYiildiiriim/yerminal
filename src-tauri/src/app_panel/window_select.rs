use super::*;

pub(crate) const WS_POPUP: u32 = 0x8000_0000;
pub(crate) const WS_CAPTION: u32 = 0x00C0_0000;
pub(crate) const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;

/// Same file, whatever the case or slash style. An unknown (empty) path matches nothing.
pub fn same_path(a: &str, b: &str) -> bool {
    let norm = |p: &str| p.replace('/', "\\").to_lowercase();
    !a.is_empty() && norm(a) == norm(b)
}

/// A window the launched browser could have opened for an `--app` launch: it belongs to the browser
/// executable, is visible, has no owner, is a captioned top-level window (not a popup, tool window
/// or bubble) and is not a DevTools window. Other Chromium-class windows (VS Code, Electron apps)
/// never qualify, whatever their title.
pub(crate) fn is_app_candidate(w: &TopWindow, class: &str, browser: &str) -> bool {
    w.visible
        && !w.has_owner
        && w.class == class
        && same_path(&w.exe, browser)
        && w.style & WS_CAPTION == WS_CAPTION
        && w.style & WS_POPUP == 0
        && w.ex_style & WS_EX_TOOLWINDOW == 0
        && !w.title.is_empty()
        && !w.title.starts_with("DevTools")
        && !is_main_browser_title(&w.title)
}

/// The app window this launch caused: a top-level window (not a main browser window) that did not
/// exist before it. Windows that were already open are never taken, whatever their title, so the
/// user's own windows stay theirs. Among new windows the one titled like the app wins; any other
/// new window is taken as a fallback because the page may not have set its title yet. The launcher
/// hands over to the running browser and exits, so the window cannot be found by the process this
/// code started; it is recognised by the executable that owns it (`browser`) instead.
pub fn pick_new_window(
    before: &[isize],
    after: &[TopWindow],
    class: &str,
    hint: &str,
    browser: &str,
) -> Option<isize> {
    let mut fresh = after
        .iter()
        .filter(|w| is_app_candidate(w, class, browser) && !before.contains(&w.hwnd));
    let first = fresh.next()?;
    let matching = std::iter::once(first)
        .chain(fresh)
        .find(|w| title_matches_hint(&w.title, hint));
    Some(matching.unwrap_or(first).hwnd)
}

/// Shown when the launch of one of the user's own apps produced no new window.
pub const NO_OWN_WINDOW_MESSAGE: &str =
    "No new window appeared. The app may already be open: close it and try again.";

pub(crate) const WS_THICKFRAME: u32 = 0x0004_0000;

/// A window one of the user's own apps could have opened: visible, no owner, framed and not a
/// tool window, titled, not DevTools. Framed means a full caption (classic dialog-style main
/// windows are WS_POPUP plus caption) or, without WS_POPUP, a resize frame (frameless Electron
/// windows). A popup without a caption is a splash screen or a menu.
pub(crate) fn is_own_candidate(w: &TopWindow) -> bool {
    let framed = w.style & WS_CAPTION == WS_CAPTION
        || (w.style & WS_THICKFRAME != 0 && w.style & WS_POPUP == 0);
    w.visible
        && !w.has_owner
        && framed
        && w.ex_style & WS_EX_TOOLWINDOW == 0
        && !w.title.is_empty()
        && !w.title.starts_with("DevTools")
}

/// True when `pid` is `root` or has it among its ancestors (`parent_of` gives the parent process).
/// Bounded, so a parent cycle ends the walk.
pub fn descends_from(pid: u32, root: u32, parent_of: &dyn Fn(u32) -> Option<u32>) -> bool {
    let mut current = pid;
    for _ in 0..32 {
        if current == root {
            return true;
        }
        match parent_of(current) {
            Some(parent) if parent != current => current = parent,
            _ => return false,
        }
    }
    false
}

/// The window an own app's launch caused: new (absent before), top-level and framed, and owned by
/// the started executable (`exe`) or, when the started program only hands over to another
/// process (`in_tree`: the window's process descends from the launched one), by that process.
/// A window of the started executable wins over one found through the process tree. Launchers that
/// start the real program as a child and exit (the Android emulator starts a qemu process that
/// opens a Qt window) are covered while the child still names the launched pid as its parent; a
/// window that opens later than the wait, or one owned by a process whose parent left the table,
/// is not found and the user is told. Windows of
/// any other program (the user's own) are never taken, whatever their class or title.
pub fn pick_custom_window(
    before: &[isize],
    after: &[TopWindow],
    exe: &str,
    in_tree: &mut dyn FnMut(u32) -> bool,
) -> Option<isize> {
    let fresh: Vec<&TopWindow> = after
        .iter()
        .filter(|w| !before.contains(&w.hwnd) && is_own_candidate(w))
        .collect();
    let by_exe = fresh.iter().find(|w| same_path(&w.exe, exe));
    by_exe
        .or_else(|| fresh.iter().find(|w| in_tree(w.pid)))
        .map(|w| w.hwnd)
}

/// Height of what an own app draws above its page inside the client area. Native windows keep
/// title bar and frame outside the client area (already in the insets), so the band is zero; a
/// Chromium based app reports where its page widget starts, and only what lies below the
/// frame counts.
pub fn own_band(content_offset: Option<i32>, top_inset: i32) -> i32 {
    content_offset.map_or(0, |offset| (offset - top_inset).max(0))
}

/// How a hosted window is framed on the dock box.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hosting {
    /// One of the user's own apps: clipped to its client area (see `own_band`).
    Own,
    /// A browser app window with its own caption visible: only the invisible frame is cut away.
    Caption,
    /// A browser app window cropped to its page: the band above the page is cut away too.
    Crop,
    /// A program the design area started: the whole window with its own title bar, frame and
    /// icon; only the invisible resize borders are cut away (see `whole_insets`).
    Whole,
}

impl Hosting {
    pub fn of(custom: bool, mode: app_panel_apps::WindowMode) -> Hosting {
        match (custom, mode) {
            (true, _) => Hosting::Own,
            (false, app_panel_apps::WindowMode::Caption) => Hosting::Caption,
            (false, app_panel_apps::WindowMode::Crop) => Hosting::Crop,
        }
    }

    /// The hosting of one hosted window: an own program the design area started is shown whole
    /// (its title bar and icon can be marked); every other window keeps `of`.
    pub fn of_entry(id: &str, custom: bool, mode: app_panel_apps::WindowMode) -> Hosting {
        if custom && id.starts_with(crate::design::launch::LAUNCHED_PREFIX) {
            Hosting::Whole
        } else {
            Hosting::of(custom, mode)
        }
    }
}

/// Height cut away above what the dock shows (device pixels), from the live page widget offset,
/// the top inset and the band last measured on this window (`known`, see `top_band_known`).
pub fn hosted_band(
    hosting: Hosting,
    content_offset: Option<i32>,
    top_inset: i32,
    scale: f64,
    known: Option<(i32, f64)>,
) -> i32 {
    match hosting {
        Hosting::Own => own_band(content_offset, top_inset),
        Hosting::Caption | Hosting::Whole => 0,
        Hosting::Crop => top_band_known(content_offset, top_inset, scale, known),
    }
}

pub(crate) fn title_matches_hint(title: &str, hint: &str) -> bool {
    title == hint
        || title.ends_with(&format!(" - {hint}"))
        || title.ends_with(&format!(" / {hint}"))
}

/// The Windows 11 window border is drawn around the whole window rectangle and ignores the clip
/// region, so it is switched off while a window is hosted. `current` is the live
/// DWMWA_BORDER_COLOR (None when it cannot be read); returns the value to set, if any.
pub fn border_change(current: Option<u32>) -> Option<u32> {
    (current != Some(app_panel_rescue::BORDER_NONE)).then_some(app_panel_rescue::BORDER_NONE)
}

// ---------------------------------------------------------------------------
// Styles and geometry that make a window embeddable and restorable
// ---------------------------------------------------------------------------
