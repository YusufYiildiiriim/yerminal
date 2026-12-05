use super::*;

pub(crate) const MAIN: isize = 100;
pub(crate) const APP: isize = 200;
pub(crate) const OTHER: isize = 300;

#[test]
pub(crate) fn nothing_to_do_while_the_app_window_is_already_directly_above_yerminal() {
    assert_eq!(z_action(MAIN, MAIN, APP, Some(APP)), ZAction::Keep);
    assert_eq!(z_action(APP, MAIN, APP, Some(APP)), ZAction::Keep);
}

#[test]
pub(crate) fn clicked_yerminal_stays_on_top_and_the_app_window_is_lifted_above_it() {
    // z-order: yerminal (clicked, on top) > other window > app window. Yerminal has no window
    // above it, so the app window goes to the very top; yerminal itself is not moved.
    assert_eq!(
        z_action(MAIN, MAIN, APP, None),
        ZAction::AppAboveMain { after: None }
    );
    // A topmost window (taskbar) above yerminal: the app window goes right under it, still above yerminal.
    assert_eq!(
        z_action(MAIN, MAIN, APP, Some(OTHER)),
        ZAction::AppAboveMain { after: Some(OTHER) }
    );
}

#[test]
pub(crate) fn clicked_app_window_pulls_yerminal_up_to_just_below_it() {
    assert_eq!(z_action(APP, MAIN, APP, Some(OTHER)), ZAction::MainBelowApp);
    assert_eq!(z_action(APP, MAIN, APP, None), ZAction::MainBelowApp);
}

#[test]
pub(crate) fn another_application_in_front_is_left_alone() {
    assert_eq!(z_action(OTHER, MAIN, APP, Some(OTHER)), ZAction::Keep);
    assert_eq!(
        z_action(0, MAIN, APP, None),
        ZAction::Keep,
        "no foreground window at all"
    );
}

#[test]
pub(crate) fn yerminal_is_never_the_window_that_moves_when_it_is_in_front() {
    for prev in [None, Some(OTHER), Some(APP)] {
        assert!(!matches!(
            z_action(MAIN, MAIN, APP, prev),
            ZAction::MainBelowApp
        ));
    }
}

// --- A-16: only windows of the launched browser that look like an app window are taken ---

pub(crate) fn other(mut w: TopWindow, f: impl FnOnce(&mut TopWindow)) -> TopWindow {
    f(&mut w);
    w
}

#[test]
pub(crate) fn a_new_window_of_another_program_is_never_taken() {
    // VS Code and other Electron apps use the same window class as Chromium.
    let vscode = other(window(9, "main.rs - Visual Studio Code"), |w| {
        w.exe = r"C:\Users\u\AppData\Local\Programs\Microsoft VS Code\Code.exe".into()
    });
    assert_eq!(
        pick_new_window(&[], &[vscode], CLASS, "YouTube Music", BROWSER),
        None
    );
}

#[test]
pub(crate) fn the_browser_path_is_compared_without_regard_to_case_or_slash_style() {
    let w = other(window(9, "Home / X"), |w| {
        w.exe = "c:/program files/bravesoftware/brave-browser/application/BRAVE.EXE".into()
    });
    assert_eq!(pick_new_window(&[], &[w], CLASS, "X", BROWSER), Some(9));
    assert!(same_path(r"C:\a\B.exe", "c:/a/b.exe"));
    assert!(!same_path(r"C:\a\b.exe", r"C:\a\c.exe"));
    assert!(!same_path("", ""), "an unknown image path never matches");
}

#[test]
pub(crate) fn browser_windows_that_are_not_app_windows_are_never_taken() {
    let devtools = window(3, "DevTools - example.com/");
    let popup = other(window(4, "Some page"), |w| w.style = 0x9600_0000); // WS_POPUP, no caption
    let tool = other(window(5, "Some page"), |w| w.ex_style = 0x0020_0180); // WS_EX_TOOLWINDOW
    let unknown_owner = other(window(6, "Some page"), |w| w.exe = String::new());
    assert_eq!(
        pick_new_window(
            &[],
            &[devtools, popup, tool, unknown_owner],
            CLASS,
            "X",
            BROWSER
        ),
        None
    );
}

#[test]
pub(crate) fn a_minimised_app_window_is_not_repaired_and_is_placed_again_when_it_returns() {
    let (screen, outer, clip) = (
        rect(10, 20, 300, 400),
        rect(2, -80, 316, 508),
        rect(8, 102, 300, 400),
    );
    // Windows reports (-32000, -32000) for a minimised window: that is no drift.
    let gone = Live {
        outer: rect(-32000, -32000, 160, 28),
        clip: Some(clip),
        zoomed: false,
    };
    let wanted = Wanted {
        app_minimized: true,
        ..seen(screen, gone)
    };
    let plan = plan_follow(&settled(screen, outer, clip), &wanted);
    assert_eq!((plan.place, plan.show, plan.hide), (None, false, false));
    assert!(plan.forget_placement);
    // Back again: the forgotten placement means one placement at the same box.
    let after = Applied {
        rect: None,
        placed: None,
        ..settled(screen, outer, clip)
    };
    let back = Live {
        outer,
        clip: Some(clip),
        zoomed: false,
    };
    assert_eq!(plan_follow(&after, &seen(screen, back)).place, Some(screen));
}
