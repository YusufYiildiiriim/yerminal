use super::*;

/// Dock box (relative to the main client area) in screen pixels.
pub fn to_screen(dock: PhysicalRect, client_origin: (i32, i32)) -> PhysicalRect {
    PhysicalRect {
        x: dock.x + client_origin.0,
        y: dock.y + client_origin.1,
        ..dock
    }
}

/// Width and height of a window's visible area as a ratio; None when either is not positive.
pub fn aspect_of(width: i32, height: i32) -> Option<f64> {
    (width > 0 && height > 0).then(|| width as f64 / height as f64)
}

/// Ratios outside this range are measurement errors, not windows.
pub(crate) const ASPECT_LIMITS: std::ops::RangeInclusive<f64> = 1e-6..=1e6;

/// The largest rectangle with the given width/height ratio that fits inside `content`, centred
/// in it (an odd leftover pixel goes to the right and bottom). A window that keeps its own aspect
/// ratio (an Android emulator) is placed there instead of being forced to fill the whole box, which
/// it would answer by resizing itself. A missing or absurd ratio, or an empty box, returns the box.
pub fn fit_within(content: PhysicalRect, aspect: f64) -> PhysicalRect {
    if content.width <= 0
        || content.height <= 0
        || !aspect.is_finite()
        || !ASPECT_LIMITS.contains(&aspect)
    {
        return content;
    }
    let by_height = (content.height as f64 * aspect).round() as i32;
    let (width, height) = if by_height <= content.width {
        (by_height.max(1), content.height)
    } else {
        (
            content.width,
            ((content.width as f64 / aspect).round() as i32).clamp(1, content.height),
        )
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
    live.width <= asked.width
        && live.height <= asked.height
        && (live.width < asked.width || live.height < asked.height)
}

/// Pixels of difference in a fitted window's size that are rounding by the window itself, not a change.
pub(crate) const FIT_SLACK: i32 = 2;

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
    /// The window was shown again a moment ago after yerminal had hidden it: a size it still
    /// changes on its own is a late resize from that hide, not a sign it keeps its aspect ratio.
    pub settling: bool,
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

/// Tolerance for Chromium's invisible frame bands and rounding.
pub(crate) const FULLSCREEN_SLACK: i32 = 16;

/// True when `window` (outer rectangle, screen pixels) covers its whole `monitor`, which means
/// the page went full screen (a video's full screen button). `target` is the dock box the window
/// was asked to sit on: a dock that is itself monitor-sized never counts as full screen. A maximised
/// window (`zoomed`) overshoots the monitor just like a full screen one but is not: Chromium leaves
/// maximised state before it goes full screen.
pub fn is_fullscreen(
    window: PhysicalRect,
    monitor: PhysicalRect,
    target: Option<PhysicalRect>,
    zoomed: bool,
) -> bool {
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
    let visible =
        wanted.shown && !wanted.main_minimized && wanted.hwnd.is_some() && wanted.screen.is_some();
    let switched = applied.hwnd != wanted.hwnd;
    if !visible {
        return Plan {
            hide: applied.visible || switched,
            ..Plan::default()
        };
    }
    if wanted.app_minimized {
        if !switched && !wanted.restore && applied.visible {
            // The user minimised it while it was shown (its caption button): nothing to repair,
            // and it is not fought back. It is placed again once it returns.
            return Plan {
                forget_placement: true,
                ..Plan::default()
            };
        }
        // Its tab was clicked or switched to, or yerminal had hidden it (Win+D / Win+M minimised
        // it with the main window): no blank tab, the window comes back onto the box.
        // A free window comes back at its own rectangle.
        let free = wanted
            .free
            .zip(wanted.screen)
            .map(|(rel, screen)| free_target(rel, screen).1);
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
        return Plan {
            hide_others: switched,
            show: switched || !applied.visible,
            suspend: !already,
            ..Plan::default()
        };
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
    // Right after yerminal showed it again it is only catching up with that hide: no fit then.
    let resists = drifted
        && !wanted.settling
        && match (applied.placed, wanted.live) {
            (Some(placed), Some(live)) => !live.zoomed && resisted(placed.outer, live.outer),
            _ => false,
        };
    let place = if switched || drifted || applied.rect != wanted.screen {
        wanted.screen
    } else {
        None
    };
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
