//! The hosted window's own chrome (#184): its title bar, icon and caption buttons as named parts
//! (`window:title`, `window:icon`, `window:minimize|maximize|close`) that a design item can point
//! at, although they have no element id in the UI index.
//!
//! The boxes come from `WM_GETTITLEBARINFOEX` (language independent) and, where it says nothing,
//! from the UI Automation title bar read with the other elements. Everything here except
//! [`title_bar_info`] is platform free and works in screen pixels, like the scanned elements.

use super::tree::{Found, ScreenRect, MAX_DEPTH};

pub const PART_TITLE: &str = "window:title";
pub const PART_ICON: &str = "window:icon";
pub const PART_MINIMIZE: &str = "window:minimize";
pub const PART_MAXIMIZE: &str = "window:maximize";
pub const PART_CLOSE: &str = "window:close";

/// Depth of the title bar part: deeper than the window's top-level elements (the UIA title bar
/// itself, a pane over the whole window), so a click on the title names the part, but no deeper
/// than their children (an element an app draws inside its title bar still wins).
pub const TITLE_DEPTH: usize = 2;
/// Depth of the icon and the caption buttons: deeper than any scanned element.
pub const BUTTON_DEPTH: usize = MAX_DEPTH + 1;
/// Narrowest gap left of the title bar that is taken for the icon when UIA names none.
pub const MIN_ICON_GAP: i32 = 8;

/// `STATE_SYSTEM_INVISIBLE`: the title bar or button is not shown.
pub const STATE_INVISIBLE: u32 = 0x0000_8000;
/// `STATE_SYSTEM_OFFSCREEN`: the title bar or button is outside the window.
pub const STATE_OFFSCREEN: u32 = 0x0001_0000;

/// What `WM_GETTITLEBARINFOEX` answered, without Win32 types. `states[0]` belongs to the title bar
/// (`title`); index 2 is minimize, 3 maximize, 4 help and 5 close (`rects[0]` and index 1 are
/// unused).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TitleBarInfo {
    pub title: ScreenRect,
    pub states: [u32; 6],
    pub rects: [ScreenRect; 6],
}

/// One named part of the window chrome, in screen pixels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChromePart {
    pub part: &'static str,
    pub rect: ScreenRect,
    pub depth: usize,
}

/// Indices of the caption buttons in [`TitleBarInfo`] and the part each one is.
const BUTTONS: [(usize, &str); 3] = [(2, PART_MINIMIZE), (3, PART_MAXIMIZE), (5, PART_CLOSE)];

fn has_area(r: &ScreenRect) -> bool {
    r.width() > 0 && r.height() > 0
}

/// Whether an entry of the title bar info is shown and has a box.
pub fn shown(state: u32, rect: &ScreenRect) -> bool {
    state & (STATE_INVISIBLE | STATE_OFFSCREEN) == 0 && has_area(rect)
}

/// The UIA title bar: the first `title_bar` element with a box, the shallowest first.
fn uia_title_bar(found: &[Found]) -> Option<&Found> {
    found
        .iter()
        .filter(|f| f.role == "title_bar" && f.rect.as_ref().is_some_and(has_area))
        .min_by_key(|f| f.depth)
}

/// Elements directly below `bar` with a box.
fn children_of<'a>(found: &'a [Found], bar: &'a Found) -> impl Iterator<Item = &'a Found> + 'a {
    let prefix = format!("{}/", bar.path);
    found.iter().filter(move |f| {
        f.depth == bar.depth + 1 && f.path.starts_with(&prefix) && f.rect.as_ref().is_some_and(has_area)
    })
}

/// The title bar box: the one the window reports when it is shown, else the UIA title bar.
pub fn title_rect(info: Option<&TitleBarInfo>, found: &[Found]) -> Option<ScreenRect> {
    info.filter(|i| shown(i.states[0], &i.title))
        .map(|i| i.title)
        .or_else(|| uia_title_bar(found).and_then(|f| f.rect))
}

/// The icon box: the system menu UIA names inside its title bar, else the gap the reported title
/// bar leaves at the left edge of the visible frame (`rcTitleBar` excludes the window menu).
pub fn icon_rect(info: Option<&TitleBarInfo>, found: &[Found], frame: ScreenRect) -> Option<ScreenRect> {
    let from_uia = uia_title_bar(found).and_then(|bar| {
        children_of(found, bar).find(|f| f.role == "menu_bar" || f.role == "menu_item").and_then(|f| f.rect)
    });
    from_uia.or_else(|| {
        let title = info.filter(|i| shown(i.states[0], &i.title))?.title;
        let left = frame.left.max(title.left - title.height());
        (title.left - left >= MIN_ICON_GAP).then_some(ScreenRect {
            left,
            top: title.top,
            right: title.left,
            bottom: title.bottom,
        })
    })
}

/// The caption buttons: the ones the window reports, else the UIA buttons of its title bar by
/// position (three are minimize, maximize and close from the left; a single one is close).
pub fn button_rects(info: Option<&TitleBarInfo>, found: &[Found]) -> Vec<(&'static str, ScreenRect)> {
    if let Some(info) = info {
        let reported: Vec<_> = BUTTONS
            .iter()
            .filter(|(i, _)| shown(info.states[*i], &info.rects[*i]))
            .map(|(i, part)| (*part, info.rects[*i]))
            .collect();
        if !reported.is_empty() {
            return reported;
        }
    }
    let Some(bar) = uia_title_bar(found) else { return Vec::new() };
    let mut buttons: Vec<ScreenRect> = children_of(found, bar).filter(|f| f.role == "button").filter_map(|f| f.rect).collect();
    buttons.sort_by_key(|r| r.left);
    match buttons.as_slice() {
        [min, max, close] => vec![(PART_MINIMIZE, *min), (PART_MAXIMIZE, *max), (PART_CLOSE, *close)],
        [close] => vec![(PART_CLOSE, *close)],
        _ => Vec::new(),
    }
}

/// Every chrome part that could be found, title first (the buttons and icon lie on top of it).
pub fn chrome_parts(info: Option<&TitleBarInfo>, found: &[Found], frame: ScreenRect) -> Vec<ChromePart> {
    let mut parts = Vec::new();
    if let Some(rect) = title_rect(info, found) {
        parts.push(ChromePart { part: PART_TITLE, rect, depth: TITLE_DEPTH });
    }
    if let Some(rect) = icon_rect(info, found, frame) {
        parts.push(ChromePart { part: PART_ICON, rect, depth: BUTTON_DEPTH });
    }
    for (part, rect) in button_rects(info, found) {
        parts.push(ChromePart { part, rect, depth: BUTTON_DEPTH });
    }
    parts
}

/// Asks the window for its title bar (`WM_GETTITLEBARINFOEX`); None when it does not answer in
/// time or has no title bar to report.
#[cfg(windows)]
pub fn title_bar_info(hwnd: isize) -> Option<TitleBarInfo> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, SMTO_ABORTIFHUNG, TITLEBARINFOEX, WM_GETTITLEBARINFOEX,
    };
    let screen = |r: RECT| ScreenRect { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    let mut info: TITLEBARINFOEX = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<TITLEBARINFOEX>() as u32;
    let mut result = 0usize;
    let sent = unsafe {
        SendMessageTimeoutW(
            hwnd as _,
            WM_GETTITLEBARINFOEX,
            0,
            &mut info as *mut TITLEBARINFOEX as isize,
            SMTO_ABORTIFHUNG,
            500,
            &mut result,
        )
    };
    (sent != 0).then(|| TitleBarInfo {
        title: screen(info.rcTitleBar),
        states: info.rgstate,
        rects: info.rgrect.map(screen),
    })
}
