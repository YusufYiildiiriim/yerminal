use super::*;

#[test]
pub(crate) fn the_live_ratio_comes_from_the_visible_size() {
    assert_eq!(aspect_of(411, 914), Some(411.0 / 914.0));
    assert_eq!(aspect_of(0, 914), None);
    assert_eq!(aspect_of(411, 0), None);
    assert_eq!(aspect_of(-3, 10), None);
}

pub(crate) fn live_at(outer: PhysicalRect, clip: PhysicalRect) -> Live {
    Live {
        outer,
        clip: Some(clip),
        zoomed: false,
    }
}

#[test]
pub(crate) fn a_window_that_shrinks_itself_after_the_placement_is_fitted_once() {
    // The emulator keeps the height and gives back width to keep its ratio (916 -> 286 wide).
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(692, 219, 916, 639),
        rect(8, 31, 900, 600),
    );
    let shrunk = live_at(rect(692, 219, 286, 639), clip);
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, shrunk));
    assert_eq!(plan.place, Some(screen));
    assert!(plan.fit);
}

#[test]
pub(crate) fn a_window_shown_again_after_a_dialog_that_shrinks_is_placed_over_the_box_not_fitted() {
    // The window was hidden while an HTML dialog was open and is shown again: a late size from
    // that hide is repaired at the full dock box, and fit mode is not turned on.
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(692, 219, 916, 639),
        rect(8, 31, 900, 600),
    );
    let shrunk = live_at(rect(740, 260, 700, 500), clip);
    let wanted = Wanted {
        settling: true,
        ..seen(screen, shrunk)
    };
    let plan = plan_follow(&settled(screen, outer, clip), &wanted);
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

#[test]
pub(crate) fn a_window_that_is_only_moved_or_loses_its_clip_is_not_taken_for_a_locked_ratio() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let moved = live_at(rect(500, 300, 316, 508), clip);
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, moved));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
    let lost = Live {
        outer,
        clip: None,
        zoomed: false,
    };
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, lost));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

#[test]
pub(crate) fn a_window_that_grows_or_is_maximised_is_not_taken_for_a_locked_ratio() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let grown = live_at(rect(2, -80, 1936, 1096), clip);
    assert!(!plan_follow(&settled(screen, outer, clip), &seen(screen, grown)).fit);
    let maximised = Live {
        outer: rect(2, -80, 100, 100),
        clip: Some(clip),
        zoomed: true,
    };
    assert!(!plan_follow(&settled(screen, outer, clip), &seen(screen, maximised)).fit);
}

#[test]
pub(crate) fn fit_mode_stays_on_for_every_later_placement_of_the_same_window() {
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(1007, 219, 286, 639),
        rect(8, 31, 270, 600),
    );
    let applied = Applied {
        fit: true,
        ..settled(screen, outer, clip)
    };
    // The dock changed.
    let wider = rect(700, 250, 1000, 600);
    let plan = plan_follow(&applied, &seen(wider, live_at(outer, clip)));
    assert_eq!((plan.place, plan.fit), (Some(wider), true));
    // The window was moved behind our back.
    let moved = live_at(rect(0, 0, 286, 639), clip);
    let plan = plan_follow(&applied, &seen(screen, moved));
    assert_eq!((plan.place, plan.fit), (Some(screen), true));
    // Even a real size change keeps fit mode: it never flips back to filling.
    let plan = plan_follow(
        &applied,
        &seen(screen, live_at(rect(1007, 219, 400, 639), clip)),
    );
    assert_eq!((plan.place, plan.fit), (Some(screen), true));
}

#[test]
pub(crate) fn fit_mode_ignores_a_pixel_or_two_of_rounding_so_it_never_repairs_in_a_loop() {
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(1007, 219, 286, 639),
        rect(8, 31, 270, 600),
    );
    let applied = Applied {
        fit: true,
        ..settled(screen, outer, clip)
    };
    for (dw, dh) in [(1, 0), (-1, 0), (0, 1), (2, -2), (-2, 2)] {
        let live = live_at(rect(1007, 219, 286 + dw, 639 + dh), clip);
        assert_eq!(
            plan_follow(&applied, &seen(screen, live)),
            Plan::default(),
            "{dw},{dh}"
        );
    }
    // Three pixels is a real change.
    let live = live_at(rect(1007, 219, 289, 639), clip);
    assert_eq!(
        plan_follow(&applied, &seen(screen, live)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn fill_mode_has_no_slack_so_a_one_pixel_change_is_still_repaired() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let live = live_at(rect(2, -80, 317, 508), clip);
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place,
        Some(screen)
    );
}

#[test]
pub(crate) fn fit_mode_belongs_to_one_window_and_resets_when_another_window_takes_over() {
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(1007, 219, 286, 639),
        rect(8, 31, 270, 600),
    );
    let applied = Applied {
        fit: true,
        ..settled(screen, outer, clip)
    };
    let other = Wanted {
        hwnd: Some(8),
        ..seen(screen, live_at(outer, clip))
    };
    let plan = plan_follow(&applied, &other);
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

#[test]
pub(crate) fn a_settled_fitted_window_costs_nothing_and_a_hide_show_cycle_keeps_the_mode() {
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(1007, 219, 286, 639),
        rect(8, 31, 270, 600),
    );
    let applied = Applied {
        fit: true,
        ..settled(screen, outer, clip)
    };
    assert_eq!(
        plan_follow(&applied, &seen(screen, live_at(outer, clip))),
        Plan::default()
    );
    // Hidden by a dialog: the mode is kept, and showing it again places it in fit mode.
    let hidden = Applied {
        visible: false,
        rect: None,
        placed: None,
        ..applied
    };
    let plan = plan_follow(&hidden, &seen(screen, live_at(outer, clip)));
    assert_eq!(
        (plan.place, plan.show, plan.fit),
        (Some(screen), true, true)
    );
}

#[test]
pub(crate) fn a_window_that_fights_the_placement_is_repaired_at_most_once_in_fit_mode() {
    // Whole sequence: fill placement, the window shrinks itself, one fit placement, then calm.
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(692, 219, 916, 639),
        rect(8, 31, 900, 600),
    );
    let mut applied = settled(screen, outer, clip);
    let shrunk = live_at(rect(692, 219, 286, 639), clip);
    let plan = plan_follow(&applied, &seen(screen, shrunk));
    assert!(plan.fit && plan.place.is_some());
    // The fit placement asked for the ratio-correct size; the window now matches what was read back.
    let (fit_outer, fit_clip) = (rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    applied = Applied {
        fit: plan.fit,
        placed: Some(placed(fit_outer, fit_clip)),
        ..applied
    };
    for _ in 0..5 {
        assert_eq!(
            plan_follow(&applied, &seen(screen, live_at(fit_outer, fit_clip))),
            Plan::default()
        );
    }
}

#[test]
pub(crate) fn only_shrinking_in_place_counts_as_resisting_the_placement() {
    let asked = rect(692, 219, 916, 639);
    assert!(resisted(asked, rect(692, 219, 286, 639)));
    assert!(resisted(asked, rect(692, 219, 916, 400)));
    assert!(!resisted(asked, asked));
    assert!(!resisted(asked, rect(692, 219, 1000, 639)));
    assert!(!resisted(asked, rect(692, 219, 286, 900)));
}

// An emulator keeps its ratio, and its side toolbar is a separate tool window owned by it (#70).

#[test]
pub(crate) fn a_window_fitted_before_is_fitted_again_when_its_tab_comes_back() {
    // Another tab (window 8) was active; window 7 was fitted earlier, so it must not be stretched
    // over the whole box first (the emulator would answer by resizing itself all over again).
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(1007, 219, 286, 639),
        rect(8, 31, 270, 600),
    );
    let applied = Applied {
        hwnd: Some(8),
        ..settled(screen, outer, clip)
    };
    let back = Wanted {
        fitted: true,
        ..seen(screen, live_at(outer, clip))
    };
    let plan = plan_follow(&applied, &back);
    assert_eq!(
        (plan.place, plan.show, plan.hide_others, plan.fit),
        (Some(screen), true, true, true)
    );
}

#[test]
pub(crate) fn a_window_never_fitted_still_fills_the_dock_when_its_tab_comes_back() {
    let (screen, outer, clip) = (
        rect(700, 250, 900, 600),
        rect(692, 219, 916, 639),
        rect(8, 31, 900, 600),
    );
    let applied = Applied {
        hwnd: Some(8),
        ..settled(screen, outer, clip)
    };
    let plan = plan_follow(&applied, &seen(screen, live_at(outer, clip)));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}
