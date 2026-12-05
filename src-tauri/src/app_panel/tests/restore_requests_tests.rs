use super::*;

#[test]
pub(crate) fn a_click_on_the_tab_of_a_minimised_window_restores_and_places_it() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: Some(clip),
        zoomed: false,
    };
    let after_minimise = Applied {
        rect: None,
        placed: None,
        ..settled(screen, outer, clip)
    };
    let wanted = Wanted {
        app_minimized: true,
        restore: true,
        ..seen(screen, gone)
    };
    let plan = plan_follow(&after_minimise, &wanted);
    assert!(plan.restore);
    assert_eq!(
        (plan.place, plan.show, plan.hide),
        (Some(screen), true, false)
    );
}

#[test]
pub(crate) fn switching_to_the_tab_of_a_minimised_window_restores_it() {
    let screen = rect(10, 20, 300, 400);
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: None,
        zoomed: false,
    };
    let other_tab = Applied {
        hwnd: Some(8),
        visible: true,
        rect: Some(screen),
        ..Applied::default()
    };
    let wanted = Wanted {
        app_minimized: true,
        ..seen(screen, gone)
    };
    let plan = plan_follow(&other_tab, &wanted);
    assert!(plan.restore);
    assert!(plan.hide_others);
    assert_eq!((plan.place, plan.show), (Some(screen), true));
}

#[test]
pub(crate) fn a_minimised_window_is_not_restored_without_a_request() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: Some(clip),
        zoomed: false,
    };
    let after_minimise = Applied {
        rect: None,
        placed: None,
        ..settled(screen, outer, clip)
    };
    let plan = plan_follow(
        &after_minimise,
        &Wanted {
            app_minimized: true,
            ..seen(screen, gone)
        },
    );
    assert!(!plan.restore);
    assert_eq!((plan.place, plan.show), (None, false));
}

#[test]
pub(crate) fn a_restore_request_on_a_normal_window_changes_nothing() {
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
    let wanted = Wanted {
        restore: true,
        ..seen(screen, live)
    };
    assert_eq!(
        plan_follow(&settled(screen, outer, clip), &wanted),
        Plan::default()
    );
}

#[test]
pub(crate) fn a_restore_request_is_taken_once() {
    let mut requested = true;
    assert!(take_restore(&mut requested));
    assert!(!take_restore(&mut requested));
}

// The caption's close button (#72): a hosted window that went away (closed, or its process ended)
// loses its tab. The follow loop prunes it and tells the page the new state.

#[test]
pub(crate) fn pruning_reports_the_tabs_whose_window_went_away() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("music", 1)));
    assert!(reg.add(entry("x", 2)));
    assert_eq!(reg.prune(|hwnd| hwnd != 2), vec!["x".to_owned()]);
    assert_eq!(
        reg.state(),
        PanelState {
            apps: vec!["music".to_owned()],
            active: Some("music".to_owned()),
            free: vec![]
        }
    );
    assert!(reg.prune(|_| true).is_empty());
}

#[test]
pub(crate) fn the_page_hears_about_pruned_tabs_on_one_event_name() {
    assert_eq!(STATE_EVENT, "app-panel-state");
}

// The caption's maximize button (#72): a maximised hosted window is put back on the dock box
// (placement restores it without focus first), while a real full screen still only suspends.
