use super::*;

#[test]
pub(crate) fn a_window_maximised_from_its_caption_goes_back_on_the_box_and_full_screen_still_suspends(
) {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(3, 20, 314, 407),
        rect(7, 0, 300, 400),
    );
    let maximised = Live {
        outer: rect(-8, -8, 1936, 1096),
        clip: None,
        zoomed: true,
    };
    assert!(!is_fullscreen(maximised.outer, MONITOR, Some(screen), true));
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, maximised));
    assert_eq!(plan.place, Some(screen));
    assert!(!plan.suspend);
    // A page that goes full screen covers the monitor without the maximised state.
    assert!(is_fullscreen(MONITOR, MONITOR, Some(screen), false));
    let full = Wanted {
        fullscreen: true,
        ..seen(
            screen,
            Live {
                outer: MONITOR,
                clip: None,
                zoomed: false,
            },
        )
    };
    let plan = plan_follow(&settled(screen, outer, clip), &full);
    assert!(plan.suspend);
    assert_eq!(plan.place, None);
}

// #73: Windows 11 draws its window border around the whole window rectangle, outside the clip
// region (a window kept wider than the dock by its minimum size showed an outline past the dock).
// The border is switched off while hosted and set back to the system default when given back.

#[test]
pub(crate) fn the_window_border_is_switched_off_while_hosted() {
    assert_eq!(app_panel_rescue::BORDER_NONE, 0xFFFF_FFFE);
    assert_eq!(
        border_change(Some(app_panel_rescue::BORDER_DEFAULT)),
        Some(app_panel_rescue::BORDER_NONE)
    );
    assert_eq!(
        border_change(Some(0x0020_2020)),
        Some(app_panel_rescue::BORDER_NONE)
    );
    assert_eq!(border_change(Some(app_panel_rescue::BORDER_NONE)), None);
    // Unreadable (older Windows): set it anyway, the call is harmless there.
    assert_eq!(border_change(None), Some(app_panel_rescue::BORDER_NONE));
}

#[test]
pub(crate) fn a_released_or_rescued_window_gets_the_default_border_back() {
    assert_eq!(app_panel_rescue::BORDER_DEFAULT, 0xFFFF_FFFF);
}

// Review of #72: a window yerminal hid itself (Win+D / Win+M minimised it together with the main
// window) comes back with the main window; only a minimise while it was shown is respected.

#[test]
pub(crate) fn a_minimised_window_that_yerminal_had_hidden_comes_back_when_shown_again() {
    let screen = rect(10, 20, 300, 400);
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: None,
        zoomed: false,
    };
    let hidden = Applied {
        hwnd: Some(7),
        visible: false,
        rect: None,
        ..Applied::default()
    };
    let plan = plan_follow(
        &hidden,
        &Wanted {
            app_minimized: true,
            ..seen(screen, gone)
        },
    );
    assert!(plan.restore);
    assert_eq!(
        (plan.place, plan.show, plan.hide_others),
        (Some(screen), true, false)
    );
}

#[test]
pub(crate) fn a_restore_request_survives_a_pass_that_was_skipped() {
    // A pass skipped because a hosted window does not answer puts the taken request back.
    let mut pending = false;
    requeue_restore(&mut pending, true);
    assert!(pending);
    requeue_restore(&mut pending, false);
    assert!(pending, "nothing taken, nothing lost");
    let mut idle = false;
    requeue_restore(&mut idle, false);
    assert!(!idle);
}

// #74: free window mode. A free window keeps the rectangle the user gave it (outer rectangle,
// relative to the dock box), is only kept inside the dock box, and follows the dock when yerminal
// moves. Its clip region is its own rectangle intersected with the dock box.
