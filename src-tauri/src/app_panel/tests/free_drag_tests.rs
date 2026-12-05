use super::*;

#[test]
pub(crate) fn while_the_user_drags_only_the_clip_follows_the_window() {
    let outer = rect(1020, 130, 300, 400);
    let out = rect(1300, 130, 300, 400);
    // The region is still the old one: re-clip at the live rectangle, never move it under the mouse.
    let stale = Live {
        outer: out,
        clip: Some(free_clip(outer, DOCK)),
        zoomed: false,
    };
    let dragging = Wanted {
        moving: true,
        ..free_wanted(DOCK, FREE, Some(stale))
    };
    let plan = plan_follow(&free_settled(DOCK, outer), &dragging);
    assert!(plan.clip_only, "a drag is never answered by a move");
    assert_eq!(plan.remember, None);
    // The region already matches: nothing to do until the drag ends.
    let clipped = Wanted {
        moving: true,
        ..free_wanted(DOCK, FREE, Some(live_free(out, DOCK)))
    };
    assert_eq!(
        plan_follow(&free_settled(DOCK, outer), &clipped),
        Plan::default()
    );
}

#[test]
pub(crate) fn a_dock_that_moves_during_a_drag_still_only_re_clips_the_window() {
    let outer = rect(1020, 130, 300, 400);
    let moved = rect(1050, 100, 400, 700);
    let dragging = Wanted {
        moving: true,
        ..free_wanted(moved, FREE, Some(live_free(outer, DOCK)))
    };
    let plan = plan_follow(&free_settled(DOCK, outer), &dragging);
    assert_eq!(plan.place, Some(moved));
    assert!(plan.clip_only);
    assert_eq!(plan.remember, None);
}

#[test]
pub(crate) fn a_clip_only_placement_never_moves_the_window_even_when_it_moved_since_the_plan() {
    // The plan was made from the rectangle read at the start of the pass; the mouse moved the
    // window on since then. Re-reading it must not lead to a move back to the stale rectangle.
    let planned = rect(1300, 130, 300, 400);
    let now = rect(1320, 140, 300, 400);
    assert_eq!(free_move(true, Some(now), planned), None);
    assert_eq!(free_move(true, None, planned), None);
    // Outside a drag the window is moved when it is not where it must be, and left alone when it is.
    assert_eq!(free_move(false, Some(now), planned), Some(planned));
    assert_eq!(free_move(false, Some(planned), planned), None);
    assert_eq!(free_move(false, None, planned), Some(planned));
}

#[test]
pub(crate) fn a_drag_that_ended_after_live_re_clips_is_still_remembered() {
    // During the drag the window was re-clipped where it was, so what was read back is the live
    // rectangle; the change against the stored rectangle still counts once the drag ends.
    let dropped = rect(1050, 200, 300, 400);
    let ended = Wanted {
        drag_ended: true,
        ..free_wanted(DOCK, FREE, Some(live_free(dropped, DOCK)))
    };
    let plan = plan_follow(&free_settled(DOCK, dropped), &ended);
    assert_eq!(plan.remember, Some(rect(50, 100, 300, 400)));
}

#[test]
pub(crate) fn a_window_that_changes_its_own_size_without_a_drag_is_never_remembered() {
    // A minimum size, or a DPI change, resized the window: the user's rectangle stays stored and
    // the window is asked once more for it.
    let outer = rect(1020, 130, 300, 400);
    let grown = rect(1020, 130, 375, 500);
    let plan = plan_follow(
        &free_settled(DOCK, outer),
        &free_wanted(DOCK, FREE, Some(live_free(grown, DOCK))),
    );
    assert_eq!(plan.remember, None);
    assert_eq!(plan.free, Some(outer));
    // It answered with its own size again: what was read back is accepted, no loop and no store.
    let plan = plan_follow(
        &free_settled(DOCK, grown),
        &free_wanted(DOCK, FREE, Some(live_free(grown, DOCK))),
    );
    assert_eq!(plan, Plan::default());
}

#[test]
pub(crate) fn a_free_window_that_refuses_to_shrink_is_not_placed_again_and_again() {
    // The dock is narrower than the window's minimum width: the window answered 400 with 500.
    let stored = rect(0, 30, 400, 400);
    let refused = rect(1000, 130, 500, 400);
    let plan = plan_follow(
        &free_settled(DOCK, refused),
        &free_wanted(DOCK, stored, Some(live_free(refused, DOCK))),
    );
    assert_eq!(plan, Plan::default());
}

#[test]
pub(crate) fn a_maximised_free_window_goes_back_to_its_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let maximised = Live {
        outer: rect(-8, -8, 1936, 1096),
        clip: None,
        zoomed: true,
    };
    let plan = plan_follow(
        &free_settled(DOCK, outer),
        &free_wanted(DOCK, FREE, Some(maximised)),
    );
    assert_eq!(plan.free, Some(outer));
    assert_eq!(plan.remember, None);
}

#[test]
pub(crate) fn a_free_window_still_suspends_for_full_screen_and_hides_with_the_tab() {
    let outer = rect(1020, 130, 300, 400);
    let full = Wanted {
        fullscreen: true,
        ..free_wanted(
            DOCK,
            FREE,
            Some(Live {
                outer: MONITOR,
                clip: None,
                zoomed: false,
            }),
        )
    };
    let plan = plan_follow(&free_settled(DOCK, outer), &full);
    assert!(plan.suspend);
    assert_eq!((plan.place, plan.free), (None, None));
    let hidden = Wanted {
        shown: false,
        ..free_wanted(DOCK, FREE, Some(live_free(outer, DOCK)))
    };
    assert!(plan_follow(&free_settled(DOCK, outer), &hidden).hide);
}

#[test]
pub(crate) fn a_minimised_free_window_comes_back_at_its_own_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: None,
        zoomed: false,
    };
    let after_minimise = Applied {
        rect: None,
        placed: None,
        ..free_settled(DOCK, outer)
    };
    let wanted = Wanted {
        app_minimized: true,
        restore: true,
        ..free_wanted(DOCK, FREE, Some(gone))
    };
    let plan = plan_follow(&after_minimise, &wanted);
    assert!(plan.restore);
    assert_eq!((plan.place, plan.free), (Some(DOCK), Some(outer)));
}

#[test]
pub(crate) fn free_mode_never_fits_and_locked_mode_never_gets_a_free_target() {
    let outer = rect(1020, 130, 300, 400);
    let fitted = Applied {
        fit: true,
        rect: None,
        ..free_settled(DOCK, outer)
    };
    let free = Wanted {
        fitted: true,
        ..free_wanted(DOCK, FREE, Some(live_free(outer, DOCK)))
    };
    assert!(!plan_follow(&fitted, &free).fit);
    let locked = plan_follow(
        &Applied::default(),
        &wanted(Some(7), true, false, Some(DOCK)),
    );
    assert_eq!((locked.place, locked.free), (Some(DOCK), None));
}

#[test]
pub(crate) fn a_mode_change_places_the_window_again_in_either_direction() {
    let outer = rect(1020, 130, 300, 400);
    // Free -> Locked: the window was settled as a free window; it fills the dock again.
    let applied = forget_for_replace(free_settled(DOCK, outer), true);
    let live = live_free(outer, DOCK);
    let plan = plan_follow(
        &applied,
        &Wanted {
            live: Some(live),
            ..wanted(Some(7), true, false, Some(DOCK))
        },
    );
    assert_eq!((plan.place, plan.free), (Some(DOCK), None));
    // Locked -> Free: placed at the starting free rectangle.
    let locked_outer = rect(992, 69, 416, 738);
    let locked = forget_for_replace(settled(DOCK, locked_outer, rect(8, 31, 400, 700)), true);
    let start = start_free_rect(Some(locked_outer), DOCK);
    let plan = plan_follow(
        &locked,
        &free_wanted(DOCK, start, Some(live_free(locked_outer, DOCK))),
    );
    assert_eq!(plan.free, Some(DOCK));
    // No request: nothing is forgotten.
    assert_eq!(
        forget_for_replace(free_settled(DOCK, outer), false),
        free_settled(DOCK, outer)
    );
}

#[test]
pub(crate) fn the_registry_knows_which_tabs_are_free() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("x", 1)));
    assert!(reg.add(Entry {
        free: Some(FREE),
        ..entry("music", 2)
    }));
    assert_eq!(reg.state().free, vec!["music".to_owned()]);
    assert!(reg.set_free("x", Some(rect(0, 0, 10, 10))));
    assert!(!reg.set_free("missing", None));
    assert_eq!(reg.state().free, vec!["x".to_owned(), "music".to_owned()]);
    assert!(reg.set_free("x", None));
    assert_eq!(reg.state().free, vec!["music".to_owned()]);
}

#[test]
pub(crate) fn only_a_free_tab_takes_a_rectangle_remembered_by_the_follow_loop() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("x", 1)));
    assert!(reg.add(Entry {
        free: Some(FREE),
        ..entry("music", 2)
    }));
    // A pass that ran while the tab was still free must not turn a locked tab free again.
    assert_eq!(reg.remember_free(1, rect(5, 5, 50, 50)), None);
    assert_eq!(reg.entries()[0].free, None);
    assert_eq!(
        reg.remember_free(2, rect(5, 5, 50, 50)),
        Some("music".to_owned())
    );
    assert_eq!(reg.entries()[1].free, Some(rect(5, 5, 50, 50)));
}

#[test]
pub(crate) fn stored_and_hosted_free_rectangles_convert_both_ways() {
    let stored = app_panel_apps::FreeRect {
        x: 20,
        y: 30,
        width: 300,
        height: 400,
    };
    assert_eq!(PhysicalRect::from(stored), FREE);
    assert_eq!(app_panel_apps::FreeRect::from(FREE), stored);
}
