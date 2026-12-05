use super::*;

pub(crate) const MONITOR: PhysicalRect = PhysicalRect {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
};

#[test]
pub(crate) fn a_window_covering_the_monitor_is_full_screen() {
    assert!(is_fullscreen(
        MONITOR,
        MONITOR,
        Some(rect(1400, 100, 500, 800)),
        false
    ));
    // Chromium's full screen rectangle can overshoot by the invisible frame.
    assert!(is_fullscreen(rect(-7, 0, 1934, 1087), MONITOR, None, false));
}

#[test]
pub(crate) fn a_window_on_the_dock_is_not_full_screen() {
    assert!(!is_fullscreen(
        rect(1393, 69, 514, 835),
        MONITOR,
        Some(rect(1400, 100, 500, 800)),
        false
    ));
    // Maximised-looking but short of the monitor height (taskbar): not full screen.
    assert!(!is_fullscreen(rect(0, 0, 1920, 1040), MONITOR, None, false));
}

#[test]
pub(crate) fn a_dock_as_big_as_the_monitor_does_not_count_as_full_screen() {
    assert!(!is_fullscreen(MONITOR, MONITOR, Some(MONITOR), false));
}

pub(crate) fn fullscreen_wanted(hwnd: isize, screen: PhysicalRect) -> Wanted {
    Wanted {
        fullscreen: true,
        ..wanted(Some(hwnd), true, false, Some(screen))
    }
}

#[test]
pub(crate) fn going_full_screen_suspends_once_and_never_places() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    let plan = plan_follow(&applied, &fullscreen_wanted(7, screen));
    assert_eq!(
        plan,
        Plan {
            suspend: true,
            ..Plan::default()
        }
    );
    assert_eq!(plan.place, None);
}

#[test]
pub(crate) fn while_full_screen_the_loop_leaves_the_window_alone_even_when_the_dock_moves() {
    let suspended = Applied {
        hwnd: Some(7),
        visible: true,
        rect: None,
        suspended: true,
        ..Applied::default()
    };
    let moved = rect(60, 20, 300, 400);
    assert_eq!(
        plan_follow(&suspended, &fullscreen_wanted(7, moved)),
        Plan::default()
    );
}

#[test]
pub(crate) fn leaving_full_screen_places_the_window_on_the_dock_again() {
    let suspended = Applied {
        hwnd: Some(7),
        visible: true,
        rect: None,
        suspended: true,
        ..Applied::default()
    };
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(&suspended, &wanted(Some(7), true, false, Some(screen)));
    assert_eq!(
        plan,
        Plan {
            place: Some(screen),
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn full_screen_window_that_was_hidden_is_shown_without_placement() {
    let hidden = Applied {
        hwnd: Some(7),
        visible: false,
        rect: None,
        suspended: false,
        ..Applied::default()
    };
    let plan = plan_follow(&hidden, &fullscreen_wanted(7, rect(10, 20, 300, 400)));
    assert_eq!(
        plan,
        Plan {
            suspend: true,
            show: true,
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn switching_to_another_tab_while_the_old_one_is_full_screen_places_the_new_one() {
    let suspended = Applied {
        hwnd: Some(7),
        visible: true,
        rect: None,
        suspended: true,
        ..Applied::default()
    };
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(&suspended, &wanted(Some(8), true, false, Some(screen)));
    assert_eq!(
        plan,
        Plan {
            hide_others: true,
            place: Some(screen),
            show: true,
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn hiding_wins_over_full_screen() {
    let suspended = Applied {
        hwnd: Some(7),
        visible: true,
        rect: None,
        suspended: true,
        ..Applied::default()
    };
    let wanted = Wanted {
        fullscreen: true,
        ..wanted(Some(7), true, true, Some(rect(10, 20, 300, 400)))
    };
    assert!(plan_follow(&suspended, &wanted).hide);
}

#[test]
pub(crate) fn the_no_new_window_message_tells_the_user_what_to_do() {
    assert!(NO_NEW_WINDOW_MESSAGE.contains("already open"));
    assert!(NO_NEW_WINDOW_MESSAGE.contains("close"));
}

// ---------------------------------------------------------------------------
// Drift: the window or its clip changed behind our back (maximise/restore of either window)
// ---------------------------------------------------------------------------

#[test]
pub(crate) fn a_maximised_window_that_overshoots_the_monitor_is_not_full_screen() {
    // A maximised window (Chromium remembered it, or the user pressed its button) overshoots the
    // monitor by the invisible frame, exactly like a real full screen one; only the state tells them apart.
    assert!(!is_fullscreen(
        rect(-8, -8, 1936, 1096),
        MONITOR,
        None,
        true
    ));
    assert!(is_fullscreen(
        rect(-8, -8, 1936, 1096),
        MONITOR,
        None,
        false
    ));
}
