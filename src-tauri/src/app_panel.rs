//! App panel: host an installed browser's `--app` window inside the right dock.
//!
//! The window belongs to the user's own browser process (default profile, accounts
//! signed in). Safety rules that everything below follows:
//! - the browser process is never killed; a hosted window is closed with WM_CLOSE only;
//! - every hosted window is released (clip region removed, original geometry restored) when a tab is dropped, when the main window is destroyed, when the app exits and from a panic hook;
//! - follow mode: the browser window stays top-level (no parent, no owner, style untouched). A
//!   40 ms loop keeps it on the dock box, hides it with the main window and keeps the main
//!   window directly below it in z-order.
//!
//! Geometry, window selection and bookkeeping are portable and unit tested; the Win32
//! work lives behind `#[cfg(windows)]` and other platforms get an error stub.

use crate::app_panel_apps::{self, Launch};
use crate::app_panel_rescue::{self, RescueFile, RescueWindow};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Chromium's custom caption height at 100% scale, measured on Windows 11 (2026-11-26).
const CAPTION_HEIGHT_AT_100: f64 = 31.0;

/// Follow loop period: a few window queries per tick, placement only when something changed.
#[cfg(windows)]
const FOLLOW_INTERVAL_MS: u64 = 40;
/// Shortest time between two repairs of a window that changed behind our back.
#[cfg(windows)]
const DRIFT_REPAIR_MIN_MS: u64 = 200;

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
        PhysicalRect { x: r.x, y: r.y, width: r.width, height: r.height }
    }
}

impl From<PhysicalRect> for app_panel_apps::FreeRect {
    fn from(r: PhysicalRect) -> Self {
        app_panel_apps::FreeRect { x: r.x, y: r.y, width: r.width, height: r.height }
    }
}

/// The page sends the dock box in device pixels (CSS pixels times window.devicePixelRatio,
/// which includes the webview zoom); only rounding is left to do.
pub fn round_rect(rect: DockRect) -> PhysicalRect {
    PhysicalRect {
        x: rect.x.round() as i32,
        y: rect.y.round() as i32,
        width: rect.width.round() as i32,
        height: rect.height.round() as i32,
    }
}

/// Gap between a hosted window's outer rectangle and its client area: Chromium keeps
/// invisible frame bands (7 px left, right and bottom at 100%) even without WS_THICKFRAME.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Insets {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// `window` is the outer rectangle in screen pixels, `client_origin` the screen position of the
/// client area's top left corner and `client_size` its width and height.
pub fn measure_insets(window: PhysicalRect, client_origin: (i32, i32), client_size: (i32, i32)) -> Insets {
    let left = (client_origin.0 - window.x).max(0);
    let top = (client_origin.1 - window.y).max(0);
    Insets {
        left,
        top,
        right: (window.width - client_size.0 - left).max(0),
        bottom: (window.height - client_size.1 - top).max(0),
    }
}

/// Outer window rectangle (relative to the parent client area) and the visible region
/// (relative to the window) so that only the page area shows, exactly on `dock`: the window
/// grows by the insets and by the caption band Chromium draws at the top of its client area,
/// and the region cuts all of them away.
pub fn hosted_frame(dock: PhysicalRect, insets: Insets, caption: i32) -> (PhysicalRect, PhysicalRect) {
    let window = PhysicalRect {
        x: dock.x - insets.left,
        y: dock.y - insets.top - caption,
        width: dock.width + insets.left + insets.right,
        height: dock.height + insets.top + caption + insets.bottom,
    };
    let visible = PhysicalRect {
        x: insets.left,
        y: insets.top + caption,
        width: dock.width,
        height: dock.height,
    };
    (window, visible)
}

/// Caption height in device pixels for a given scale factor.
pub fn caption_height(scale: f64) -> i32 {
    (CAPTION_HEIGHT_AT_100 * scale).round() as i32
}

/// Height of everything Chromium draws above the page inside its client area (caption, plus
/// infobars such as the first-run analytics notice). `content_offset` is where the page widget
/// (`Chrome_RenderWidgetHostHWND`) starts, relative to the top of the outer window rectangle;
/// without a plausible measurement the scaled caption height is used.
pub fn top_band(content_offset: Option<i32>, top_inset: i32, scale: f64) -> i32 {
    top_band_known(content_offset, top_inset, scale, None)
}

/// The band a live page widget shows, when it is plausible (below the frame).
pub fn measured_band(content_offset: Option<i32>, top_inset: i32) -> Option<i32> {
    content_offset.map(|offset| offset - top_inset).filter(|band| *band > 0)
}

/// Like `top_band`, but Chromium removes the page widget a few seconds after the page loads, and
/// the caption height differs between profiles and browser versions (31 px on a fresh profile,
/// 34 px measured on a signed-in one, both at 100%). So the last band measured on this window
/// (`known`: band and the scale it was measured at) is used before the generic caption height.
pub fn top_band_known(content_offset: Option<i32>, top_inset: i32, scale: f64, known: Option<(i32, f64)>) -> i32 {
    if let Some(band) = measured_band(content_offset, top_inset) {
        return band;
    }
    match known {
        Some((band, at)) if band > 0 && at > 0.0 => (band as f64 * scale / at).round() as i32,
        _ => caption_height(scale),
    }
}

/// DWMWA_SYSTEMBACKDROP_TYPE value for "none".
pub const BACKDROP_NONE: i32 = 1;

/// The Windows 11 system backdrop is painted over the whole window rectangle and ignores the
/// clip region, so it has to be off while a window is hosted. `current` is the live value;
/// returns the value to set, or `None` when nothing needs to change.
pub fn backdrop_change(current: i32) -> Option<i32> {
    (current != BACKDROP_NONE).then_some(BACKDROP_NONE)
}

// ---------------------------------------------------------------------------
// Browser choice and launch
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct Browser {
    pub name: &'static str,
    pub exe: PathBuf,
}

/// Install locations in preference order: Brave first, then Edge (ships with Windows).
pub fn browser_candidates(
    program_files: Option<&str>,
    program_files_x86: Option<&str>,
    local_app_data: Option<&str>,
) -> Vec<Browser> {
    let brave = ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"];
    let edge = ["Microsoft", "Edge", "Application", "msedge.exe"];
    let join = |root: &str, parts: &[&str]| parts.iter().fold(PathBuf::from(root), |p, c| p.join(c));
    let mut list = Vec::new();
    for root in [program_files, program_files_x86, local_app_data].into_iter().flatten() {
        list.push(Browser { name: "Brave", exe: join(root, &brave) });
    }
    for root in [program_files_x86, program_files].into_iter().flatten() {
        list.push(Browser { name: "Edge", exe: join(root, &edge) });
    }
    list
}

pub fn pick_browser<'a>(candidates: &'a [Browser], exists: &dyn Fn(&Path) -> bool) -> Option<&'a Browser> {
    candidates.iter().find(|b| exists(&b.exe))
}

/// Default profile: no `--user-data-dir`, so the user's own accounts are used. When the
/// browser already runs, the launcher hands the request over and exits.
pub fn app_launch_args(url: &str) -> Vec<String> {
    vec![format!("--app={url}")]
}

// ---------------------------------------------------------------------------
// Window selection
// ---------------------------------------------------------------------------

/// Main browser windows carry a browser-name suffix; `--app` windows show the page title.
pub fn is_main_browser_title(title: &str) -> bool {
    let clean: String = title.chars().filter(|c| *c != '\u{200b}').collect();
    [" - Brave", " - Microsoft Edge", " - Google Chrome", " - Chromium"]
        .iter()
        .any(|suffix| clean.ends_with(suffix))
}

const WS_POPUP: u32 = 0x8000_0000;
const WS_CAPTION: u32 = 0x00C0_0000;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;

/// Same file, whatever the case or slash style. An unknown (empty) path matches nothing.
pub fn same_path(a: &str, b: &str) -> bool {
    let norm = |p: &str| p.replace('/', "\\").to_lowercase();
    !a.is_empty() && norm(a) == norm(b)
}

/// A window the launched browser could have opened for an `--app` launch: it belongs to the browser
/// executable, is visible, has no owner, is a captioned top-level window (not a popup, tool window
/// or bubble) and is not a DevTools window. Other Chromium-class windows (VS Code, Electron apps)
/// never qualify, whatever their title.
fn is_app_candidate(w: &TopWindow, class: &str, browser: &str) -> bool {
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
pub fn pick_new_window(before: &[isize], after: &[TopWindow], class: &str, hint: &str, browser: &str) -> Option<isize> {
    let mut fresh = after.iter().filter(|w| is_app_candidate(w, class, browser) && !before.contains(&w.hwnd));
    let first = fresh.next()?;
    let matching = std::iter::once(first).chain(fresh).find(|w| title_matches_hint(&w.title, hint));
    Some(matching.unwrap_or(first).hwnd)
}

/// Shown when the launch of one of the user's own apps produced no new window.
pub const NO_OWN_WINDOW_MESSAGE: &str =
    "No new window appeared. The app may already be open: close it and try again.";

const WS_THICKFRAME: u32 = 0x0004_0000;

/// A window one of the user's own apps could have opened: visible, no owner, framed and not a
/// tool window, titled, not DevTools. Framed means a full caption (classic dialog-style main
/// windows are WS_POPUP plus caption) or, without WS_POPUP, a resize frame (frameless Electron
/// windows). A popup without a caption is a splash screen or a menu.
fn is_own_candidate(w: &TopWindow) -> bool {
    let framed = w.style & WS_CAPTION == WS_CAPTION || (w.style & WS_THICKFRAME != 0 && w.style & WS_POPUP == 0);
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
pub fn pick_custom_window(before: &[isize], after: &[TopWindow], exe: &str, in_tree: &mut dyn FnMut(u32) -> bool) -> Option<isize> {
    let fresh: Vec<&TopWindow> = after.iter().filter(|w| !before.contains(&w.hwnd) && is_own_candidate(w)).collect();
    let by_exe = fresh.iter().find(|w| same_path(&w.exe, exe));
    by_exe.or_else(|| fresh.iter().find(|w| in_tree(w.pid))).map(|w| w.hwnd)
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
}

impl Hosting {
    pub fn of(custom: bool, mode: app_panel_apps::WindowMode) -> Hosting {
        match (custom, mode) {
            (true, _) => Hosting::Own,
            (false, app_panel_apps::WindowMode::Caption) => Hosting::Caption,
            (false, app_panel_apps::WindowMode::Crop) => Hosting::Crop,
        }
    }
}

/// Height cut away above what the dock shows (device pixels), from the live page widget offset,
/// the top inset and the band last measured on this window (`known`, see `top_band_known`).
pub fn hosted_band(hosting: Hosting, content_offset: Option<i32>, top_inset: i32, scale: f64, known: Option<(i32, f64)>) -> i32 {
    match hosting {
        Hosting::Own => own_band(content_offset, top_inset),
        Hosting::Caption => 0,
        Hosting::Crop => top_band_known(content_offset, top_inset, scale, known),
    }
}

fn title_matches_hint(title: &str, hint: &str) -> bool {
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

/// Dock box (relative to the main client area) in screen pixels.
pub fn to_screen(dock: PhysicalRect, client_origin: (i32, i32)) -> PhysicalRect {
    PhysicalRect { x: dock.x + client_origin.0, y: dock.y + client_origin.1, ..dock }
}

/// Width and height of a window's visible area as a ratio; None when either is not positive.
pub fn aspect_of(width: i32, height: i32) -> Option<f64> {
    (width > 0 && height > 0).then(|| width as f64 / height as f64)
}

/// Ratios outside this range are measurement errors, not windows.
const ASPECT_LIMITS: std::ops::RangeInclusive<f64> = 1e-6..=1e6;

/// The largest rectangle with the given width/height ratio that fits inside `content`, centred
/// in it (an odd leftover pixel goes to the right and bottom). A window that keeps its own aspect
/// ratio (an Android emulator) is placed there instead of being forced to fill the whole box, which
/// it would answer by resizing itself. A missing or absurd ratio, or an empty box, returns the box.
pub fn fit_within(content: PhysicalRect, aspect: f64) -> PhysicalRect {
    if content.width <= 0 || content.height <= 0 || !aspect.is_finite() || !ASPECT_LIMITS.contains(&aspect) {
        return content;
    }
    let by_height = (content.height as f64 * aspect).round() as i32;
    let (width, height) = if by_height <= content.width {
        (by_height.max(1), content.height)
    } else {
        (content.width, ((content.width as f64 / aspect).round() as i32).clamp(1, content.height))
    };
    PhysicalRect {
        x: content.x + (content.width - width) / 2,
        y: content.y + (content.height - height) / 2,
        width,
        height,
    }
}

/// True when a window answered a placement by getting smaller (it was asked for `asked`, it now
/// has `live`): a window that keeps its own ratio gives back the dimension that does not fit.
/// Growing is something else (a minimum size, the page resizing itself); fitting would not help.
pub fn resisted(asked: PhysicalRect, live: PhysicalRect) -> bool {
    live.width <= asked.width && live.height <= asked.height && (live.width < asked.width || live.height < asked.height)
}

/// Pixels of difference in a fitted window's size that are rounding by the window itself, not a change.
const FIT_SLACK: i32 = 2;

/// What the follow loop wants right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wanted {
    pub hwnd: Option<isize>,
    /// False while an HTML dialog or menu needs the area, or the dock is collapsed.
    pub shown: bool,
    pub main_minimized: bool,
    /// Dock box in screen pixels, when the page has reported one.
    pub screen: Option<PhysicalRect>,
    /// The hosted window went full screen on its own (see `is_fullscreen`).
    pub fullscreen: bool,
    /// The user minimised the hosted window (it reports a parked position, not a real one).
    pub app_minimized: bool,
    /// The hosted window as it is right now (None when it could not be read).
    pub live: Option<Live>,
    /// This window was found to keep its own aspect ratio earlier (fit mode is remembered per
    /// window, so coming back to its tab does not stretch it over the box first).
    pub fitted: bool,
    /// The user asked for this tab again (clicked it): a minimised window comes back.
    pub restore: bool,
    /// Free mode: the window's outer rectangle relative to the dock box, as the user left it.
    /// None: locked mode (the window fills the dock box).
    pub free: Option<PhysicalRect>,
    /// The user is moving or resizing the window right now (its modal size/move loop runs).
    pub moving: bool,
    /// The user's move or resize of this window ended since the last pass: only then is its new
    /// rectangle the user's choice (a size the window picked itself is never stored).
    pub drag_ended: bool,
}

/// What a hosted window looks like right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Live {
    /// Outer rectangle in screen pixels.
    pub outer: PhysicalRect,
    /// Bounding box of its clip region (relative to the window); None without a region.
    pub clip: Option<PhysicalRect>,
    /// The window is maximised (WS_MAXIMIZE); a placement cannot move such a window.
    pub zoomed: bool,
}

/// The outer rectangle and clip box read back right after a placement; what the window is
/// expected to look like until something changes it behind our back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placed {
    pub outer: PhysicalRect,
    pub clip: PhysicalRect,
}

/// What was last applied to the screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Applied {
    pub hwnd: Option<isize>,
    pub visible: bool,
    pub rect: Option<PhysicalRect>,
    /// Placement, clipping and z-order are paused because the window is full screen.
    pub suspended: bool,
    /// How the window looked right after the last placement.
    pub placed: Option<Placed>,
    /// The window keeps its own aspect ratio: it is fitted into the dock box, not stretched over it.
    pub fit: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Plan {
    pub hide_others: bool,
    pub hide: bool,
    pub place: Option<PhysicalRect>,
    pub show: bool,
    /// Remove the clip region and leave the window exactly as it is (full screen).
    pub suspend: bool,
    /// Forget where the window was placed, so the placement is redone when it comes back.
    pub forget_placement: bool,
    /// How `place` is done: fitted at the window's own ratio instead of filling the box.
    pub fit: bool,
    /// Bring a minimised window back (without focus) before it is placed.
    pub restore: bool,
    /// Free mode: `place` puts the window's outer rectangle here (screen pixels) instead of
    /// filling the dock box, and clips it to the dock box.
    pub free: Option<PhysicalRect>,
    /// Free mode: the user moved or resized the window; this is its new rectangle relative to the
    /// dock box, to be remembered.
    pub remember: Option<PhysicalRect>,
    /// Free mode during a drag: only the clip region is set again; the window is never moved.
    pub clip_only: bool,
}

/// Where `place_free` moves a free window: to `target` when it is not there, never during a drag
/// (`clip_only`), whatever the window looks like when it is read again.
pub fn free_move(clip_only: bool, live: Option<PhysicalRect>, target: PhysicalRect) -> Option<PhysicalRect> {
    (!clip_only && live != Some(target)).then_some(target)
}

/// A free window's rectangle relative to the dock box, kept inside a dock box of `width` x
/// `height`: shrunk to the box when larger, then moved in until no edge sticks out.
pub fn clamp_free(rel: PhysicalRect, width: i32, height: i32) -> PhysicalRect {
    let w = rel.width.min(width).max(1);
    let h = rel.height.min(height).max(1);
    PhysicalRect { x: rel.x.clamp(0, (width - w).max(0)), y: rel.y.clamp(0, (height - h).max(0)), width: w, height: h }
}

/// Clip box of a free window: its own rectangle intersected with the dock box, relative to the
/// window (empty when they do not overlap). Both in screen pixels.
pub fn free_clip(outer: PhysicalRect, dock: PhysicalRect) -> PhysicalRect {
    let left = outer.x.max(dock.x);
    let top = outer.y.max(dock.y);
    let right = (outer.x + outer.width).min(dock.x + dock.width);
    let bottom = (outer.y + outer.height).min(dock.y + dock.height);
    if right <= left || bottom <= top {
        return PhysicalRect { x: 0, y: 0, width: 0, height: 0 };
    }
    PhysicalRect { x: left - outer.x, y: top - outer.y, width: right - left, height: bottom - top }
}

/// First rectangle of a window switched to free mode: where it is now (`outer`, screen pixels),
/// clamped to the dock box; the whole dock box when it was not placed yet.
pub fn start_free_rect(outer: Option<PhysicalRect>, screen: PhysicalRect) -> PhysicalRect {
    let rel = outer.map_or(PhysicalRect { x: 0, y: 0, ..screen }, |o| PhysicalRect { x: o.x - screen.x, y: o.y - screen.y, ..o });
    clamp_free(rel, screen.width, screen.height)
}

/// A mode change asks for one new placement: forgetting the box the window was placed on makes
/// the next pass place it again (fill in locked mode, its own rectangle in free mode).
pub fn forget_for_replace(applied: Applied, replace: bool) -> Applied {
    if replace {
        Applied { rect: None, ..applied }
    } else {
        applied
    }
}

/// Screen rectangle of a free window: its rectangle relative to the dock, clamped into the dock.
fn free_target(rel: PhysicalRect, screen: PhysicalRect) -> (PhysicalRect, PhysicalRect) {
    let kept = clamp_free(rel, screen.width, screen.height);
    (kept, PhysicalRect { x: screen.x + kept.x, y: screen.y + kept.y, ..kept })
}

/// The follow plan of a free window that is shown, not minimised and not full screen. Placement
/// happens on a new or changed dock box (the stored rectangle, clamped into it, so the offset
/// to the dock is kept), and when the user moved or resized the window: it stays where the user
/// left it, only pushed back inside the dock box, and that rectangle is remembered. While the user
/// drags, only the clip region follows the window. A window that stays where it was placed
/// costs nothing, even when it refused the size it was asked for.
fn plan_free(applied: &Applied, wanted: &Wanted, screen: PhysicalRect, rel: PhysicalRect, switched: bool) -> Plan {
    let base = Plan { hide_others: switched, show: switched || !applied.visible, ..Plan::default() };
    // A drag in progress is never answered by a move, not even when the dock moved: the window is
    // only clipped where it is right now.
    if wanted.moving && !switched && applied.visible && !applied.suspended {
        let Some(live) = wanted.live else { return base };
        let clipped = live.clip == Some(free_clip(live.outer, screen)) && applied.rect == Some(screen);
        return if clipped { base } else { Plan { place: Some(screen), free: Some(live.outer), clip_only: true, ..base } };
    }
    let fresh = switched || !applied.visible || applied.suspended || applied.rect != Some(screen);
    if fresh {
        return Plan { place: Some(screen), free: Some(free_target(rel, screen).1), ..base };
    }
    // Nothing to compare with (the window could not be read): leave it as it is.
    let (Some(placed), Some(live)) = (applied.placed, wanted.live) else { return base };
    if live.zoomed {
        return Plan { place: Some(screen), free: Some(free_target(rel, screen).1), ..base };
    }
    let settled = live.outer == placed.outer && live.clip == Some(placed.clip);
    if wanted.drag_ended {
        // The user left the window here: it stays, pushed back inside the dock, and is remembered.
        let live_rel = PhysicalRect { x: live.outer.x - screen.x, y: live.outer.y - screen.y, ..live.outer };
        let (kept, outer) = free_target(live_rel, screen);
        let remember = (kept != free_target(rel, screen).0).then_some(kept);
        if remember.is_none() && settled {
            return base;
        }
        return Plan { place: Some(screen), free: Some(outer), remember, ..base };
    }
    // The window changed on its own (a minimum size, a DPI change): asked once more for the
    // user's rectangle, never stored. What it answers is read back, so this does not loop.
    if settled {
        return base;
    }
    Plan { place: Some(screen), free: Some(free_target(rel, screen).1), ..base }
}

/// Tolerance for Chromium's invisible frame bands and rounding.
const FULLSCREEN_SLACK: i32 = 16;

/// True when `window` (outer rectangle, screen pixels) covers its whole `monitor`, which means
/// the page went full screen (a video's full screen button). `target` is the dock box the window
/// was asked to sit on: a dock that is itself monitor-sized never counts as full screen. A maximised
/// window (`zoomed`) overshoots the monitor just like a full screen one but is not: Chromium leaves
/// maximised state before it goes full screen.
pub fn is_fullscreen(window: PhysicalRect, monitor: PhysicalRect, target: Option<PhysicalRect>, zoomed: bool) -> bool {
    let covers = |r: PhysicalRect| {
        r.x <= monitor.x + FULLSCREEN_SLACK
            && r.y <= monitor.y + FULLSCREEN_SLACK
            && r.x + r.width >= monitor.x + monitor.width - FULLSCREEN_SLACK
            && r.y + r.height >= monitor.y + monitor.height - FULLSCREEN_SLACK
    };
    !zoomed && !target.is_some_and(covers) && covers(window)
}

/// Decides the minimum work for one tick, so an idle loop costs a few cheap queries only.
pub fn plan_follow(applied: &Applied, wanted: &Wanted) -> Plan {
    let visible = wanted.shown && !wanted.main_minimized && wanted.hwnd.is_some() && wanted.screen.is_some();
    let switched = applied.hwnd != wanted.hwnd;
    if !visible {
        return Plan { hide: applied.visible || switched, ..Plan::default() };
    }
    if wanted.app_minimized {
        if !switched && !wanted.restore && applied.visible {
            // The user minimised it while it was shown (its caption button): nothing to repair,
            // and it is not fought back. It is placed again once it returns.
            return Plan { forget_placement: true, ..Plan::default() };
        }
        // Its tab was clicked or switched to, or yerminal had hidden it (Win+D / Win+M minimised
        // it with the main window): no blank tab, the window comes back onto the box.
        // A free window comes back at its own rectangle.
        let free = wanted.free.zip(wanted.screen).map(|(rel, screen)| free_target(rel, screen).1);
        return Plan {
            hide_others: switched,
            place: wanted.screen,
            show: true,
            restore: true,
            fit: free.is_none() && ((!switched && applied.fit) || wanted.fitted),
            free,
            ..Plan::default()
        };
    }
    if wanted.fullscreen {
        // Leave the window exactly as the page made it; clear our clip once.
        let already = applied.suspended && !switched;
        return Plan { hide_others: switched, show: switched || !applied.visible, suspend: !already, ..Plan::default() };
    }
    if let (Some(rel), Some(screen)) = (wanted.free, wanted.screen) {
        return plan_free(applied, wanted, screen, rel, switched);
    }
    // The window (or its clip) changed behind our back: Chromium resets the region on its own
    // resize handling and a maximised window ignores moves. A cached box must not hide that.
    // A fitted window rounds its size by a pixel or two on its own; that is not a change.
    let same_size = |a: PhysicalRect, b: PhysicalRect| {
        if applied.fit {
            (a.width - b.width).abs() <= FIT_SLACK && (a.height - b.height).abs() <= FIT_SLACK
        } else {
            a.width == b.width && a.height == b.height
        }
    };
    let drifted = !switched
        && applied.visible
        && !applied.suspended
        && match (applied.placed, wanted.live) {
            (Some(placed), Some(live)) => {
                live.zoomed
                    || live.outer.x != placed.outer.x
                    || live.outer.y != placed.outer.y
                    || !same_size(live.outer, placed.outer)
                    || live.clip != Some(placed.clip)
            }
            _ => false,
        };
    // A window that answers a placement by shrinking itself keeps its own aspect ratio: fit it
    // once. Fit mode then stays for this window, so there is no flip back and no repair loop.
    let resists = drifted
        && match (applied.placed, wanted.live) {
            (Some(placed), Some(live)) => !live.zoomed && resisted(placed.outer, live.outer),
            _ => false,
        };
    let place = if switched || drifted || applied.rect != wanted.screen { wanted.screen } else { None };
    Plan {
        hide_others: switched,
        hide: false,
        suspend: false,
        forget_placement: false,
        place,
        show: switched || !applied.visible,
        fit: place.is_some() && ((!switched && applied.fit) || resists || wanted.fitted),
        restore: false,
        free: None,
        remember: None,
        clip_only: false,
    }
}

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
    AppAboveMain { after: Option<isize> },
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
    PhysicalRect { x: saved.x, y: saved.y, width: saved.width, height: saved.height }
}

// ---------------------------------------------------------------------------
// Snapshot: a still image of the hosted window, shown while an HTML dialog needs the area
// ---------------------------------------------------------------------------

/// Crops a top-down BGRA image to `crop` (clamped to the image). None when nothing is left or
/// the buffer does not match the stated size.
pub fn crop_bgra(src: &[u8], src_w: i32, src_h: i32, crop: PhysicalRect) -> Option<(i32, i32, Vec<u8>)> {
    if src_w <= 0 || src_h <= 0 || src.len() != (src_w as usize) * (src_h as usize) * 4 {
        return None;
    }
    let x0 = crop.x.max(0);
    let y0 = crop.y.max(0);
    let x1 = crop.x.saturating_add(crop.width).min(src_w);
    let y1 = crop.y.saturating_add(crop.height).min(src_h);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let (w, h) = (x1 - x0, y1 - y0);
    let mut out = Vec::with_capacity((w as usize) * (h as usize) * 4);
    for y in y0..y1 {
        let start = ((y * src_w + x0) as usize) * 4;
        out.extend_from_slice(&src[start..start + (w as usize) * 4]);
    }
    Some((w, h, out))
}

/// A failed capture (GPU surface not readable) comes back all black: sample the image and
/// report it, so the panel shows its placeholder instead of a black rectangle.
pub fn looks_blank(pixels: &[u8]) -> bool {
    let count = pixels.len() / 4;
    if count == 0 {
        return true;
    }
    let step = (count / 4096).max(1);
    !(0..count).step_by(step).any(|i| pixels[i * 4] != 0 || pixels[i * 4 + 1] != 0 || pixels[i * 4 + 2] != 0)
}

/// Payload for the page: width and height as little-endian u32, then raw BGRA rows.
pub fn snapshot_bytes(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + pixels.len());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(pixels);
    out
}

// ---------------------------------------------------------------------------
// Hosted window bookkeeping
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub id: String,
    pub hwnd: isize,
    pub saved: Saved,
    /// One of the user's own apps (any program) and not a browser `--app` window: framed and
    /// clipped by its client area.
    pub custom: bool,
    /// How a browser app window shows its top (ignored for own apps).
    pub mode: app_panel_apps::WindowMode,
    /// Free mode: the window's outer rectangle relative to the dock box. None: locked to the dock.
    pub free: Option<PhysicalRect>,
}

impl Entry {
    pub fn hosting(&self) -> Hosting {
        Hosting::of(self.custom, self.mode)
    }
}

/// Event the follow loop sends with the new `PanelState` when a hosted window went away on its
/// own (closed from its caption, or its process ended), so the page drops that tab.
pub const STATE_EVENT: &str = "app-panel-state";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PanelState {
    pub apps: Vec<String>,
    pub active: Option<String>,
    /// Tabs whose window is in free mode (the others are locked to the dock).
    pub free: Vec<String>,
}

#[derive(Default)]
pub struct Registry {
    entries: Vec<Entry>,
    active: Option<String>,
}

impl Registry {
    /// Adds a hosted window and makes it active. An id that is already hosted is refused
    /// (returns false, nothing changes): one id never owns two windows.
    pub fn add(&mut self, entry: Entry) -> bool {
        if self.contains(&entry.id) {
            return false;
        }
        self.active = Some(entry.id.clone());
        self.entries.push(entry);
        true
    }

    pub fn contains(&self, id: &str) -> bool {
        self.entries.iter().any(|e| e.id == id)
    }

    pub fn activate(&mut self, id: &str) -> bool {
        if self.contains(id) {
            self.active = Some(id.to_owned());
            true
        } else {
            false
        }
    }

    pub fn active_id(&self) -> Option<&str> {
        self.active.as_deref()
    }

    pub fn hwnds(&self) -> Vec<isize> {
        self.entries.iter().map(|e| e.hwnd).collect()
    }

    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// Removes an entry; if it was active, the previous neighbour (else the next) becomes active.
    pub fn remove(&mut self, id: &str) -> Option<Entry> {
        let index = self.entries.iter().position(|e| e.id == id)?;
        let removed = self.entries.remove(index);
        if self.active.as_deref() == Some(id) {
            let next = index.checked_sub(1).or(if self.entries.is_empty() { None } else { Some(0) });
            self.active = next.and_then(|i| self.entries.get(i)).map(|e| e.id.clone());
        }
        Some(removed)
    }

    pub fn drain(&mut self) -> Vec<Entry> {
        self.active = None;
        std::mem::take(&mut self.entries)
    }

    /// Drops entries whose window no longer exists.
    /// Drops the entries whose window is gone and returns their ids.
    pub fn prune(&mut self, alive: impl Fn(isize) -> bool) -> Vec<String> {
        let gone: Vec<String> = self
            .entries
            .iter()
            .filter(|e| !alive(e.hwnd))
            .map(|e| e.id.clone())
            .collect();
        for id in &gone {
            self.remove(id);
        }
        gone
    }

    pub fn state(&self) -> PanelState {
        PanelState {
            apps: self.entries.iter().map(|e| e.id.clone()).collect(),
            active: self.active.clone(),
            free: self.entries.iter().filter(|e| e.free.is_some()).map(|e| e.id.clone()).collect(),
        }
    }

    /// Switches a tab to free mode at `rect` (relative to the dock box) or back to locked (None).
    pub fn set_free(&mut self, id: &str, rect: Option<PhysicalRect>) -> bool {
        match self.entries.iter_mut().find(|e| e.id == id) {
            Some(entry) => {
                entry.free = rect;
                true
            }
            None => false,
        }
    }

    /// Takes the rectangle the follow loop saw a free window moved to, and returns the tab's id.
    /// A tab that is locked by now (a mode change raced with the pass) stays locked.
    pub fn remember_free(&mut self, hwnd: isize, rect: PhysicalRect) -> Option<String> {
        let entry = self.entries.iter_mut().find(|e| e.hwnd == hwnd && e.free.is_some())?;
        entry.free = Some(rect);
        Some(entry.id.clone())
    }
}

/// Process-wide so that the exit paths and the panic hook can release windows too.
///
/// Lock rules (a browser window that does not answer must never freeze yerminal):
/// - `PANEL` is held for bookkeeping only, never across a call into a foreign window;
/// - the window calls of one pass run under `DRIVER` alone (see `run_pass`), which also keeps
///   passes from overlapping; order is always `DRIVER` then `PANEL`;
/// - exit paths wait for either lock with a time limit (`try_lock_for`).
#[cfg_attr(not(windows), allow(dead_code))]
struct Panel {
    registry: Registry,
    /// False while an HTML dialog or menu needs the area the native window covers.
    shown: bool,
    /// Latest dock box from the page (client relative, device pixels): the follow loop's target.
    dock: Option<PhysicalRect>,
    main: isize,
    scale: f64,
    /// Copy of what the last pass applied (the driver owns the original); readers use this one.
    applied: Applied,
    /// True while the follow thread runs (it stops when the last window is gone).
    following: bool,
    /// App data folder that holds the rescue file (see `app_panel_rescue`).
    rescue_dir: Option<PathBuf>,
    /// Number of the newest placement request applied (see `accept_place_seq`).
    place_seq: u64,
    /// A tab was clicked since the last pass (see `take_restore`).
    restore: bool,
    /// A window mode changed since the last pass: the active window is placed again.
    replace: bool,
    /// Tabs whose free rectangle the follow loop changed and that are not stored yet.
    free_dirty: Vec<String>,
}

#[cfg_attr(not(windows), allow(dead_code))]
static PANEL: Mutex<Panel> = Mutex::new(Panel {
    registry: Registry { entries: Vec::new(), active: None },
    shown: true,
    dock: None,
    main: 0,
    scale: 1.0,
    applied: Applied { hwnd: None, visible: false, rect: None, suspended: false, placed: None, fit: false },
    following: false,
    rescue_dir: None,
    place_seq: 0,
    restore: false,
    replace: false,
    free_dirty: Vec::new(),
});

/// Placement requests run on separate threads and can arrive out of order; only a request newer
/// than the last applied one counts (the page numbers them upward).
pub fn accept_place_seq(last: &mut u64, seq: u64) -> bool {
    if seq > *last {
        *last = seq;
        true
    } else {
        false
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn lock_panel() -> std::sync::MutexGuard<'static, Panel> {
    PANEL.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// State that only the window passes use; whoever holds this lock is the one thread allowed to
/// touch the hosted windows.
#[cfg_attr(not(windows), allow(dead_code))]
struct Driver {
    applied: Applied,
    /// Band above the page that the last placement clipped away (device pixels).
    band: i32,
    /// When the last placement happened (drift repairs are rate limited).
    placed_at: Option<std::time::Instant>,
    /// What the rescue file contains right now (rewritten only when it changes).
    rescue_last: Option<RescueFile>,
    /// The watchdog process was started.
    watchdog: bool,
    /// Windows found to keep their own aspect ratio: fitted again whenever their tab comes back.
    fitted: Vec<isize>,
    /// Pass counter; side toolbars of own apps are looked for again every so many passes.
    ticks: u32,
    /// Free rectangles the user gave a window during this pass (window, rectangle relative to the dock).
    remembered: Vec<(isize, PhysicalRect)>,
    /// The free window whose move/size loop ran on the last pass.
    dragging: Option<isize>,
}

#[cfg_attr(not(windows), allow(dead_code))]
static DRIVER: Mutex<Driver> = Mutex::new(Driver {
    applied: Applied { hwnd: None, visible: false, rect: None, suspended: false, placed: None, fit: false },
    band: 0,
    placed_at: None,
    rescue_last: None,
    watchdog: false,
    fitted: Vec::new(),
    ticks: 0,
    remembered: Vec::new(),
    dragging: None,
});

#[cfg_attr(not(windows), allow(dead_code))]
fn lock_driver() -> std::sync::MutexGuard<'static, Driver> {
    DRIVER.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// What a pass needs from the panel, copied under the lock so the window calls can run without it.
#[derive(Debug, Clone)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Inputs {
    main: isize,
    scale: f64,
    dock: Option<PhysicalRect>,
    shown: bool,
    active: Option<isize>,
    entries: Vec<Entry>,
    rescue_dir: Option<PathBuf>,
    restore: bool,
    replace: bool,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Inputs {
    fn capture(panel: &mut Panel) -> Inputs {
        let active = panel
            .registry
            .active_id()
            .and_then(|id| panel.registry.entries().iter().find(|e| e.id == id))
            .map(|e| e.hwnd);
        Inputs {
            main: panel.main,
            scale: panel.scale,
            dock: panel.dock,
            shown: panel.shown,
            active,
            entries: panel.registry.entries().to_vec(),
            rescue_dir: panel.rescue_dir.clone(),
            restore: take_restore(&mut panel.restore),
            replace: std::mem::take(&mut panel.replace),
        }
    }
}

/// One pass over the screen: copy the inputs (short `PANEL` lock), make the window calls with no
/// `PANEL` lock held, then publish what was applied (short lock again).
#[cfg_attr(not(windows), allow(dead_code))]
fn run_pass(exec: impl FnOnce(&Inputs, &mut Driver)) {
    let mut driver = lock_driver();
    let inputs = Inputs::capture(&mut lock_panel());
    exec(&inputs, &mut driver);
    let mut panel = lock_panel();
    panel.applied = driver.applied;
    for (hwnd, rect) in std::mem::take(&mut driver.remembered) {
        if let Some(id) = panel.registry.remember_free(hwnd, rect) {
            if !panel.free_dirty.contains(&id) {
                panel.free_dirty.push(id);
            }
        }
    }
}

/// The rescue file may be deleted only when the windows were given back and no earlier release was
/// abandoned (the exit path calls `release_all` twice; the second call finds nothing left to do).
#[cfg_attr(not(windows), allow(dead_code))]
fn rescue_file_may_go(finished: bool, abandoned_before: bool) -> bool {
    finished && !abandoned_before
}

/// `lock` with a time limit; `None` when somebody keeps it longer. Poisoning is ignored.
pub fn try_lock_for<T>(mutex: &'static Mutex<T>, limit: std::time::Duration) -> Option<std::sync::MutexGuard<'static, T>> {
    let deadline = std::time::Instant::now() + limit;
    loop {
        match mutex.try_lock() {
            Ok(guard) => return Some(guard),
            Err(std::sync::TryLockError::Poisoned(poisoned)) => return Some(poisoned.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) => {}
        }
        if std::time::Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Runs `work` on its own thread and waits at most `limit` for the result. A call that never
/// returns (a hung browser window) is abandoned instead of freezing the caller.
pub fn run_bounded<T: Send + 'static>(limit: std::time::Duration, work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    rx.recv_timeout(limit).ok()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command(async)]
pub fn app_panel_open(app: tauri::AppHandle, id: String, rect: DockRect) -> Result<PanelState, String> {
    // Registered ids only: the registry decides what is launched, never the page.
    let launch = app_panel_apps::resolve(&id, &app_panel_apps::load_for(&app)?)?;
    imp::open(&app, &id, launch, rect)
}

#[tauri::command(async)]
pub fn app_panel_activate(app: tauri::AppHandle, id: String, rect: DockRect) -> Result<PanelState, String> {
    imp::activate(&app, &id, rect)
}

#[tauri::command(async)]
pub fn app_panel_place(app: tauri::AppHandle, rect: DockRect, seq: u64) -> Result<(), String> {
    imp::place(&app, rect, seq)
}

#[tauri::command(async)]
pub fn app_panel_close(app: tauri::AppHandle, id: String, rect: DockRect) -> Result<PanelState, String> {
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
pub fn app_panel_set_mode(app: tauri::AppHandle, id: String, free: bool, rect: DockRect) -> Result<PanelState, String> {
    imp::set_mode(&app, &id, free, rect)
}

/// Hides or shows the hosted window (an HTML dialog or menu must not end up under it).
#[tauri::command(async)]
pub fn app_panel_set_visible(visible: bool) -> Result<(), String> {
    imp::set_visible(visible)
}

/// One still frame of the active hosted window (the visible part only), taken just before the
/// window is hidden for a dialog. Raw bytes (see `snapshot_bytes`); an error means "no image".
#[tauri::command(async)]
pub fn app_panel_snapshot() -> Result<tauri::ipc::Response, String> {
    imp::snapshot().map(tauri::ipc::Response::new)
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
    let Ok(url) = std::env::var("YERMINAL_APP_PANEL_DEBUG_OPEN") else { return };
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5));
        let rect = DockRect { x: 500.0, y: 150.0, width: 640.0, height: 420.0 };
        let result = imp::open_url(&app, "debug", &url, "Example Domain", app_panel_apps::WindowMode::default(), rect);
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

#[cfg(windows)]
mod imp {
    use super::*;
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Manager};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT, TRUE};
    use windows_sys::Win32::Graphics::Gdi::{
        CreateRectRgn, GetMonitorInfoW, GetWindowRgnBox, MonitorFromWindow, SetWindowRgn, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindow, GetWindowRect, GetWindowTextW,
        GetWindowLongPtrW, GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible, IsZoomed, MoveWindow, PostMessageW,
        SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, GW_OWNER, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SW_HIDE, SW_RESTORE, SW_SHOWNOACTIVATE, WM_CLOSE,
    };

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(hwnd: HWND, attr: u32, value: *const i32, size: u32) -> i32;
        fn DwmGetWindowAttribute(hwnd: HWND, attr: u32, value: *mut i32, size: u32) -> i32;
    }

    const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
    const DWMWA_BORDER_COLOR: u32 = 34;

    /// Backdrop values of windows we switched off, restored on release.
    static BACKDROPS: Mutex<Vec<(isize, i32)>> = Mutex::new(Vec::new());

    /// Switches the system backdrop and the window border off (remembering the original
    /// backdrop), re-checked on every placement because the program may set them again.
    fn flatten(hwnd: isize) {
        let h = hwnd_of(hwnd);
        let mut border = 0i32;
        let read = unsafe { DwmGetWindowAttribute(h, DWMWA_BORDER_COLOR, &mut border, 4) } == 0;
        if let Some(value) = border_change(read.then_some(border as u32)) {
            let value = value as i32;
            unsafe { DwmSetWindowAttribute(h, DWMWA_BORDER_COLOR, &value, 4) };
        }
        let mut current = -1i32;
        let hr = unsafe { DwmGetWindowAttribute(h, DWMWA_SYSTEMBACKDROP_TYPE, &mut current, 4) };
        if hr != 0 {
            return;
        }
        if let Some(value) = backdrop_change(current) {
            let mut saved = BACKDROPS.lock().unwrap_or_else(|p| p.into_inner());
            if !saved.iter().any(|(w, _)| *w == hwnd) {
                saved.push((hwnd, current));
            }
            drop(saved);
            unsafe { DwmSetWindowAttribute(h, DWMWA_SYSTEMBACKDROP_TYPE, &value, 4) };
        }
    }

    fn restore_backdrop(hwnd: isize) {
        let original = {
            let mut saved = BACKDROPS.lock().unwrap_or_else(|p| p.into_inner());
            saved.iter().position(|(w, _)| *w == hwnd).map(|i| saved.remove(i).1)
        };
        if let Some(value) = original {
            unsafe { DwmSetWindowAttribute(hwnd_of(hwnd), DWMWA_SYSTEMBACKDROP_TYPE, &value, 4) };
        }
    }

    fn hwnd_of(raw: isize) -> HWND {
        raw as HWND
    }

    fn window_exists(raw: isize) -> bool {
        unsafe { IsWindow(hwnd_of(raw)) != 0 }
    }

    fn class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 256];
        let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..len.max(0) as usize])
    }

    fn window_title(hwnd: HWND) -> String {
        let mut buf = [0u16; 512];
        let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..len.max(0) as usize])
    }

    /// Full path of the executable of a process; empty when it cannot be read.
    pub(super) fn process_image(pid: u32) -> String {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() {
                return String::new();
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut len);
            CloseHandle(process);
            if ok == 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buf[..len as usize])
        }
    }

    /// Enumeration state: the windows and the executable path of each process (looked up once per process).
    struct Collected {
        list: Vec<TopWindow>,
        images: std::collections::HashMap<u32, String>,
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> i32 {
        let found = &mut *(lparam as *mut Collected);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let class = class_name(hwnd);
        let exe = found.images.entry(pid).or_insert_with(|| process_image(pid)).clone();
        let list = &mut found.list;
        list.push(TopWindow {
            hwnd: hwnd as isize,
            pid,
            class,
            title: window_title(hwnd),
            visible: IsWindowVisible(hwnd) != 0,
            has_owner: !GetWindow(hwnd, GW_OWNER).is_null(),
            exe,
            style: GetWindowLongPtrW(hwnd, GWL_STYLE) as u32,
            ex_style: GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32,
        });
        TRUE
    }

    fn top_windows() -> Vec<TopWindow> {
        let mut found = Collected { list: Vec::new(), images: std::collections::HashMap::new() };
        unsafe {
            EnumWindows(Some(collect), &mut found as *mut Collected as LPARAM);
        }
        found.list
    }

    /// Parent process of every running process (a parent that started after its child is a reused
    /// process id and does not count). Taken only while an own app's window is being looked for.
    fn process_parents() -> std::collections::HashMap<u32, u32> {
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
        let Ok(mut system) = System::new() else { return Default::default() };
        system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        system
            .processes()
            .iter()
            .filter_map(|(pid, process)| {
                let parent = process.parent()?;
                let reused = system.process(parent).is_some_and(|p| p.start_time() > process.start_time());
                (!reused).then(|| (pid.as_u32(), parent.as_u32()))
            })
            .collect()
    }

    fn find_browser() -> Result<Browser, String> {
        let env = |name: &str| std::env::var(name).ok();
        let list = browser_candidates(
            env("ProgramFiles").as_deref(),
            env("ProgramFiles(x86)").as_deref(),
            env("LOCALAPPDATA").as_deref(),
        );
        pick_browser(&list, &|p| p.exists())
            .cloned()
            .ok_or_else(|| NO_BROWSER_MESSAGE.to_owned())
    }

    /// Remembers where the window was. Follow mode never reparents or restyles it.
    pub(super) fn capture(hwnd: isize) -> Saved {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        unsafe { GetWindowRect(hwnd_of(hwnd), &mut r) };
        Saved { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
    }

    /// Gives the window back to the desktop: no clip region, original geometry, visible.
    /// Does nothing when the window is already gone.
    pub(super) fn release(entry: &Entry) {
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
    pub(super) fn live_state(hwnd: isize) -> Option<Live> {
        let h = hwnd_of(hwnd);
        unsafe {
            let mut w = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            if GetWindowRect(h, &mut w) == 0 {
                return None;
            }
            let mut c = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            // 0 = error (no region), 1 = empty region, 2 and 3 = a region with a box.
            let clip = (GetWindowRgnBox(h, &mut c) > 0)
                .then_some(PhysicalRect { x: c.left, y: c.top, width: c.right - c.left, height: c.bottom - c.top });
            Some(Live {
                outer: PhysicalRect { x: w.left, y: w.top, width: w.right - w.left, height: w.bottom - w.top },
                clip,
                zoomed: IsZoomed(h) != 0,
            })
        }
    }

    /// True while the hosted window covers its monitor (the page went full screen).
    fn window_is_fullscreen(hwnd: isize, target: Option<PhysicalRect>, zoomed: bool) -> bool {
        let h = hwnd_of(hwnd);
        unsafe {
            let mut w = RECT { left: 0, top: 0, right: 0, bottom: 0 };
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
            let window = PhysicalRect { x: w.left, y: w.top, width: w.right - w.left, height: w.bottom - w.top };
            let monitor = PhysicalRect { x: m.left, y: m.top, width: m.right - m.left, height: m.bottom - m.top };
            is_fullscreen(window, monitor, target, zoomed)
        }
    }

    fn measure(hwnd: isize) -> Option<Insets> {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;
        let h = hwnd_of(hwnd);
        unsafe {
            let mut w = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            let mut c = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            let mut origin = POINT { x: 0, y: 0 };
            if GetWindowRect(h, &mut w) == 0 || GetClientRect(h, &mut c) == 0 || ClientToScreen(h, &mut origin) == 0 {
                return None;
            }
            let window = PhysicalRect { x: w.left, y: w.top, width: w.right - w.left, height: w.bottom - w.top };
            Some(measure_insets(window, (origin.x, origin.y), (c.right, c.bottom)))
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
    fn content_offset(hwnd: isize) -> Option<i32> {
        let h = hwnd_of(hwnd);
        let mut found: Option<HWND> = None;
        let mut w = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut c = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        unsafe {
            EnumChildWindows(h, Some(find_content), &mut found as *mut Option<HWND> as LPARAM);
            let content = found?;
            if GetWindowRect(h, &mut w) == 0 || GetWindowRect(content, &mut c) == 0 || c.bottom <= c.top {
                return None;
            }
        }
        Some(c.top - w.top)
    }

    /// Width and height of the client area (device pixels).
    fn client_size(hwnd: isize) -> Option<(i32, i32)> {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetClientRect;
        let mut c = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        (unsafe { GetClientRect(hwnd_of(hwnd), &mut c) } != 0).then_some((c.right, c.bottom))
    }

    /// Insets and the live height of the band cut away above what the dock shows (see
    /// `hosted_band`): an own app's frame type is detected from the live window (client
    /// rectangle, and the page widget when it is Chromium based); a browser `--app` window shows
    /// its caption, or in crop mode loses the caption band Chromium draws inside its client area.
    fn measure_frame(hwnd: isize, scale: f64, hosting: Hosting) -> (Insets, i32) {
        let insets = measure(hwnd).unwrap_or_default();
        if hosting == Hosting::Caption {
            return (insets, hosted_band(hosting, None, insets.top, scale, None));
        }
        let offset = content_offset(hwnd);
        if hosting == Hosting::Own {
            return (insets, hosted_band(hosting, offset, insets.top, scale, None));
        }
        let mut bands = BANDS.lock().unwrap_or_else(|p| p.into_inner());
        bands.retain(|b| window_exists(b.0));
        let known = bands.iter().find(|b| b.0 == hwnd).map(|b| (b.1, b.2));
        if let Some(band) = measured_band(offset, insets.top) {
            bands.retain(|b| b.0 != hwnd);
            bands.push((hwnd, band, scale));
        }
        (insets, hosted_band(hosting, offset, insets.top, scale, known))
    }

    /// Last band measured on each hosted browser window while its page widget existed:
    /// (window, band, scale it was measured at).
    static BANDS: Mutex<Vec<(isize, i32, f64)>> = Mutex::new(Vec::new());

    /// Leaves the maximised state without activating the window (`SW_RESTORE` would take the
    /// focus away from whatever the user is typing into). The restored size is set at the same time.
    pub(super) fn restore_without_focus(hwnd: isize, bounds: PhysicalRect) {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowPlacement, SetWindowPlacement, WINDOWPLACEMENT};
        let h = hwnd_of(hwnd);
        unsafe {
            let mut wp: WINDOWPLACEMENT = std::mem::zeroed();
            wp.length = std::mem::size_of::<WINDOWPLACEMENT>() as u32;
            if GetWindowPlacement(h, &mut wp) == 0 {
                ShowWindow(h, SW_RESTORE);
                return;
            }
            wp.rcNormalPosition = RECT { left: bounds.x, top: bounds.y, right: bounds.x + bounds.width, bottom: bounds.y + bounds.height };
            wp.showCmd = SW_SHOWNOACTIVATE as u32;
            SetWindowPlacement(h, &wp);
        }
    }

    /// Places the hosted window so that what it shows (page, or caption and page) covers `dock` exactly. The insets and the
    /// band above the page are read from the live window; if resizing changed them (an infobar
    /// can wrap at another width), the window is placed once more. Returns the band used.
    pub(super) fn place_window(hwnd: isize, dock: PhysicalRect, scale: f64, hosting: Hosting, fit: bool) -> (i32, Option<Placed>) {
        let h = hwnd_of(hwnd);
        flatten(hwnd);
        // A maximised window ignores MoveWindow (it snaps back to the monitor): leave that state first.
        if unsafe { IsZoomed(h) } != 0 {
            restore_without_focus(hwnd, dock);
        }
        let mut frame = measure_frame(hwnd, scale, hosting);
        // Fit mode: the ratio is the live one of the visible area, read once before the window is
        // moved (the window itself decides it; nothing is remembered per model).
        let aspect = if fit { client_size(hwnd).and_then(|(w, h)| aspect_of(w, h - frame.1)) } else { None };
        let target = aspect.map_or(dock, |a| fit_within(dock, a));
        let mut placed = hosted_frame(target, frame.0, frame.1);
        unsafe { MoveWindow(h, placed.0.x, placed.0.y, placed.0.width, placed.0.height, TRUE) };
        let after = measure_frame(hwnd, scale, hosting);
        if after != frame {
            frame = after;
            placed = hosted_frame(target, frame.0, frame.1);
            unsafe { MoveWindow(h, placed.0.x, placed.0.y, placed.0.width, placed.0.height, TRUE) };
        }
        let v = placed.1;
        unsafe {
            let region = CreateRectRgn(v.x, v.y, v.x + v.width, v.y + v.height);
            SetWindowRgn(h, region, TRUE);
        }
        // Read back what the window really looks like (Chromium may clamp the size), so a later
        // difference means somebody changed it and not that we asked for something unreachable.
        let placed = live_state(hwnd).map(|live| Placed { outer: live.outer, clip: live.clip.unwrap_or(v) });
        (frame.1, placed)
    }

    /// Free mode: puts the window's outer rectangle at `outer` (screen pixels) unless it is already
    /// there, and clips it to the part that lies over the dock box. Its frame and caption stay
    /// inside the region, so the user can move and resize it. Returns what was read back.
    pub(super) fn place_free(hwnd: isize, outer: PhysicalRect, dock: PhysicalRect, clip_only: bool) -> Option<Placed> {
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
        live_state(hwnd).map(|live| Placed { outer: live.outer, clip: live.clip.unwrap_or(v) })
    }

    /// True while the window's thread runs a move or size loop (the user drags its caption or an edge).
    fn in_move_size(hwnd: isize) -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, GUITHREADINFO, GUI_INMOVESIZE};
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

    fn main_window(app: &AppHandle) -> Result<(isize, f64), String> {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "Main window is missing".to_owned())?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let scale = window.scale_factor().map_err(|e| e.to_string())?;
        Ok((hwnd, scale))
    }

    fn client_origin(main: isize) -> Option<(i32, i32)> {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
        let mut origin = POINT { x: 0, y: 0 };
        (unsafe { ClientToScreen(hwnd_of(main), &mut origin) } != 0).then_some((origin.x, origin.y))
    }

    /// Brings the screen in line with the panel state (see `run_pass`; runs under the driver lock
    /// only, never under the panel lock). The hosted window stays a top-level window with no owner
    /// or parent; it is moved onto the dock box in screen pixels and the main window is kept
    /// directly below it.
    fn execute(i: &Inputs, d: &mut Driver) {
        if !window_exists(i.main) {
            return;
        }
        let Some(origin) = client_origin(i.main) else { return };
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
        let free = active.and_then(|hwnd| i.entries.iter().find(|e| e.hwnd == hwnd)).and_then(|e| e.free);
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
            fullscreen: active.is_some_and(|hwnd| window_is_fullscreen(hwnd, screen, live.is_some_and(|l| l.zoomed))),
            live,
            fitted: active.is_some_and(|hwnd| d.fitted.contains(&hwnd)),
            restore: i.restore,
            free,
            moving,
            drag_ended: moving_before && !moving,
        };
        let mut plan = plan_follow(&forget_for_replace(d.applied, i.replace), &wanted);
        // A repair that only came from drift is rate limited: a window that keeps changing itself
        // right after each placement must not be moved every tick. A free window is never fought
        // (it is only re-clipped or kept inside the dock), so its clip follows a drag at once.
        let repair_only = plan.place.is_some() && plan.free.is_none() && d.applied.hwnd == active && d.applied.rect == screen;
        if repair_only && d.placed_at.is_some_and(|at| at.elapsed() < Duration::from_millis(DRIFT_REPAIR_MIN_MS)) {
            plan.place = None;
        }
        // Page content can move inside the window after it was placed (the first draw, an infobar
        // appearing or going away): re-place at the same box when the measured band changed.
        if let (Some(hwnd), None, false, true, false, None) =
            (active, plan.place, plan.hide, d.applied.visible, wanted.fullscreen, free)
        {
            if d.applied.hwnd == active && d.applied.rect.is_some() && !wanted.app_minimized {
                flatten(hwnd);
                let hosting = i.entries.iter().find(|e| e.hwnd == hwnd).map_or(Hosting::Crop, Entry::hosting);
                if measure_frame(hwnd, i.scale, hosting).1 != d.band {
                    plan.place = d.applied.rect;
                    plan.fit = d.applied.fit;
                }
            }
        }
        let scale = i.scale;
        let hosting = i.entries.iter().find(|e| Some(e.hwnd) == active).map_or(Hosting::Crop, Entry::hosting);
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
        if let (Some(hwnd), true) = (active, plan.show) {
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
                        SetWindowPos(h, after.map_or(std::ptr::null_mut(), hwnd_of), 0, 0, 0, 0, FLAGS);
                    }
                }
            }
        }
        d.applied = if plan.forget_placement {
            Applied { rect: None, placed: None, ..d.applied }
        } else if plan.hide {
            Applied { hwnd: active, visible: false, rect: None, suspended: false, placed: None, fit: kept_fit }
        } else if wanted.fullscreen && visible {
            // The next placement happens when the window is back to normal size.
            Applied { hwnd: active, visible, rect: None, suspended: true, placed: None, fit: kept_fit }
        } else {
            Applied {
                hwnd: active,
                visible,
                rect: if plan.place.is_some() { plan.place } else { d.applied.rect },
                suspended: false,
                placed,
                fit: if plan.place.is_some() { plan.fit } else { kept_fit },
            }
        };
        d.fitted.retain(|h| i.entries.iter().any(|e| e.hwnd == *h));
        if let (true, Some(hwnd)) = (d.applied.fit, d.applied.hwnd) {
            if !d.fitted.contains(&hwnd) {
                d.fitted.push(hwnd);
            }
        }
        let owners: Vec<isize> = i.entries.iter().filter(|e| e.custom).map(|e| e.hwnd).collect();
        if !owners.is_empty() {
            d.ticks = d.ticks.wrapping_add(1);
            hide_side_tools(&owners, plan.place.is_some() || plan.show || d.ticks % TOOL_LOOK_EVERY == 0);
        }
        sync_rescue(i, d);
    }

    /// Side toolbars are looked for at every placement and about once a second (25 passes of 40 ms):
    /// a program can create its toolbar after its main window.
    const TOOL_LOOK_EVERY: u32 = 25;

    /// Side toolbars hidden while their owner is hosted: (owner, toolbar, outer rectangle when hidden).
    static TOOLS: Mutex<Vec<(isize, isize, PhysicalRect)>> = Mutex::new(Vec::new());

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

    fn owned_windows() -> Vec<OwnedWindow> {
        let mut found: Vec<OwnedWindow> = Vec::new();
        unsafe { EnumWindows(Some(collect_owned), &mut found as *mut Vec<OwnedWindow> as LPARAM) };
        found
    }

    /// Hides the side toolbars of hosted own apps (see `side_tools`): new ones are looked for when
    /// `discover` is set, known ones are hidden again whenever their program shows them.
    fn hide_side_tools(owners: &[isize], discover: bool) {
        let all = if discover { owned_windows() } else { Vec::new() };
        let mut tools = TOOLS.lock().unwrap_or_else(|p| p.into_inner());
        tools.retain(|t| window_exists(t.1));
        if discover {
            for &owner in owners {
                let mut known: Vec<isize> = tools.iter().filter(|t| t.0 == owner).map(|t| t.1).collect();
                let before = known.len();
                remember_tools(&mut known, &side_tools(owner, &all));
                for &tool in &known[before..] {
                    if let Some(live) = live_state(tool) {
                        tools.push((owner, tool, live.outer));
                    }
                }
            }
        }
        let hide: Vec<isize> = tools.iter().filter(|t| owners.contains(&t.0)).map(|t| t.1).collect();
        drop(tools);
        for tool in hide {
            if unsafe { IsWindowVisible(hwnd_of(tool)) } != 0 {
                unsafe { ShowWindow(hwnd_of(tool), SW_HIDE) };
            }
        }
    }

    /// Shows the side toolbars of `owner` again (its program docks them back to its window). The
    /// wait for the list is bounded: this also runs from the panic hook.
    fn restore_side_tools(owner: isize) {
        let Some(mut tools) = try_lock_for(&TOOLS, Duration::from_millis(200)) else { return };
        let mine: Vec<isize> = tools.iter().filter(|t| t.0 == owner).map(|t| t.1).collect();
        tools.retain(|t| t.0 != owner);
        drop(tools);
        for tool in mine.into_iter().filter(|t| window_exists(*t)) {
            unsafe { ShowWindow(hwnd_of(tool), SW_SHOWNOACTIVATE) };
        }
    }

    /// True when the window's owner does not process messages: a call into it would block.
    fn is_hung(raw: isize) -> bool {
        unsafe { IsHungAppWindow(hwnd_of(raw)) != 0 }
    }

    /// One pass over the screen, for the commands and the follow loop.
    fn apply_now() {
        run_pass(execute);
    }

    /// Writes the rescue file when what it must contain changed, and starts the watchdog the
    /// first time. Cheap when nothing changed (in-memory comparison only).
    fn sync_rescue(i: &Inputs, d: &mut Driver) {
        let Some(dir) = i.rescue_dir.clone() else { return };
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
                    backdrop: backdrops.iter().find(|(w, _)| *w == e.hwnd).map(|(_, v)| *v),
                    hidden: !(d.applied.visible && d.applied.hwnd == Some(e.hwnd)),
                }
            })
            .collect();
        // Hidden side toolbars come after their owners, so a rescue shows them once the owner is back.
        windows.extend(tools.iter().filter(|t| i.entries.iter().any(|e| e.hwnd == t.0)).map(|&(_, tool, r)| {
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
        }));
        let file = RescueFile { owner_pid: std::process::id(), owner_started: app_panel_rescue::own_start_time(), windows };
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

    /// Same executable in watchdog mode: no window, no Tauri, only waits for this process to end.
    fn spawn_watchdog(path: &Path) -> bool {
        use std::os::windows::process::CommandExt;
        use std::process::Stdio;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let Ok(exe) = std::env::current_exe() else { return false };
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
    fn remember_rescue_dir(panel: &mut Panel, app: &AppHandle) {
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
    fn ensure_follower(panel: &mut Panel, app: &AppHandle) {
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
    fn store_moved_rects(app: &AppHandle) {
        let ids = std::mem::take(&mut lock_panel().free_dirty);
        if !ids.is_empty() {
            // A preference only: the window keeps working when it cannot be written.
            let _ = app_panel_apps::store_window_modes(app, &ids, current_mode);
        }
    }

    /// The mode of an open tab right now (None: not open). Asked under the store lock, so a write
    /// always stores the latest mode; the order is always store lock, then panel lock.
    fn current_mode(id: &str) -> Option<Option<app_panel_apps::FreeRect>> {
        lock_panel().registry.entries().iter().find(|e| e.id == id).map(|e| e.free.map(Into::into))
    }

    /// Launches the app and waits for the window that appears because of it. Windows that existed
    /// before the launch (the user's own) are never taken; if none appears, the user is told.
    fn obtain_window(url: &str, hint: &str) -> Result<isize, String> {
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
            if let Some(found) = pick_new_window(&before, &top_windows(), CHROMIUM_WINDOW_CLASS, hint, &browser.exe.to_string_lossy()) {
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
    pub(super) fn obtain_own_window(exe: &Path, args: &[String]) -> Result<isize, String> {
        use std::process::Stdio;
        let before: Vec<isize> = top_windows().iter().map(|w| w.hwnd).collect();
        let mut command = Command::new(exe);
        command.args(args);
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Some(dir) = exe.parent() {
            command.current_dir(dir);
        }
        let child = command.spawn().map_err(|e| format!("Cannot start the app: {e}"))?;
        let launched = child.id();
        let exe_text = exe.to_string_lossy().into_owned();
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let windows = top_windows();
            // The process table is read at most once per round, and only when a new window of an
            // unknown program needs to be checked against the process tree.
            let mut parents: Option<std::collections::HashMap<u32, u32>> = None;
            let mut in_tree = |pid: u32| {
                let map = parents.get_or_insert_with(process_parents);
                descends_from(pid, launched, &|p| map.get(&p).copied())
            };
            if let Some(found) = pick_custom_window(&before, &windows, &exe_text, &mut in_tree) {
                return Ok(found);
            }
            if Instant::now() >= deadline {
                return Err(NO_OWN_WINDOW_MESSAGE.to_owned());
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    /// Held for the whole of an open (launch and wait for the window).
    static OPEN_LOCK: Mutex<()> = Mutex::new(());

    pub fn open(app: &AppHandle, id: &str, launch: Launch, rect: DockRect) -> Result<PanelState, String> {
        match launch {
            Launch::Browser(ready) => open_url(app, id, ready.url, ready.title_hint, ready.mode, rect),
            Launch::Custom(own) => {
                // The stored path is checked again: the file may have gone or been replaced since it was saved.
                let exe = app_panel_apps::revalidate(&own.exe_path)?;
                let args = app_panel_apps::split_args(&own.args);
                open_with(app, id, true, app_panel_apps::WindowMode::default(), rect, || obtain_own_window(&exe, &args))
            }
        }
    }

    /// Opens a site as a browser `--app` window (the url comes from the catalog; debug builds use it directly).
    pub fn open_url(app: &AppHandle, id: &str, url: &str, hint: &str, mode: app_panel_apps::WindowMode, rect: DockRect) -> Result<PanelState, String> {
        open_with(app, id, false, mode, rect, || obtain_window(url, hint))
    }

    fn open_with(app: &AppHandle, id: &str, custom: bool, mode: app_panel_apps::WindowMode, rect: DockRect, obtain: impl FnOnce() -> Result<isize, String>) -> Result<PanelState, String> {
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
            if !panel.registry.add(Entry { id: id.to_owned(), hwnd, saved, custom, mode, free }) {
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

    pub fn set_mode(app: &AppHandle, id: &str, free: bool, rect: DockRect) -> Result<PanelState, String> {
        let (main, scale) = main_window(app)?;
        let dock = round_rect(rect);
        let origin = client_origin(main).unwrap_or((0, 0));
        {
            let mut panel = lock_panel();
            (panel.main, panel.scale, panel.dock) = (main, scale, Some(dock));
            let entry = panel.registry.entries().iter().find(|e| e.id == id).cloned().ok_or("This app is not open")?;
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
    fn close_entries(entries: &[Entry]) {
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
    const PW_RENDERFULLCONTENT: u32 = 2;

    /// Renders the whole window into a top-down BGRA buffer (alpha forced opaque).
    fn print_window(hwnd: isize, width: i32, height: i32) -> Option<Vec<u8>> {
        use windows_sys::Win32::Graphics::Gdi::{
            CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject,
            BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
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
                    let rows = GetDIBits(dc, bitmap, 0, height as u32, buf.as_mut_ptr() as *mut _, &mut info, DIB_RGB_COLORS);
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
        let (hwnd, clip) = {
            let panel = lock_panel();
            let active = panel
                .registry
                .active_id()
                .and_then(|id| panel.registry.entries().iter().find(|e| e.id == id))
                .map(|e| e.hwnd);
            match (active, panel.applied.visible, panel.applied.placed, panel.applied.suspended) {
                (Some(hwnd), true, Some(placed), false) => (hwnd, placed.clip),
                _ => return Err("No visible hosted window to capture".to_owned()),
            }
        };
        let live = live_state(hwnd).ok_or("Hosted window is gone")?;
        let full = print_window(hwnd, live.outer.width, live.outer.height).ok_or("Capture failed")?;
        let (w, h, pixels) = crop_bgra(&full, live.outer.width, live.outer.height, clip).ok_or("Nothing to capture")?;
        if looks_blank(&pixels) {
            return Err("Capture was blank".to_owned());
        }
        #[cfg(debug_assertions)]
        if std::env::var_os("YERMINAL_APP_PANEL_SNAPSHOT_LOG").is_some() {
            eprintln!("[app-panel snapshot] {w}x{h} {} bytes in {:?}", pixels.len(), started.elapsed());
        }
        Ok(snapshot_bytes(w as u32, h as u32, &pixels))
    }

    pub fn set_visible(visible: bool) -> Result<(), String> {
        lock_panel().shown = visible;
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
    const EXIT_WAIT: Duration = Duration::from_millis(2000);

    /// A release gave up waiting for a hung window: the rescue file must stay for the watchdog.
    static RELEASE_ABANDONED: AtomicBool = AtomicBool::new(false);

    pub fn release_all(non_blocking: bool) {
        let limit = if non_blocking { Duration::ZERO } else { EXIT_WAIT };
        // The driver lock keeps a pass from placing a window again while it is given back; a pass
        // stuck on a hung window must not hold the exit, so the wait is bounded.
        let mut driver = try_lock_for(&DRIVER, limit);
        let Some(mut panel) = try_lock_for(&PANEL, limit) else { return };
        panel.applied = Applied::default();
        let rescue_path = panel.rescue_dir.clone().map(|d| d.join(app_panel_rescue::rescue_file_name(std::process::id())));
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
        let abandoned_before = if finished { RELEASE_ABANDONED.load(Ordering::SeqCst) } else { RELEASE_ABANDONED.swap(true, Ordering::SeqCst) };
        if rescue_file_may_go(finished, abandoned_before) {
            if let Some(path) = rescue_path {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    use tauri::AppHandle;

    const UNSUPPORTED: &str = "App panel is available on Windows only";

    pub fn open(_app: &AppHandle, _id: &str, _launch: Launch, _rect: DockRect) -> Result<PanelState, String> {
        Err(UNSUPPORTED.to_owned())
    }

    #[cfg(debug_assertions)]
    pub fn open_url(_app: &AppHandle, _id: &str, _url: &str, _hint: &str, _mode: app_panel_apps::WindowMode, _rect: DockRect) -> Result<PanelState, String> {
        Err(UNSUPPORTED.to_owned())
    }

    pub fn activate(_app: &AppHandle, _id: &str, _rect: DockRect) -> Result<PanelState, String> {
        Err(UNSUPPORTED.to_owned())
    }

    pub fn place(_app: &AppHandle, _rect: DockRect, _seq: u64) -> Result<(), String> {
        Ok(())
    }

    pub fn close(_app: &AppHandle, _id: &str, _rect: DockRect) -> Result<PanelState, String> {
        Ok(PanelState { apps: Vec::new(), active: None, free: Vec::new() })
    }

    pub fn close_all() -> PanelState {
        PanelState { apps: Vec::new(), active: None, free: Vec::new() }
    }

    pub fn set_visible(_visible: bool) -> Result<(), String> {
        Ok(())
    }

    pub fn set_mode(_app: &AppHandle, _id: &str, _free: bool, _rect: DockRect) -> Result<PanelState, String> {
        Err(UNSUPPORTED.to_owned())
    }

    pub fn snapshot() -> Result<Vec<u8>, String> {
        Err(UNSUPPORTED.to_owned())
    }

    pub fn state() -> PanelState {
        PanelState { apps: Vec::new(), active: None, free: Vec::new() }
    }

    pub fn rescue_orphans(_app: &AppHandle) {}

    pub fn release_all(_non_blocking: bool) {}
}

#[cfg(test)]
#[path = "app_panel_tests.rs"]
mod tests;
