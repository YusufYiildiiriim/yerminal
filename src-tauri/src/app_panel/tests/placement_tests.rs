use super::*;

// Follow mode: the window stays top-level, so the dock box (client relative) is moved to screen
// pixels by the client origin, and a pure planner decides what to do on each tick.
pub(crate) fn rect(x: i32, y: i32, width: i32, height: i32) -> PhysicalRect {
    PhysicalRect {
        x,
        y,
        width,
        height,
    }
}

pub(crate) fn wanted(
    hwnd: Option<isize>,
    shown: bool,
    minimized: bool,
    screen: Option<PhysicalRect>,
) -> Wanted {
    Wanted {
        hwnd,
        shown,
        main_minimized: minimized,
        screen,
        fullscreen: false,
        app_minimized: false,
        live: None,
        fitted: false,
        restore: false,
        free: None,
        moving: false,
        drag_ended: false,
        settling: false,
    }
}

#[test]
pub(crate) fn dock_box_moves_to_screen_pixels_by_the_client_origin() {
    assert_eq!(
        to_screen(rect(985, 134, 455, 766), (100, 40)),
        rect(1085, 174, 455, 766)
    );
}

#[test]
pub(crate) fn first_tick_places_shows_and_raises_the_window() {
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(
        &Applied::default(),
        &wanted(Some(7), true, false, Some(screen)),
    );
    assert_eq!(
        plan,
        Plan {
            hide_others: true,
            hide: false,
            place: Some(screen),
            show: true,
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn unchanged_state_does_nothing() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    assert_eq!(
        plan_follow(&applied, &wanted(Some(7), true, false, Some(screen))),
        Plan::default()
    );
}

#[test]
pub(crate) fn moving_the_main_window_replaces_the_window_without_reshowing() {
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(rect(10, 20, 300, 400)),
        ..Applied::default()
    };
    let moved = rect(60, 20, 300, 400);
    let plan = plan_follow(&applied, &wanted(Some(7), true, false, Some(moved)));
    assert_eq!(
        plan,
        Plan {
            place: Some(moved),
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn dock_resize_places_the_window_on_the_new_box() {
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(rect(10, 20, 300, 400)),
        ..Applied::default()
    };
    let wider = rect(-70, 20, 380, 400);
    assert_eq!(
        plan_follow(&applied, &wanted(Some(7), true, false, Some(wider))).place,
        Some(wider)
    );
}

#[test]
pub(crate) fn switching_tabs_hides_the_others_and_places_the_new_window() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    let plan = plan_follow(&applied, &wanted(Some(8), true, false, Some(screen)));
    assert_eq!(
        plan,
        Plan {
            hide_others: true,
            hide: false,
            place: Some(screen),
            show: true,
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn minimised_main_window_hides_once() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    let plan = plan_follow(&applied, &wanted(Some(7), true, true, Some(screen)));
    assert_eq!(
        plan,
        Plan {
            hide: true,
            ..Plan::default()
        }
    );
    let hidden = Applied {
        visible: false,
        ..applied
    };
    assert_eq!(
        plan_follow(&hidden, &wanted(Some(7), true, true, Some(screen))),
        Plan::default()
    );
}

#[test]
pub(crate) fn restoring_the_main_window_shows_without_a_new_placement() {
    let screen = rect(10, 20, 300, 400);
    let hidden = Applied {
        hwnd: Some(7),
        visible: false,
        rect: Some(screen),
        ..Applied::default()
    };
    let plan = plan_follow(&hidden, &wanted(Some(7), true, false, Some(screen)));
    assert_eq!(
        plan,
        Plan {
            show: true,
            ..Plan::default()
        }
    );
}

#[test]
pub(crate) fn dock_hidden_by_a_dialog_hides_and_no_active_app_hides() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    assert!(plan_follow(&applied, &wanted(Some(7), false, false, Some(screen))).hide);
    assert!(plan_follow(&applied, &wanted(None, true, false, Some(screen))).hide);
}

#[test]
pub(crate) fn restore_target_is_the_saved_geometry() {
    let saved = Saved {
        x: 10,
        y: 20,
        width: 800,
        height: 600,
    };
    assert_eq!(
        restore_geometry(&saved),
        PhysicalRect {
            x: 10,
            y: 20,
            width: 800,
            height: 600
        }
    );
}

// ---------------------------------------------------------------------------
// Full screen (an app that went full screen on its own, e.g. a video)
// ---------------------------------------------------------------------------
