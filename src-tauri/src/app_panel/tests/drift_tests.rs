use super::*;

pub(crate) fn placed(outer: PhysicalRect, clip: PhysicalRect) -> Placed {
    Placed { outer, clip }
}

pub(crate) fn settled(screen: PhysicalRect, outer: PhysicalRect, clip: PhysicalRect) -> Applied {
    Applied {
        hwnd: Some(7),
        visible: true,
        rect: Some(screen),
        placed: Some(placed(outer, clip)),
        ..Applied::default()
    }
}

pub(crate) fn seen(screen: PhysicalRect, live: Live) -> Wanted {
    Wanted {
        live: Some(live),
        ..wanted(Some(7), true, false, Some(screen))
    }
}

#[test]
pub(crate) fn a_window_exactly_as_placed_is_left_alone() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let live = Live {
        outer,
        clip: Some(clip),
        zoomed: false,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, live)),
        Plan::default()
    );
}

#[test]
pub(crate) fn a_lost_clip_region_is_put_back_on_the_same_box() {
    // Chromium resets the window region on its own resize handling; the box did not change.
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let live = Live {
        outer,
        clip: None,
        zoomed: false,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn a_changed_clip_region_is_put_back() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let live = Live {
        outer,
        clip: Some(rect(0, 0, 316, 508)),
        zoomed: false,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn a_window_moved_or_resized_by_the_page_is_placed_again() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let moved = Live {
        outer: rect(500, 300, 316, 508),
        clip: Some(clip),
        zoomed: false,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, moved)).place,
        Some(screen)
    );
    let resized = Live {
        outer: rect(2, -80, 1936, 1096),
        clip: Some(clip),
        zoomed: false,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, resized)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn a_maximised_app_window_is_placed_again_even_when_its_rectangle_matches() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let live = Live {
        outer,
        clip: Some(clip),
        zoomed: true,
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn drift_never_places_while_suspended_hidden_or_switching() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let lost = Live {
        outer,
        clip: None,
        zoomed: false,
    };
    // Full screen: the page owns the window.
    let suspended = Applied {
        suspended: true,
        rect: None,
        ..settled(screen, outer, clip)
    };
    let full = Wanted {
        fullscreen: true,
        ..seen(screen, lost)
    };
    assert_eq!(plan_follow(&suspended, &full).place, None);
    // Hidden by a dialog or a minimised main window: nothing is placed.
    let hidden = Applied {
        visible: false,
        ..settled(screen, outer, clip)
    };
    assert_eq!(plan_follow(&hidden, &seen(screen, lost)).place, None);
}

#[test]
pub(crate) fn maximising_and_restoring_the_main_window_replaces_and_clips_on_every_size() {
    // Dock grows with the maximised main window and shrinks back; the app window is never taken
    // for full screen, the clip is never dropped, and each new box is placed exactly once.
    let (small, big) = (rect(865, 134, 575, 767), rect(1938, 134, 575, 1306));
    let (small_outer, big_outer) = (rect(857, 32, 591, 877), rect(1930, 32, 591, 1416));
    let (small_clip, big_clip) = (rect(8, 102, 575, 767), rect(8, 102, 575, 1306));
    let mut applied = settled(small, small_outer, small_clip);
    for (screen, outer, clip) in [
        (big, big_outer, big_clip),
        (small, small_outer, small_clip),
        (big, big_outer, big_clip),
    ] {
        let before = Live {
            outer: applied.placed.unwrap().outer,
            clip: Some(applied.placed.unwrap().clip),
            zoomed: false,
        };
        let plan = plan_follow(&applied, &seen(screen, before));
        assert_eq!(
            plan,
            Plan {
                place: Some(screen),
                ..Plan::default()
            }
        );
        applied = settled(screen, outer, clip);
        let after = Live {
            outer,
            clip: Some(clip),
            zoomed: false,
        };
        assert_eq!(plan_follow(&applied, &seen(screen, after)), Plan::default());
    }
}

// --- snapshot (still image shown while a dialog needs the area) ---
