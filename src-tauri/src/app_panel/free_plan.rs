use super::*;

/// Where `place_free` moves a free window: to `target` when it is not there, never during a drag
/// (`clip_only`), whatever the window looks like when it is read again.
pub fn free_move(
    clip_only: bool,
    live: Option<PhysicalRect>,
    target: PhysicalRect,
) -> Option<PhysicalRect> {
    (!clip_only && live != Some(target)).then_some(target)
}

/// A free window's rectangle relative to the dock box, kept inside a dock box of `width` x
/// `height`: shrunk to the box when larger, then moved in until no edge sticks out.
pub fn clamp_free(rel: PhysicalRect, width: i32, height: i32) -> PhysicalRect {
    let w = rel.width.min(width).max(1);
    let h = rel.height.min(height).max(1);
    PhysicalRect {
        x: rel.x.clamp(0, (width - w).max(0)),
        y: rel.y.clamp(0, (height - h).max(0)),
        width: w,
        height: h,
    }
}

/// Clip box of a free window: its own rectangle intersected with the dock box, relative to the
/// window (empty when they do not overlap). Both in screen pixels.
pub fn free_clip(outer: PhysicalRect, dock: PhysicalRect) -> PhysicalRect {
    let left = outer.x.max(dock.x);
    let top = outer.y.max(dock.y);
    let right = (outer.x + outer.width).min(dock.x + dock.width);
    let bottom = (outer.y + outer.height).min(dock.y + dock.height);
    if right <= left || bottom <= top {
        return PhysicalRect {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
        };
    }
    PhysicalRect {
        x: left - outer.x,
        y: top - outer.y,
        width: right - left,
        height: bottom - top,
    }
}

/// First rectangle of a window switched to free mode: where it is now (`outer`, screen pixels),
/// clamped to the dock box; the whole dock box when it was not placed yet.
pub fn start_free_rect(outer: Option<PhysicalRect>, screen: PhysicalRect) -> PhysicalRect {
    let rel = outer.map_or(
        PhysicalRect {
            x: 0,
            y: 0,
            ..screen
        },
        |o| PhysicalRect {
            x: o.x - screen.x,
            y: o.y - screen.y,
            ..o
        },
    );
    clamp_free(rel, screen.width, screen.height)
}

/// A mode change asks for one new placement: forgetting the box the window was placed on makes
/// the next pass place it again (fill in locked mode, its own rectangle in free mode).
pub fn forget_for_replace(applied: Applied, replace: bool) -> Applied {
    if replace {
        Applied {
            rect: None,
            ..applied
        }
    } else {
        applied
    }
}

/// Screen rectangle of a free window: its rectangle relative to the dock, clamped into the dock.
pub(crate) fn free_target(rel: PhysicalRect, screen: PhysicalRect) -> (PhysicalRect, PhysicalRect) {
    let kept = clamp_free(rel, screen.width, screen.height);
    (
        kept,
        PhysicalRect {
            x: screen.x + kept.x,
            y: screen.y + kept.y,
            ..kept
        },
    )
}

/// The follow plan of a free window that is shown, not minimised and not full screen. Placement
/// happens on a new or changed dock box (the stored rectangle, clamped into it, so the offset
/// to the dock is kept), and when the user moved or resized the window: it stays where the user
/// left it, only pushed back inside the dock box, and that rectangle is remembered. While the user
/// drags, only the clip region follows the window. A window that stays where it was placed
/// costs nothing, even when it refused the size it was asked for.
pub(crate) fn plan_free(
    applied: &Applied,
    wanted: &Wanted,
    screen: PhysicalRect,
    rel: PhysicalRect,
    switched: bool,
) -> Plan {
    let base = Plan {
        hide_others: switched,
        show: switched || !applied.visible,
        ..Plan::default()
    };
    // A drag in progress is never answered by a move, not even when the dock moved: the window is
    // only clipped where it is right now.
    if wanted.moving && !switched && applied.visible && !applied.suspended {
        let Some(live) = wanted.live else { return base };
        let clipped =
            live.clip == Some(free_clip(live.outer, screen)) && applied.rect == Some(screen);
        return if clipped {
            base
        } else {
            Plan {
                place: Some(screen),
                free: Some(live.outer),
                clip_only: true,
                ..base
            }
        };
    }
    let fresh = switched || !applied.visible || applied.suspended || applied.rect != Some(screen);
    if fresh {
        return Plan {
            place: Some(screen),
            free: Some(free_target(rel, screen).1),
            ..base
        };
    }
    // Nothing to compare with (the window could not be read): leave it as it is.
    let (Some(placed), Some(live)) = (applied.placed, wanted.live) else {
        return base;
    };
    if live.zoomed {
        return Plan {
            place: Some(screen),
            free: Some(free_target(rel, screen).1),
            ..base
        };
    }
    let settled = live.outer == placed.outer && live.clip == Some(placed.clip);
    if wanted.drag_ended {
        // The user left the window here: it stays, pushed back inside the dock, and is remembered.
        let live_rel = PhysicalRect {
            x: live.outer.x - screen.x,
            y: live.outer.y - screen.y,
            ..live.outer
        };
        let (kept, outer) = free_target(live_rel, screen);
        let remember = (kept != free_target(rel, screen).0).then_some(kept);
        if remember.is_none() && settled {
            return base;
        }
        return Plan {
            place: Some(screen),
            free: Some(outer),
            remember,
            ..base
        };
    }
    // The window changed on its own (a minimum size, a DPI change): asked once more for the
    // user's rectangle, never stored. What it answers is read back, so this does not loop.
    if settled {
        return base;
    }
    Plan {
        place: Some(screen),
        free: Some(free_target(rel, screen).1),
        ..base
    }
}
