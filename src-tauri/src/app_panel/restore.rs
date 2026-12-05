use super::*;

/// A tab click asks for its window once: the request is taken by the next pass.
pub fn take_restore(requested: &mut bool) -> bool {
    std::mem::take(requested)
}

/// A pass that was skipped (a hosted window does not answer) gives a taken request back.
pub fn requeue_restore(pending: &mut bool, taken: bool) {
    *pending |= taken;
}

/// A window owned by another one, as seen by the enumeration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OwnedWindow {
    pub hwnd: isize,
    /// The owner window (0 for none).
    pub owner: isize,
    pub visible: bool,
    pub ex_style: u32,
}

/// Side toolbars of a hosted window: visible tool windows it owns (the Android emulator keeps its
/// controls in one, docked to the right of its main window). Such a window is not clipped with its
/// owner and would float outside the dock, so it is hidden while its owner is hosted and shown again
/// on release. Owned windows that are not tool windows (dialogs) are left alone, and a toolbar the
/// program hid itself is not ours to show later.
pub fn side_tools(owner: isize, windows: &[OwnedWindow]) -> Vec<isize> {
    if owner == 0 {
        return Vec::new();
    }
    windows
        .iter()
        .filter(|w| w.owner == owner && w.visible && w.ex_style & WS_EX_TOOLWINDOW != 0)
        .map(|w| w.hwnd)
        .collect()
}

/// Adds newly found toolbars to the ones already hidden (those are invisible on a later look).
pub fn remember_tools(known: &mut Vec<isize>, found: &[isize]) {
    for hwnd in found {
        if !known.contains(hwnd) {
            known.push(*hwnd);
        }
    }
}

/// What to do about the stacking order of yerminal and the hosted app window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ZAction {
    Keep,
    /// Put yerminal directly below the app window (the app window is in front, yerminal is behind it).
    MainBelowApp,
    /// Put the app window directly above yerminal: it goes under `after` (the window that is
    /// above yerminal, if any), or to the top when there is none. Yerminal does not move.
    AppAboveMain {
        after: Option<isize>,
    },
}

/// Keeps the app window glued above yerminal without ever pushing yerminal behind another window.
/// Only reorders while yerminal or the app window is the one in use; with another application in
/// front, both stay under it. `main_prev` is the window directly above yerminal (None: on top).
pub fn z_action(foreground: isize, main: isize, app: isize, main_prev: Option<isize>) -> ZAction {
    if main_prev == Some(app) {
        return ZAction::Keep;
    }
    if foreground == app {
        ZAction::MainBelowApp
    } else if foreground == main {
        ZAction::AppAboveMain { after: main_prev }
    } else {
        ZAction::Keep
    }
}

/// What a window looked like before it was hosted; applied again on release.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Saved {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub fn restore_geometry(saved: &Saved) -> PhysicalRect {
    PhysicalRect {
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
    }
}

// ---------------------------------------------------------------------------
// Snapshot: a still image of the hosted window, shown while an HTML dialog needs the area
// ---------------------------------------------------------------------------
