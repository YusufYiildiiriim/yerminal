use super::*;
use std::path::{Path, PathBuf};

const CLASS: &str = "Chrome_WidgetWin_1";
const BROWSER: &str = r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe";
/// WS_OVERLAPPEDWINDOW style of a Chromium app window (measured on Brave).
const APP_STYLE: u32 = 0x16CF_0000;

fn window(hwnd: isize, title: &str) -> TopWindow {
    TopWindow {
        hwnd,
        pid: 10,
        class: CLASS.to_owned(),
        title: title.to_owned(),
        visible: true,
        has_owner: false,
        exe: BROWSER.to_owned(),
        style: APP_STYLE,
        ex_style: 0x0020_0100,
    }
}

fn entry(id: &str, hwnd: isize) -> Entry {
    Entry {
        id: id.to_owned(),
        hwnd,
        saved: Saved { x: 10, y: 20, width: 800, height: 600 },
        custom: false,
        mode: app_panel_apps::WindowMode::default(),
        free: None,
    }
}

#[test]
fn device_rect_is_rounded_to_whole_pixels() {
    let rect = DockRect { x: 820.83, y: 111.98, width: 379.17, height: 638.85 };
    assert_eq!(round_rect(rect), PhysicalRect { x: 821, y: 112, width: 379, height: 639 });
}

// Measured 2026-11-26 on a 1440x900 client at webview zoom 1.2: the dock box was 379x639 CSS px,
// i.e. 455x767 device px, while the window scale factor stayed 1.0. The webview's pixel ratio,
// not the window scale factor, converts CSS px to device px; the page sends device px.
#[test]
fn hosted_frame_grows_by_the_insets_and_caption_and_clips_to_the_dock() {
    let dock = PhysicalRect { x: 985, y: 134, width: 455, height: 766 };
    let insets = Insets { left: 7, top: 0, right: 7, bottom: 7 };
    let (window, visible) = hosted_frame(dock, insets, 31);
    assert_eq!(window, PhysicalRect { x: 978, y: 103, width: 469, height: 804 });
    assert_eq!(visible, PhysicalRect { x: 7, y: 31, width: 455, height: 766 });
}

#[test]
fn visible_area_lands_exactly_on_the_dock_after_placing_the_window() {
    let dock = PhysicalRect { x: 400, y: 90, width: 300, height: 500 };
    let insets = Insets { left: 8, top: 1, right: 9, bottom: 6 };
    let (window, visible) = hosted_frame(dock, insets, 31);
    assert_eq!((window.x + visible.x, window.y + visible.y), (dock.x, dock.y));
    assert_eq!((visible.width, visible.height), (dock.width, dock.height));
    assert!(window.x + visible.x + visible.width <= window.x + window.width);
    assert!(window.y + visible.y + visible.height <= window.y + window.height);
}

#[test]
fn insets_are_the_gap_between_window_rect_and_client_rect() {
    let insets = measure_insets(
        PhysicalRect { x: 1059, y: 264, width: 379, height: 670 },
        (1066, 264),
        (365, 663),
    );
    assert_eq!(insets, Insets { left: 7, top: 0, right: 7, bottom: 7 });
}

#[test]
fn insets_never_go_negative() {
    let insets = measure_insets(PhysicalRect { x: 10, y: 10, width: 100, height: 100 }, (10, 10), (120, 120));
    assert_eq!(insets, Insets { left: 0, top: 0, right: 0, bottom: 0 });
}

#[test]
fn caption_height_scales_with_the_display() {
    assert_eq!(caption_height(1.0), 31);
    assert_eq!(caption_height(1.5), 47);
}

// Measured 2026-11-26, isolated Brave --app window at scale 1.2: window top 240, content
// (Chrome_RenderWidgetHostHWND) 102 px below it on example.com and youtube.com alike. 37 px
// is the caption, the other 65 px a first-run infobar; a fixed caption left the infobar visible.
#[test]
fn top_band_is_the_measured_content_offset_minus_the_top_inset() {
    assert_eq!(top_band(Some(102), 0, 1.2), 102);
    assert_eq!(top_band(Some(102), 1, 1.2), 101);
}

#[test]
fn top_band_without_infobar_equals_the_caption() {
    assert_eq!(top_band(Some(37), 0, 1.2), 37);
}

#[test]
fn top_band_falls_back_to_the_scaled_caption_when_nothing_was_measured() {
    assert_eq!(top_band(None, 0, 1.0), 31);
    assert_eq!(top_band(None, 0, 1.5), 47);
    assert_eq!(top_band(Some(0), 2, 1.0), 31);
}

// Measured 2026-11-26: Windows 11 paints the system backdrop (Mica, DWMWA_SYSTEMBACKDROP_TYPE 2)
// over the whole window rectangle and ignores SetWindowRgn, which left a dark band where the
// region cuts the caption. With backdrop type 1 (none) the region clips everything.
#[test]
fn backdrop_is_switched_off_only_when_something_is_drawn() {
    assert_eq!(backdrop_change(2), Some(1));
    assert_eq!(backdrop_change(0), Some(1));
    assert_eq!(backdrop_change(1), None);
}

#[test]
fn launch_args_use_only_the_app_flag_and_never_an_isolated_profile() {
    assert_eq!(
        app_launch_args("https://music.youtube.com"),
        vec!["--app=https://music.youtube.com".to_owned()]
    );
}

fn candidates() -> Vec<Browser> {
    browser_candidates(
        Some("C:/Program Files"),
        Some("C:/Program Files (x86)"),
        Some("C:/Users/u/AppData/Local"),
    )
}

#[test]
fn brave_is_preferred_over_edge_when_both_are_installed() {
    let all = |_: &Path| true;
    let list = candidates();
    let picked = pick_browser(&list, &all).unwrap();
    assert_eq!(picked.name, "Brave");
    assert!(picked.exe.ends_with("brave.exe"));
}

#[test]
fn edge_is_used_when_brave_is_missing() {
    let only_edge = |p: &Path| p.to_string_lossy().contains("msedge.exe");
    let list = candidates();
    let picked = pick_browser(&list, &only_edge).unwrap();
    assert_eq!(picked.name, "Edge");
}

#[test]
fn per_user_brave_install_is_found() {
    let per_user = |p: &Path| p.starts_with("C:/Users/u/AppData/Local");
    let list = candidates();
    let picked = pick_browser(&list, &per_user).unwrap();
    assert_eq!(
        picked.exe,
        PathBuf::from("C:/Users/u/AppData/Local/BraveSoftware/Brave-Browser/Application/brave.exe")
    );
}

#[test]
fn no_browser_gives_a_clear_message() {
    let none = |_: &Path| false;
    assert!(pick_browser(&candidates(), &none).is_none());
    assert_eq!(NO_BROWSER_MESSAGE, "No supported browser found. Install Brave or Microsoft Edge.");
}

#[test]
fn new_window_is_the_app_window_absent_before_launch() {
    let before = [1, 2];
    let after = [window(1, "Other"), window(2, "Other"), window(5, "YouTube Music")];
    assert_eq!(pick_new_window(&before, &after, CLASS, "YouTube Music", BROWSER), Some(5));
}

#[test]
fn new_window_is_none_when_nothing_new_appeared() {
    assert_eq!(pick_new_window(&[1], &[window(1, "Other")], CLASS, "YouTube Music", BROWSER), None);
}

#[test]
fn new_window_skips_main_browser_windows_hidden_owned_untitled_and_other_classes() {
    let mut hidden = window(3, "YouTube Music");
    hidden.visible = false;
    let mut owned = window(4, "YouTube Music");
    owned.has_owner = true;
    let mut other = window(6, "YouTube Music");
    other.class = "Notepad".to_owned();
    let after = [
        window(2, "New Tab - Brave"),
        window(7, "Inbox - Microsoft Edge"),
        window(8, "Docs - Google Chrome"),
        hidden,
        owned,
        window(5, ""),
        other,
    ];
    assert_eq!(pick_new_window(&[], &after, CLASS, "YouTube Music", BROWSER), None);
}

#[test]
fn main_browser_titles_are_recognised_by_their_browser_suffix() {
    assert!(is_main_browser_title("GitHub - Brave"));
    assert!(is_main_browser_title("GitHub - Microsoft Edge"));
    assert!(is_main_browser_title("GitHub - Google Chrome"));
    assert!(!is_main_browser_title("YouTube Music"));
    assert!(!is_main_browser_title("Home / X"));
}

// The panel only takes a window it caused: a window that was already open before the launch is
// never taken, even when its title matches the app (the user's own YouTube Music window).
#[test]
fn a_window_open_before_the_launch_is_never_taken_even_with_a_matching_title() {
    let after = [window(2, "Lofi mix - YouTube Music")];
    assert_eq!(pick_new_window(&[2], &after, CLASS, "YouTube Music", BROWSER), None);
}

#[test]
fn only_the_window_that_appeared_after_the_launch_is_taken() {
    let after = [window(2, "Lofi mix - YouTube Music"), window(9, "YouTube Music")];
    assert_eq!(pick_new_window(&[2], &after, CLASS, "YouTube Music", BROWSER), Some(9));
}

#[test]
fn among_new_windows_the_one_matching_the_app_title_wins() {
    let after = [window(8, "Some other app"), window(9, "Home / X")];
    assert_eq!(pick_new_window(&[], &after, CLASS, "X", BROWSER), Some(9));
}

#[test]
fn a_new_window_with_another_title_is_taken_while_the_page_has_not_titled_itself_yet() {
    assert_eq!(pick_new_window(&[1], &[window(1, "Old"), window(9, "music.youtube.com")], CLASS, "YouTube Music", BROWSER), Some(9));
}

#[test]
fn hint_matching_is_exact_or_by_suffix() {
    assert!(title_matches_hint("YouTube Music", "YouTube Music"));
    assert!(title_matches_hint("Mix - YouTube", "YouTube"));
    assert!(title_matches_hint("Home / X", "X"));
    assert!(!title_matches_hint("Mix - YouTube Music", "YouTube"));
}

#[test]
fn registry_activates_the_newest_entry_and_lists_ids() {
    let mut reg = Registry::default();
    reg.add(entry("music", 1));
    reg.add(entry("x", 2));
    assert_eq!(
        reg.state(),
        PanelState { apps: vec!["music".into(), "x".into()], active: Some("x".into()), free: vec![] }
    );
    assert!(reg.activate("music"));
    assert_eq!(reg.active_id(), Some("music"));
    assert!(!reg.activate("missing"));
}

#[test]
fn closing_the_active_entry_activates_a_neighbour() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.add(entry("c", 3));
    reg.activate("b");
    let removed = reg.remove("b").unwrap();
    assert_eq!(removed.hwnd, 2);
    assert_eq!(reg.active_id(), Some("a"));
    reg.remove("a");
    assert_eq!(reg.active_id(), Some("c"));
    reg.remove("c");
    assert_eq!(reg.state(), PanelState { apps: vec![], active: None, free: vec![] });
}

#[test]
fn closing_an_inactive_entry_keeps_the_active_one() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.remove("a");
    assert_eq!(reg.active_id(), Some("b"));
}

#[test]
fn drain_returns_every_entry_with_its_saved_geometry_so_all_can_be_released() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    let all = reg.drain();
    assert_eq!(all.iter().map(|e| e.hwnd).collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(all[0].saved, Saved { x: 10, y: 20, width: 800, height: 600 });
    assert!(reg.state().apps.is_empty());
}

#[test]
fn prune_drops_entries_whose_window_is_gone() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.prune(|hwnd| hwnd == 1);
    assert_eq!(reg.state(), PanelState { apps: vec!["a".into()], active: Some("a".into()), free: vec![] });
}

// Follow mode: the window stays top-level, so the dock box (client relative) is moved to screen
// pixels by the client origin, and a pure planner decides what to do on each tick.
fn rect(x: i32, y: i32, width: i32, height: i32) -> PhysicalRect {
    PhysicalRect { x, y, width, height }
}

fn wanted(hwnd: Option<isize>, shown: bool, minimized: bool, screen: Option<PhysicalRect>) -> Wanted {
    Wanted { hwnd, shown, main_minimized: minimized, screen, fullscreen: false, app_minimized: false, live: None, fitted: false, restore: false, free: None, moving: false, drag_ended: false }
}

#[test]
fn dock_box_moves_to_screen_pixels_by_the_client_origin() {
    assert_eq!(to_screen(rect(985, 134, 455, 766), (100, 40)), rect(1085, 174, 455, 766));
}

#[test]
fn first_tick_places_shows_and_raises_the_window() {
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(&Applied::default(), &wanted(Some(7), true, false, Some(screen)));
    assert_eq!(plan, Plan { hide_others: true, hide: false, place: Some(screen), show: true, ..Plan::default() });
}

#[test]
fn unchanged_state_does_nothing() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(screen), ..Applied::default() };
    assert_eq!(plan_follow(&applied, &wanted(Some(7), true, false, Some(screen))), Plan::default());
}

#[test]
fn moving_the_main_window_replaces_the_window_without_reshowing() {
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(rect(10, 20, 300, 400)), ..Applied::default() };
    let moved = rect(60, 20, 300, 400);
    let plan = plan_follow(&applied, &wanted(Some(7), true, false, Some(moved)));
    assert_eq!(plan, Plan { place: Some(moved), ..Plan::default() });
}

#[test]
fn dock_resize_places_the_window_on_the_new_box() {
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(rect(10, 20, 300, 400)), ..Applied::default() };
    let wider = rect(-70, 20, 380, 400);
    assert_eq!(plan_follow(&applied, &wanted(Some(7), true, false, Some(wider))).place, Some(wider));
}

#[test]
fn switching_tabs_hides_the_others_and_places_the_new_window() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(screen), ..Applied::default() };
    let plan = plan_follow(&applied, &wanted(Some(8), true, false, Some(screen)));
    assert_eq!(plan, Plan { hide_others: true, hide: false, place: Some(screen), show: true, ..Plan::default() });
}

#[test]
fn minimised_main_window_hides_once() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(screen), ..Applied::default() };
    let plan = plan_follow(&applied, &wanted(Some(7), true, true, Some(screen)));
    assert_eq!(plan, Plan { hide: true, ..Plan::default() });
    let hidden = Applied { visible: false, ..applied };
    assert_eq!(plan_follow(&hidden, &wanted(Some(7), true, true, Some(screen))), Plan::default());
}

#[test]
fn restoring_the_main_window_shows_without_a_new_placement() {
    let screen = rect(10, 20, 300, 400);
    let hidden = Applied { hwnd: Some(7), visible: false, rect: Some(screen), ..Applied::default() };
    let plan = plan_follow(&hidden, &wanted(Some(7), true, false, Some(screen)));
    assert_eq!(plan, Plan { show: true, ..Plan::default() });
}

#[test]
fn dock_hidden_by_a_dialog_hides_and_no_active_app_hides() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(screen), ..Applied::default() };
    assert!(plan_follow(&applied, &wanted(Some(7), false, false, Some(screen))).hide);
    assert!(plan_follow(&applied, &wanted(None, true, false, Some(screen))).hide);
}

#[test]
fn restore_target_is_the_saved_geometry() {
    let saved = Saved { x: 10, y: 20, width: 800, height: 600 };
    assert_eq!(restore_geometry(&saved), PhysicalRect { x: 10, y: 20, width: 800, height: 600 });
}

// ---------------------------------------------------------------------------
// Full screen (an app that went full screen on its own, e.g. a video)
// ---------------------------------------------------------------------------

const MONITOR: PhysicalRect = PhysicalRect { x: 0, y: 0, width: 1920, height: 1080 };

#[test]
fn a_window_covering_the_monitor_is_full_screen() {
    assert!(is_fullscreen(MONITOR, MONITOR, Some(rect(1400, 100, 500, 800)), false));
    // Chromium's full screen rectangle can overshoot by the invisible frame.
    assert!(is_fullscreen(rect(-7, 0, 1934, 1087), MONITOR, None, false));
}

#[test]
fn a_window_on_the_dock_is_not_full_screen() {
    assert!(!is_fullscreen(rect(1393, 69, 514, 835), MONITOR, Some(rect(1400, 100, 500, 800)), false));
    // Maximised-looking but short of the monitor height (taskbar): not full screen.
    assert!(!is_fullscreen(rect(0, 0, 1920, 1040), MONITOR, None, false));
}

#[test]
fn a_dock_as_big_as_the_monitor_does_not_count_as_full_screen() {
    assert!(!is_fullscreen(MONITOR, MONITOR, Some(MONITOR), false));
}

fn fullscreen_wanted(hwnd: isize, screen: PhysicalRect) -> Wanted {
    Wanted { fullscreen: true, ..wanted(Some(hwnd), true, false, Some(screen)) }
}

#[test]
fn going_full_screen_suspends_once_and_never_places() {
    let screen = rect(10, 20, 300, 400);
    let applied = Applied { hwnd: Some(7), visible: true, rect: Some(screen), ..Applied::default() };
    let plan = plan_follow(&applied, &fullscreen_wanted(7, screen));
    assert_eq!(plan, Plan { suspend: true, ..Plan::default() });
    assert_eq!(plan.place, None);
}

#[test]
fn while_full_screen_the_loop_leaves_the_window_alone_even_when_the_dock_moves() {
    let suspended = Applied { hwnd: Some(7), visible: true, rect: None, suspended: true, ..Applied::default() };
    let moved = rect(60, 20, 300, 400);
    assert_eq!(plan_follow(&suspended, &fullscreen_wanted(7, moved)), Plan::default());
}

#[test]
fn leaving_full_screen_places_the_window_on_the_dock_again() {
    let suspended = Applied { hwnd: Some(7), visible: true, rect: None, suspended: true, ..Applied::default() };
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(&suspended, &wanted(Some(7), true, false, Some(screen)));
    assert_eq!(plan, Plan { place: Some(screen), ..Plan::default() });
}

#[test]
fn full_screen_window_that_was_hidden_is_shown_without_placement() {
    let hidden = Applied { hwnd: Some(7), visible: false, rect: None, suspended: false, ..Applied::default() };
    let plan = plan_follow(&hidden, &fullscreen_wanted(7, rect(10, 20, 300, 400)));
    assert_eq!(plan, Plan { suspend: true, show: true, ..Plan::default() });
}

#[test]
fn switching_to_another_tab_while_the_old_one_is_full_screen_places_the_new_one() {
    let suspended = Applied { hwnd: Some(7), visible: true, rect: None, suspended: true, ..Applied::default() };
    let screen = rect(10, 20, 300, 400);
    let plan = plan_follow(&suspended, &wanted(Some(8), true, false, Some(screen)));
    assert_eq!(plan, Plan { hide_others: true, place: Some(screen), show: true, ..Plan::default() });
}

#[test]
fn hiding_wins_over_full_screen() {
    let suspended = Applied { hwnd: Some(7), visible: true, rect: None, suspended: true, ..Applied::default() };
    let wanted = Wanted { fullscreen: true, ..wanted(Some(7), true, true, Some(rect(10, 20, 300, 400))) };
    assert!(plan_follow(&suspended, &wanted).hide);
}

#[test]
fn the_no_new_window_message_tells_the_user_what_to_do() {
    assert!(NO_NEW_WINDOW_MESSAGE.contains("already open"));
    assert!(NO_NEW_WINDOW_MESSAGE.contains("close"));
}

// ---------------------------------------------------------------------------
// Drift: the window or its clip changed behind our back (maximise/restore of either window)
// ---------------------------------------------------------------------------

#[test]
fn a_maximised_window_that_overshoots_the_monitor_is_not_full_screen() {
    // A maximised window (Chromium remembered it, or the user pressed its button) overshoots the
    // monitor by the invisible frame, exactly like a real full screen one; only the state tells them apart.
    assert!(!is_fullscreen(rect(-8, -8, 1936, 1096), MONITOR, None, true));
    assert!(is_fullscreen(rect(-8, -8, 1936, 1096), MONITOR, None, false));
}

fn placed(outer: PhysicalRect, clip: PhysicalRect) -> Placed {
    Placed { outer, clip }
}

fn settled(screen: PhysicalRect, outer: PhysicalRect, clip: PhysicalRect) -> Applied {
    Applied { hwnd: Some(7), visible: true, rect: Some(screen), placed: Some(placed(outer, clip)), ..Applied::default() }
}

fn seen(screen: PhysicalRect, live: Live) -> Wanted {
    Wanted { live: Some(live), ..wanted(Some(7), true, false, Some(screen)) }
}

#[test]
fn a_window_exactly_as_placed_is_left_alone() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = Live { outer, clip: Some(clip), zoomed: false };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, live)), Plan::default());
}

#[test]
fn a_lost_clip_region_is_put_back_on_the_same_box() {
    // Chromium resets the window region on its own resize handling; the box did not change.
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = Live { outer, clip: None, zoomed: false };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place, Some(screen));
}

#[test]
fn a_changed_clip_region_is_put_back() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = Live { outer, clip: Some(rect(0, 0, 316, 508)), zoomed: false };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place, Some(screen));
}

#[test]
fn a_window_moved_or_resized_by_the_page_is_placed_again() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let moved = Live { outer: rect(500, 300, 316, 508), clip: Some(clip), zoomed: false };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, moved)).place, Some(screen));
    let resized = Live { outer: rect(2, -80, 1936, 1096), clip: Some(clip), zoomed: false };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, resized)).place, Some(screen));
}

#[test]
fn a_maximised_app_window_is_placed_again_even_when_its_rectangle_matches() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = Live { outer, clip: Some(clip), zoomed: true };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place, Some(screen));
}

#[test]
fn drift_never_places_while_suspended_hidden_or_switching() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let lost = Live { outer, clip: None, zoomed: false };
    // Full screen: the page owns the window.
    let suspended = Applied { suspended: true, rect: None, ..settled(screen, outer, clip) };
    let full = Wanted { fullscreen: true, ..seen(screen, lost) };
    assert_eq!(plan_follow(&suspended, &full).place, None);
    // Hidden by a dialog or a minimised main window: nothing is placed.
    let hidden = Applied { visible: false, ..settled(screen, outer, clip) };
    assert_eq!(plan_follow(&hidden, &seen(screen, lost)).place, None);
}

#[test]
fn maximising_and_restoring_the_main_window_replaces_and_clips_on_every_size() {
    // Dock grows with the maximised main window and shrinks back; the app window is never taken
    // for full screen, the clip is never dropped, and each new box is placed exactly once.
    let (small, big) = (rect(865, 134, 575, 767), rect(1938, 134, 575, 1306));
    let (small_outer, big_outer) = (rect(857, 32, 591, 877), rect(1930, 32, 591, 1416));
    let (small_clip, big_clip) = (rect(8, 102, 575, 767), rect(8, 102, 575, 1306));
    let mut applied = settled(small, small_outer, small_clip);
    for (screen, outer, clip) in [(big, big_outer, big_clip), (small, small_outer, small_clip), (big, big_outer, big_clip)] {
        let before = Live { outer: applied.placed.unwrap().outer, clip: Some(applied.placed.unwrap().clip), zoomed: false };
        let plan = plan_follow(&applied, &seen(screen, before));
        assert_eq!(plan, Plan { place: Some(screen), ..Plan::default() });
        applied = settled(screen, outer, clip);
        let after = Live { outer, clip: Some(clip), zoomed: false };
        assert_eq!(plan_follow(&applied, &seen(screen, after)), Plan::default());
    }
}

// --- snapshot (still image shown while a dialog needs the area) ---

/// `w` x `h` BGRA image whose pixel (x, y) is [x, y, 7, 255].
fn gradient(w: i32, h: i32) -> Vec<u8> {
    let mut v = Vec::new();
    for y in 0..h {
        for x in 0..w {
            v.extend_from_slice(&[x as u8, y as u8, 7, 255]);
        }
    }
    v
}

#[test]
fn crop_keeps_only_the_requested_pixels() {
    let src = gradient(6, 4);
    let (w, h, out) = crop_bgra(&src, 6, 4, PhysicalRect { x: 2, y: 1, width: 3, height: 2 }).unwrap();
    assert_eq!((w, h), (3, 2));
    assert_eq!(out.len(), 3 * 2 * 4);
    assert_eq!(&out[0..4], &[2, 1, 7, 255]);
    assert_eq!(&out[out.len() - 4..], &[4, 2, 7, 255]);
}

#[test]
fn crop_is_clamped_to_the_source() {
    let src = gradient(6, 4);
    let (w, h, out) = crop_bgra(&src, 6, 4, PhysicalRect { x: -2, y: 3, width: 20, height: 20 }).unwrap();
    assert_eq!((w, h), (6, 1));
    assert_eq!(&out[0..4], &[0, 3, 7, 255]);
}

#[test]
fn crop_rejects_empty_or_mismatched_input() {
    let src = gradient(6, 4);
    assert!(crop_bgra(&src, 6, 4, PhysicalRect { x: 10, y: 0, width: 3, height: 3 }).is_none());
    assert!(crop_bgra(&src, 6, 4, PhysicalRect { x: 0, y: 0, width: 0, height: 3 }).is_none());
    assert!(crop_bgra(&src[..10], 6, 4, PhysicalRect { x: 0, y: 0, width: 3, height: 3 }).is_none());
}

#[test]
fn an_all_black_capture_counts_as_failed() {
    assert!(looks_blank(&vec![0u8; 64 * 64 * 4]));
    assert!(looks_blank(&[]));
    let mut img = vec![0u8; 64 * 64 * 4];
    img[(30 * 64 + 31) * 4 + 1] = 90;
    assert!(!looks_blank(&img));
    assert!(!looks_blank(&gradient(32, 32)));
}

#[test]
fn snapshot_payload_starts_with_little_endian_size() {
    let bytes = snapshot_bytes(3, 2, &[9u8; 24]);
    assert_eq!(&bytes[0..4], &3u32.to_le_bytes());
    assert_eq!(&bytes[4..8], &2u32.to_le_bytes());
    assert_eq!(bytes.len(), 8 + 24);
}

// --- lock discipline (A-2): no foreign window call under the panel lock, bounded waits on exit ---

use std::sync::mpsc;
use std::time::Duration;

#[test]
fn bounded_lock_gives_up_while_another_thread_holds_the_lock() {
    static HELD: Mutex<u8> = Mutex::new(0);
    let (held_tx, held_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let holder = std::thread::spawn(move || {
        let _guard = HELD.lock().unwrap();
        held_tx.send(()).unwrap();
        release_rx.recv().unwrap();
    });
    held_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let started = std::time::Instant::now();
    assert!(try_lock_for(&HELD, Duration::from_millis(100)).is_none());
    assert!(started.elapsed() < Duration::from_secs(1), "the wait must be bounded");
    release_tx.send(()).unwrap();
    holder.join().unwrap();
    assert!(try_lock_for(&HELD, Duration::from_millis(100)).is_some(), "free lock is taken at once");
}

#[test]
fn bounded_run_reports_a_blocked_call_instead_of_waiting_for_it() {
    let (release_tx, release_rx) = mpsc::channel::<()>();
    let started = std::time::Instant::now();
    let done = run_bounded(Duration::from_millis(100), move || {
        let _ = release_rx.recv(); // a hung browser window: never returns on its own
    });
    assert!(done.is_none());
    assert!(started.elapsed() < Duration::from_secs(1));
    drop(release_tx);
    assert_eq!(run_bounded(Duration::from_secs(2), || 7), Some(7));
}

#[test]
fn panel_lock_is_free_while_a_pass_makes_window_calls() {
    let (started_tx, started_rx) = mpsc::channel();
    let (go_tx, go_rx) = mpsc::channel::<()>();
    let pass = std::thread::spawn(move || {
        run_pass(move |_inputs, _driver| {
            started_tx.send(()).unwrap();
            go_rx.recv().unwrap(); // stands in for a window call that takes long
        });
    });
    started_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(PANEL.try_lock().is_ok(), "window calls must run outside the panel lock");
    go_tx.send(()).unwrap();
    pass.join().unwrap();
}

#[test]
fn rescue_file_stays_once_a_release_was_abandoned() {
    // exit calls release_all twice (window destroyed, then app exit): the second, empty call must
    // not delete the file the first (timed out) call left for the watchdog.
    assert!(!rescue_file_may_go(false, false), "release did not finish");
    assert!(rescue_file_may_go(true, false), "release finished");
    assert!(!rescue_file_may_go(true, true), "an earlier release was abandoned");
}

// --- z-order (A-3): the app window goes above yerminal, yerminal is never pushed down ---

const MAIN: isize = 100;
const APP: isize = 200;
const OTHER: isize = 300;

#[test]
fn nothing_to_do_while_the_app_window_is_already_directly_above_yerminal() {
    assert_eq!(z_action(MAIN, MAIN, APP, Some(APP)), ZAction::Keep);
    assert_eq!(z_action(APP, MAIN, APP, Some(APP)), ZAction::Keep);
}

#[test]
fn clicked_yerminal_stays_on_top_and_the_app_window_is_lifted_above_it() {
    // z-order: yerminal (clicked, on top) > other window > app window. Yerminal has no window
    // above it, so the app window goes to the very top; yerminal itself is not moved.
    assert_eq!(z_action(MAIN, MAIN, APP, None), ZAction::AppAboveMain { after: None });
    // A topmost window (taskbar) above yerminal: the app window goes right under it, still above yerminal.
    assert_eq!(z_action(MAIN, MAIN, APP, Some(OTHER)), ZAction::AppAboveMain { after: Some(OTHER) });
}

#[test]
fn clicked_app_window_pulls_yerminal_up_to_just_below_it() {
    assert_eq!(z_action(APP, MAIN, APP, Some(OTHER)), ZAction::MainBelowApp);
    assert_eq!(z_action(APP, MAIN, APP, None), ZAction::MainBelowApp);
}

#[test]
fn another_application_in_front_is_left_alone() {
    assert_eq!(z_action(OTHER, MAIN, APP, Some(OTHER)), ZAction::Keep);
    assert_eq!(z_action(0, MAIN, APP, None), ZAction::Keep, "no foreground window at all");
}

#[test]
fn yerminal_is_never_the_window_that_moves_when_it_is_in_front() {
    for prev in [None, Some(OTHER), Some(APP)] {
        assert!(!matches!(z_action(MAIN, MAIN, APP, prev), ZAction::MainBelowApp));
    }
}

// --- A-16: only windows of the launched browser that look like an app window are taken ---

fn other(mut w: TopWindow, f: impl FnOnce(&mut TopWindow)) -> TopWindow {
    f(&mut w);
    w
}

#[test]
fn a_new_window_of_another_program_is_never_taken() {
    // VS Code and other Electron apps use the same window class as Chromium.
    let vscode = other(window(9, "main.rs - Visual Studio Code"), |w| {
        w.exe = r"C:\Users\u\AppData\Local\Programs\Microsoft VS Code\Code.exe".into()
    });
    assert_eq!(pick_new_window(&[], &[vscode], CLASS, "YouTube Music", BROWSER), None);
}

#[test]
fn the_browser_path_is_compared_without_regard_to_case_or_slash_style() {
    let w = other(window(9, "Home / X"), |w| {
        w.exe = "c:/program files/bravesoftware/brave-browser/application/BRAVE.EXE".into()
    });
    assert_eq!(pick_new_window(&[], &[w], CLASS, "X", BROWSER), Some(9));
    assert!(same_path(r"C:\a\B.exe", "c:/a/b.exe"));
    assert!(!same_path(r"C:\a\b.exe", r"C:\a\c.exe"));
    assert!(!same_path("", ""), "an unknown image path never matches");
}

#[test]
fn browser_windows_that_are_not_app_windows_are_never_taken() {
    let devtools = window(3, "DevTools - example.com/");
    let popup = other(window(4, "Some page"), |w| w.style = 0x9600_0000); // WS_POPUP, no caption
    let tool = other(window(5, "Some page"), |w| w.ex_style = 0x0020_0180); // WS_EX_TOOLWINDOW
    let unknown_owner = other(window(6, "Some page"), |w| w.exe = String::new());
    assert_eq!(pick_new_window(&[], &[devtools, popup, tool, unknown_owner], CLASS, "X", BROWSER), None);
}

#[test]
fn a_minimised_app_window_is_not_repaired_and_is_placed_again_when_it_returns() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    // Windows reports (-32000, -32000) for a minimised window: that is no drift.
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: Some(clip), zoomed: false };
    let wanted = Wanted { app_minimized: true, ..seen(screen, gone) };
    let plan = plan_follow(&settled(screen, outer, clip), &wanted);
    assert_eq!((plan.place, plan.show, plan.hide), (None, false, false));
    assert!(plan.forget_placement);
    // Back again: the forgotten placement means one placement at the same box.
    let after = Applied { rect: None, placed: None, ..settled(screen, outer, clip) };
    let back = Live { outer, clip: Some(clip), zoomed: false };
    assert_eq!(plan_follow(&after, &seen(screen, back)).place, Some(screen));
}

#[test]
fn registry_refuses_an_id_that_is_already_hosted() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("music", 1)));
    assert!(!reg.add(entry("music", 2)));
    assert_eq!(reg.state(), PanelState { apps: vec!["music".into()], active: Some("music".into()), free: vec![] });
    assert_eq!(reg.hwnds(), vec![1]);
}

/// Measurement (real windows, run by hand): restoring a maximised window must not take the focus.
/// `cargo test restore_keeps_the_foreground -- --ignored --nocapture`
#[cfg(windows)]
#[test]
#[ignore]
fn restore_keeps_the_foreground_window() {
    use windows_sys::w;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    unsafe fn make(title: windows_sys::core::PCWSTR) -> isize {
        let h = CreateWindowExW(0, w!("STATIC"), title, WS_OVERLAPPEDWINDOW | WS_VISIBLE, 100, 100, 400, 300, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null());
        h as isize
    }
    let pause = || std::thread::sleep(std::time::Duration::from_millis(300));
    unsafe {
        let (hosted, other) = (make(w!("hosted")), make(w!("other")));
        for restore in [0, 1] {
            ShowWindow(hosted as _, SW_MAXIMIZE);
            pause();
            SetForegroundWindow(other as _);
            pause();
            let before = GetForegroundWindow() as isize;
            let bounds = PhysicalRect { x: 120, y: 120, width: 500, height: 400 };
            if restore == 0 {
                ShowWindow(hosted as _, SW_RESTORE);
            } else {
                imp::restore_without_focus(hosted, bounds);
            }
            pause();
            let after = GetForegroundWindow() as isize;
            println!("variant {restore}: zoomed={} foreground kept={} (other={other}, hosted={hosted}, now={after})", IsZoomed(hosted as _) != 0, before == after);
            if restore == 1 {
                assert!(before == after, "restore took the focus");
                assert!(IsZoomed(hosted as _) == 0, "window is still maximised");
            }
        }
        DestroyWindow(hosted as _);
        DestroyWindow(other as _);
    }
}

#[test]
fn a_placement_request_older_than_the_last_applied_one_is_ignored() {
    let mut last = 0u64;
    assert!(accept_place_seq(&mut last, 5));
    assert!(!accept_place_seq(&mut last, 4), "late arrival of an older rectangle");
    assert!(!accept_place_seq(&mut last, 5), "the same request twice");
    assert!(accept_place_seq(&mut last, 6));
    assert_eq!(last, 6);
}

// ---------------------------------------------------------------------------
// Own apps: window selection by the launched executable, process tree, native framing
// ---------------------------------------------------------------------------

const OWN_EXE: &str = r"C:\Windows\System32\charmap.exe";

fn own(hwnd: isize, title: &str) -> TopWindow {
    TopWindow {
        hwnd,
        pid: 500,
        class: "MyAppFrame".to_owned(),
        title: title.to_owned(),
        visible: true,
        has_owner: false,
        exe: OWN_EXE.to_owned(),
        style: 0x14CF_0000, // WS_OVERLAPPEDWINDOW | WS_VISIBLE | WS_CLIPSIBLINGS | WS_CLIPCHILDREN
        ex_style: 0x0004_0100,
    }
}

fn nobody(_: u32) -> bool {
    false
}

#[test]
fn an_own_app_window_is_the_new_window_of_the_launched_exe_whatever_its_class() {
    let after = [own(1, "Old"), own(9, "Character Map")];
    assert_eq!(pick_custom_window(&[1], &after, OWN_EXE, &mut nobody), Some(9));
}

#[test]
fn an_own_app_never_takes_a_window_of_another_executable() {
    let mut code = own(9, "main.rs - Visual Studio Code");
    code.exe = r"C:\Users\x\AppData\Local\Programs\Microsoft VS Code\Code.exe".to_owned();
    code.class = CLASS.to_owned();
    assert_eq!(pick_custom_window(&[], &[code], OWN_EXE, &mut nobody), None);
}

#[test]
fn an_own_app_ignores_windows_that_were_open_before_the_launch() {
    assert_eq!(pick_custom_window(&[9], &[own(9, "Character Map")], OWN_EXE, &mut nobody), None);
}

#[test]
fn an_own_app_skips_hidden_owned_untitled_tool_popup_and_devtools_windows() {
    let mut hidden = own(2, "A");
    hidden.visible = false;
    let mut owned = own(3, "A");
    owned.has_owner = true;
    let mut tool = own(4, "A");
    tool.ex_style |= WS_EX_TOOLWINDOW;
    let mut splash = own(5, "Splash");
    splash.style = WS_POPUP; // no caption, no frame
    let devtools = own(6, "DevTools - localhost");
    let after = [hidden, owned, own(7, ""), tool, splash, devtools];
    assert_eq!(pick_custom_window(&[], &after, OWN_EXE, &mut nobody), None);
    // The real window behind the splash screen is found.
    let with_main = [own(5, "Splash"), own(8, "Main window")];
    let mut splash_window = with_main.clone();
    splash_window[0].style = WS_POPUP;
    assert_eq!(pick_custom_window(&[], &splash_window, OWN_EXE, &mut nobody), Some(8));
}

#[test]
fn a_window_of_a_child_process_counts_when_the_launcher_hands_over() {
    // The started exe is only a stub; the window belongs to a process below it.
    let mut app = own(9, "Postman");
    app.exe = r"C:\Users\x\AppData\Local\Postman\app-11\Postman.exe".to_owned();
    app.pid = 77;
    assert_eq!(pick_custom_window(&[], &[app.clone()], OWN_EXE, &mut |pid| pid == 77), Some(9));
    assert_eq!(pick_custom_window(&[], &[app], OWN_EXE, &mut nobody), None);
}

#[test]
fn a_window_of_the_launched_exe_wins_over_one_found_by_the_process_tree() {
    let mut child = own(4, "Child");
    child.exe = r"C:\Other\child.exe".to_owned();
    child.pid = 77;
    let after = [child, own(9, "Main")];
    assert_eq!(pick_custom_window(&[], &after, OWN_EXE, &mut |pid| pid == 77), Some(9));
}

#[test]
fn ancestry_follows_parents_up_to_the_launched_process() {
    let parents = |pid: u32| match pid {
        30 => Some(20),
        20 => Some(10),
        _ => None,
    };
    assert!(descends_from(30, 10, &parents));
    assert!(descends_from(10, 10, &parents));
    assert!(!descends_from(30, 99, &parents));
    assert!(!descends_from(5, 10, &parents));
}

#[test]
fn ancestry_stops_on_a_parent_cycle() {
    let cyclic = |pid: u32| Some(if pid == 1 { 2 } else { 1 });
    assert!(!descends_from(1, 99, &cyclic));
}

#[test]
fn a_native_window_has_no_band_above_its_client_area() {
    // Title bar and frame are non-client: the insets already hold them and no extra band is cut.
    assert_eq!(own_band(None, 31), 0);
    // A Chromium based app with a normal frame: the page widget starts at the client top.
    assert_eq!(own_band(Some(38), 38), 0);
    // An app that draws its own bar inside the client area keeps what the widget measures.
    assert_eq!(own_band(Some(38 + 40), 38), 40);
    assert_eq!(own_band(Some(10), 38), 0);
}

#[test]
fn a_native_window_is_placed_so_that_its_client_area_covers_the_dock() {
    // Outer 816x639 with an 8 px frame, 31 px title bar: insets from the live window.
    let insets = measure_insets(rect(100, 100, 816, 639), (108, 131), (800, 600));
    let dock = rect(1000, 112, 380, 700);
    let (outer, visible) = hosted_frame(dock, insets, own_band(None, insets.top));
    assert_eq!((visible.x, visible.y, visible.width, visible.height), (8, 31, 380, 700));
    // The clip region starts at the client area, so the title bar and frame are cut away.
    assert_eq!((outer.x + visible.x, outer.y + visible.y), (dock.x, dock.y));
}

#[test]
fn own_apps_have_their_own_messages_and_flag_on_the_entry() {
    assert!(NO_OWN_WINDOW_MESSAGE.contains("already be open"));
    let mut e = entry("custom-1", 5);
    e.custom = true;
    assert!(e.custom && !entry("x", 6).custom);
}

/// Measurement (a real classic Win32 app, run by hand):
/// `cargo test own_app_measurement -- --ignored --nocapture`
/// Starts charmap.exe, places it on a dock box by its client area, reads the numbers back, lets the
/// rescue code (what the watchdog runs) give the window back and closes the one it started.
#[cfg(windows)]
#[test]
#[ignore]
fn own_app_measurement_on_a_classic_window() {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, GetWindowRgnBox};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowRect, GetWindowThreadProcessId, IsWindow, IsWindowVisible, PostMessageW, WM_CLOSE};
    let exe = PathBuf::from(r"C:\Windows\System32\charmap.exe");
    let started = std::time::Instant::now();
    let hwnd = imp::obtain_own_window(&exe, &[]).expect("window found");
    println!("window found in {:?}: hwnd={hwnd}", started.elapsed());
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd as _, &mut pid) };
    let image = imp::process_image(pid);
    println!("pid={pid} image={image}");
    assert!(same_path(&image, &exe.to_string_lossy()), "found window must belong to charmap");

    let saved = imp::capture(hwnd);
    println!("saved outer: {saved:?}");
    let dock = rect(900, 150, 640, 520);
    let (band, placed) = imp::place_window(hwnd, dock, 1.0, Hosting::Own, false);
    let live = imp::live_state(hwnd).unwrap();
    let (mut client, mut origin) = (RECT { left: 0, top: 0, right: 0, bottom: 0 }, POINT { x: 0, y: 0 });
    unsafe {
        GetClientRect(hwnd as _, &mut client);
        ClientToScreen(hwnd as _, &mut origin);
    }
    println!("band={band} placed={placed:?}");
    println!("outer={:?} clip={:?}", live.outer, live.clip);
    println!("client origin=({}, {}) size={}x{} (dock {:?})", origin.x, origin.y, client.right, client.bottom, dock);
    let clip = live.clip.expect("region set");
    println!("visible area on screen = ({}, {}) {}x{}", live.outer.x + clip.x, live.outer.y + clip.y, clip.width, clip.height);
    assert_eq!(band, 0, "a native window has no band inside its client area");
    assert_eq!((live.outer.x + clip.x, live.outer.y + clip.y), (origin.x, origin.y), "region starts at the client area");
    assert_eq!((clip.width, clip.height), (client.right, client.bottom), "region is the client area");
    println!("title bar hidden: client top {} > outer top {}", origin.y, live.outer.y);

    // What the watchdog does after yerminal died: give the window back from the state file.
    let dir = std::env::temp_dir().join(format!("yerminal-own-measure-{pid}"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("rescue.json");
    let record = app_panel_rescue::RescueWindow {
        hwnd,
        pid,
        class: "(read live)".to_owned(),
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
        backdrop: None,
        hidden: false,
    };
    let mut class_buf = [0u16; 256];
    let len = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW(hwnd as _, class_buf.as_mut_ptr(), 256) } as usize;
    let class = String::from_utf16_lossy(&class_buf[..len]);
    println!("class={class}");
    let record = app_panel_rescue::RescueWindow { class, ..record };
    app_panel_rescue::write_atomic(&file, &app_panel_rescue::RescueFile { owner_pid: 1, owner_started: 0, windows: vec![record] }).unwrap();
    app_panel_rescue::rescue_file(&file);
    std::thread::sleep(Duration::from_millis(300));
    let after = imp::live_state(hwnd).unwrap();
    println!("after rescue: outer={:?} clip={:?} (saved {saved:?})", after.outer, after.clip);
    assert!(after.clip.is_none(), "region removed");
    assert_eq!((after.outer.x, after.outer.y, after.outer.width, after.outer.height), (saved.x, saved.y, saved.width, saved.height));
    assert!(unsafe { IsWindowVisible(hwnd as _) } != 0);

    // Place again and release the normal way (what closing the dock tab or exiting yerminal does).
    imp::place_window(hwnd, dock, 1.0, Hosting::Own, false);
    imp::release(&Entry { id: "custom-test".to_owned(), hwnd, saved, custom: true, mode: app_panel_apps::WindowMode::default(), free: None });
    let released = imp::live_state(hwnd).unwrap();
    println!("after release: outer={:?} clip={:?}", released.outer, released.clip);
    assert!(released.clip.is_none());
    assert_eq!((released.outer.x, released.outer.y), (saved.x, saved.y));

    // Close only the window this test started (identity checked above).
    unsafe { PostMessageW(hwnd as _, WM_CLOSE, 0, 0) };
    std::thread::sleep(Duration::from_millis(600));
    println!("window gone: {}", unsafe { IsWindow(hwnd as _) } == 0);
    let _ = std::fs::remove_dir_all(&dir);
    let _ = (GetWindowRect as unsafe extern "system" fn(_, _) -> _, GetWindowRgnBox as unsafe extern "system" fn(_, _) -> _);
}

// Measured on charmap.exe (2026-11-27): a classic dialog-style main window has WS_POPUP together with
// the full caption (style 0x94CA004C, class #32770); only popups without a caption are splash screens or menus.
#[test]
fn a_dialog_style_main_window_with_a_caption_is_an_own_app_window() {
    let mut dialog = own(9, "Character Map");
    dialog.class = "#32770".to_owned();
    dialog.style = 0x94CA_004C;
    dialog.ex_style = 0x0001_0100;
    assert_eq!(pick_custom_window(&[], &[dialog], OWN_EXE, &mut nobody), Some(9));
    let mut popup_without_caption = own(8, "Menu");
    popup_without_caption.style = WS_POPUP | WS_THICKFRAME;
    assert_eq!(pick_custom_window(&[], &[popup_without_caption], OWN_EXE, &mut nobody), None);
}

/// A launcher (the Android emulator) starts the real program as its child and may exit: the
/// child's recorded parent is still the launched pid, so its window is found while the launcher's
/// own table entry is gone. A grandchild whose middle process left the table is not found (known limit).
#[test]
fn a_child_of_an_exited_launcher_is_still_in_the_tree() {
    let launcher = 10;
    let qemu = 40;
    let table = |pid: u32| if pid == qemu { Some(launcher) } else { None };
    assert!(descends_from(qemu, launcher, &table));
    let grandchild = |pid: u32| if pid == 50 { Some(41) } else { None };
    assert!(!descends_from(50, launcher, &grandchild));
}

// ---------------------------------------------------------------------------
// Fit mode: a window that keeps its own aspect ratio (an Android emulator) is fitted into the
// dock box instead of being forced to fill it
// ---------------------------------------------------------------------------

#[test]
fn a_portrait_phone_is_fitted_by_height_and_centred_horizontally() {
    // Measured: the emulator client area is 411x914 (0.4497); in a 900x600 box it ends up 270 wide.
    let content = rect(700, 250, 900, 600);
    assert_eq!(fit_within(content, 411.0 / 914.0), rect(1015, 250, 270, 600));
}

#[test]
fn a_landscape_tablet_is_fitted_by_width_and_centred_vertically() {
    assert_eq!(fit_within(rect(0, 0, 400, 600), 1.6), rect(0, 175, 400, 250));
}

#[test]
fn a_square_window_in_a_wide_box_is_centred_with_equal_sides() {
    assert_eq!(fit_within(rect(10, 20, 500, 300), 1.0), rect(110, 20, 300, 300));
}

#[test]
fn a_box_with_the_same_ratio_is_filled_exactly() {
    assert_eq!(fit_within(rect(5, 6, 800, 400), 2.0), rect(5, 6, 800, 400));
}

#[test]
fn a_very_narrow_dock_shrinks_the_window_to_the_width_and_keeps_the_ratio() {
    // Never wider than the box: the height follows the width, centred vertically.
    let fitted = fit_within(rect(100, 0, 50, 800), 0.45);
    assert_eq!((fitted.x, fitted.width, fitted.height), (100, 50, 111));
    assert_eq!(fitted.y, (800 - 111) / 2);
}

#[test]
fn a_very_wide_dock_leaves_equal_gaps_on_both_sides() {
    let fitted = fit_within(rect(0, 0, 3000, 400), 0.45);
    assert_eq!((fitted.x, fitted.y, fitted.width, fitted.height), (1410, 0, 180, 400));
}

#[test]
fn a_missing_or_invalid_ratio_fills_the_box() {
    let content = rect(1, 2, 300, 400);
    for aspect in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 1e-12, 1e12] {
        assert_eq!(fit_within(content, aspect), content, "aspect {aspect}");
    }
}

#[test]
fn an_empty_box_stays_empty() {
    assert_eq!(fit_within(rect(4, 5, 0, 0), 0.5), rect(4, 5, 0, 0));
    assert_eq!(fit_within(rect(4, 5, 0, 300), 0.5), rect(4, 5, 0, 300));
    assert_eq!(fit_within(rect(4, 5, 300, 0), 0.5), rect(4, 5, 300, 0));
}

#[test]
fn fitting_rounds_to_whole_pixels_and_never_leaves_the_box() {
    for aspect in [0.3, 0.4497, 0.5625, 0.75, 1.0, 1.333, 1.7777, 2.1, 3.0] {
        for (w, h) in [(37, 91), (455, 767), (575, 1306), (900, 600), (1, 1), (2, 900), (900, 2)] {
            let content = rect(13, 29, w, h);
            let r = fit_within(content, aspect);
            assert!(r.width >= 1 && r.height >= 1, "{aspect} {w}x{h}: {r:?}");
            assert!(r.x >= content.x && r.y >= content.y, "{aspect} {w}x{h}: {r:?}");
            assert!(r.x + r.width <= content.x + w && r.y + r.height <= content.y + h, "{aspect} {w}x{h}: {r:?}");
            // One dimension is the whole box, the other is within a pixel of the exact value.
            assert!(r.width == w || r.height == h, "{aspect} {w}x{h}: {r:?}");
            let by_width = (r.height as f64 - r.width as f64 / aspect).abs();
            let by_height = (r.width as f64 - r.height as f64 * aspect).abs();
            // A 1 px dimension cannot keep any ratio; everything else stays within a pixel.
            if r.width > 1 && r.height > 1 {
                assert!(by_width <= 1.0 || by_height <= 1.0, "{aspect} {w}x{h}: {r:?}");
            }
        }
    }
}

#[test]
fn the_live_ratio_comes_from_the_visible_size() {
    assert_eq!(aspect_of(411, 914), Some(411.0 / 914.0));
    assert_eq!(aspect_of(0, 914), None);
    assert_eq!(aspect_of(411, 0), None);
    assert_eq!(aspect_of(-3, 10), None);
}

fn live_at(outer: PhysicalRect, clip: PhysicalRect) -> Live {
    Live { outer, clip: Some(clip), zoomed: false }
}

#[test]
fn a_window_that_shrinks_itself_after_the_placement_is_fitted_once() {
    // The emulator keeps the height and gives back width to keep its ratio (916 -> 286 wide).
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(692, 219, 916, 639), rect(8, 31, 900, 600));
    let shrunk = live_at(rect(692, 219, 286, 639), clip);
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, shrunk));
    assert_eq!(plan.place, Some(screen));
    assert!(plan.fit);
}

#[test]
fn a_window_that_is_only_moved_or_loses_its_clip_is_not_taken_for_a_locked_ratio() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let moved = live_at(rect(500, 300, 316, 508), clip);
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, moved));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
    let lost = Live { outer, clip: None, zoomed: false };
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, lost));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

#[test]
fn a_window_that_grows_or_is_maximised_is_not_taken_for_a_locked_ratio() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let grown = live_at(rect(2, -80, 1936, 1096), clip);
    assert!(!plan_follow(&settled(screen, outer, clip), &seen(screen, grown)).fit);
    let maximised = Live { outer: rect(2, -80, 100, 100), clip: Some(clip), zoomed: true };
    assert!(!plan_follow(&settled(screen, outer, clip), &seen(screen, maximised)).fit);
}

#[test]
fn fit_mode_stays_on_for_every_later_placement_of_the_same_window() {
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    let applied = Applied { fit: true, ..settled(screen, outer, clip) };
    // The dock changed.
    let wider = rect(700, 250, 1000, 600);
    let plan = plan_follow(&applied, &seen(wider, live_at(outer, clip)));
    assert_eq!((plan.place, plan.fit), (Some(wider), true));
    // The window was moved behind our back.
    let moved = live_at(rect(0, 0, 286, 639), clip);
    let plan = plan_follow(&applied, &seen(screen, moved));
    assert_eq!((plan.place, plan.fit), (Some(screen), true));
    // Even a real size change keeps fit mode: it never flips back to filling.
    let plan = plan_follow(&applied, &seen(screen, live_at(rect(1007, 219, 400, 639), clip)));
    assert_eq!((plan.place, plan.fit), (Some(screen), true));
}

#[test]
fn fit_mode_ignores_a_pixel_or_two_of_rounding_so_it_never_repairs_in_a_loop() {
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    let applied = Applied { fit: true, ..settled(screen, outer, clip) };
    for (dw, dh) in [(1, 0), (-1, 0), (0, 1), (2, -2), (-2, 2)] {
        let live = live_at(rect(1007, 219, 286 + dw, 639 + dh), clip);
        assert_eq!(plan_follow(&applied, &seen(screen, live)), Plan::default(), "{dw},{dh}");
    }
    // Three pixels is a real change.
    let live = live_at(rect(1007, 219, 289, 639), clip);
    assert_eq!(plan_follow(&applied, &seen(screen, live)).place, Some(screen));
}

#[test]
fn fill_mode_has_no_slack_so_a_one_pixel_change_is_still_repaired() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = live_at(rect(2, -80, 317, 508), clip);
    assert_eq!(plan_follow(&settled(screen, outer, clip), &seen(screen, live)).place, Some(screen));
}

#[test]
fn fit_mode_belongs_to_one_window_and_resets_when_another_window_takes_over() {
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    let applied = Applied { fit: true, ..settled(screen, outer, clip) };
    let other = Wanted { hwnd: Some(8), ..seen(screen, live_at(outer, clip)) };
    let plan = plan_follow(&applied, &other);
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

#[test]
fn a_settled_fitted_window_costs_nothing_and_a_hide_show_cycle_keeps_the_mode() {
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    let applied = Applied { fit: true, ..settled(screen, outer, clip) };
    assert_eq!(plan_follow(&applied, &seen(screen, live_at(outer, clip))), Plan::default());
    // Hidden by a dialog: the mode is kept, and showing it again places it in fit mode.
    let hidden = Applied { visible: false, rect: None, placed: None, ..applied };
    let plan = plan_follow(&hidden, &seen(screen, live_at(outer, clip)));
    assert_eq!((plan.place, plan.show, plan.fit), (Some(screen), true, true));
}

#[test]
fn a_window_that_fights_the_placement_is_repaired_at_most_once_in_fit_mode() {
    // Whole sequence: fill placement, the window shrinks itself, one fit placement, then calm.
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(692, 219, 916, 639), rect(8, 31, 900, 600));
    let mut applied = settled(screen, outer, clip);
    let shrunk = live_at(rect(692, 219, 286, 639), clip);
    let plan = plan_follow(&applied, &seen(screen, shrunk));
    assert!(plan.fit && plan.place.is_some());
    // The fit placement asked for the ratio-correct size; the window now matches what was read back.
    let (fit_outer, fit_clip) = (rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    applied = Applied { fit: plan.fit, placed: Some(placed(fit_outer, fit_clip)), ..applied };
    for _ in 0..5 {
        assert_eq!(plan_follow(&applied, &seen(screen, live_at(fit_outer, fit_clip))), Plan::default());
    }
}

#[test]
fn only_shrinking_in_place_counts_as_resisting_the_placement() {
    let asked = rect(692, 219, 916, 639);
    assert!(resisted(asked, rect(692, 219, 286, 639)));
    assert!(resisted(asked, rect(692, 219, 916, 400)));
    assert!(!resisted(asked, asked));
    assert!(!resisted(asked, rect(692, 219, 1000, 639)));
    assert!(!resisted(asked, rect(692, 219, 286, 900)));
}

// An emulator keeps its ratio, and its side toolbar is a separate tool window owned by it (#70).

#[test]
fn a_window_fitted_before_is_fitted_again_when_its_tab_comes_back() {
    // Another tab (window 8) was active; window 7 was fitted earlier, so it must not be stretched
    // over the whole box first (the emulator would answer by resizing itself all over again).
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(1007, 219, 286, 639), rect(8, 31, 270, 600));
    let applied = Applied { hwnd: Some(8), ..settled(screen, outer, clip) };
    let back = Wanted { fitted: true, ..seen(screen, live_at(outer, clip)) };
    let plan = plan_follow(&applied, &back);
    assert_eq!((plan.place, plan.show, plan.hide_others, plan.fit), (Some(screen), true, true, true));
}

#[test]
fn a_window_never_fitted_still_fills_the_dock_when_its_tab_comes_back() {
    let (screen, outer, clip) = (rect(700, 250, 900, 600), rect(692, 219, 916, 639), rect(8, 31, 900, 600));
    let applied = Applied { hwnd: Some(8), ..settled(screen, outer, clip) };
    let plan = plan_follow(&applied, &seen(screen, live_at(outer, clip)));
    assert_eq!((plan.place, plan.fit), (Some(screen), false));
}

fn owned(hwnd: isize, owner: isize, visible: bool, ex_style: u32) -> OwnedWindow {
    OwnedWindow { hwnd, owner, visible, ex_style }
}

#[test]
fn the_side_toolbar_of_a_hosted_window_is_found_by_its_owner_and_tool_style() {
    let list = [
        owned(11, 7, true, 0x80),  // the emulator side toolbar: an owned tool window
        owned(12, 7, true, 0x100), // an owned window that is not a tool window (a dialog)
        owned(13, 9, true, 0x80),  // a tool window of another program
        owned(14, 7, false, 0x80), // hidden by its own program: never shown by us later
        owned(15, 0, true, 0x80),  // a tool window without an owner
    ];
    assert_eq!(side_tools(7, &list), vec![11]);
    assert!(side_tools(0, &list).is_empty());
}

#[test]
fn side_toolbars_hidden_once_stay_remembered_until_released() {
    // A hidden toolbar is invisible on the next look, so it is kept from the earlier one.
    let mut known = vec![11];
    remember_tools(&mut known, &[]);
    remember_tools(&mut known, &[11, 16]);
    assert_eq!(known, vec![11, 16]);
}

// The page widget (Chrome_RenderWidgetHostHWND) that tells where the page starts is removed by
// Chromium a few seconds after the page loads. Measured on a signed-in profile at 100%: the band
// was 34 px while the widget existed, and the 31 px fallback then left a strip of the caption (#71).

#[test]
fn a_measured_band_is_kept_only_when_it_is_plausible() {
    assert_eq!(measured_band(Some(34), 0), Some(34));
    assert_eq!(measured_band(Some(36), 2), Some(34));
    assert_eq!(measured_band(None, 0), None);
    assert_eq!(measured_band(Some(0), 2), None);
}

#[test]
fn the_remembered_band_is_used_once_the_page_widget_is_gone() {
    assert_eq!(top_band_known(None, 0, 1.0, Some((34, 1.0))), 34);
}

#[test]
fn a_live_measurement_wins_over_the_remembered_band() {
    // An infobar appeared: the live widget offset is the truth.
    assert_eq!(top_band_known(Some(70), 0, 1.0, Some((34, 1.0))), 70);
}

#[test]
fn a_remembered_band_follows_a_scale_change() {
    assert_eq!(top_band_known(None, 0, 1.5, Some((34, 1.0))), 51);
}

#[test]
fn without_any_measurement_the_scaled_caption_is_still_the_fallback() {
    assert_eq!(top_band_known(None, 0, 1.0, None), 31);
    assert_eq!(top_band_known(Some(0), 0, 1.5, None), 47);
}

// Browser app windows keep their own caption by default (#72): the whole window, caption
// included, sits on the dock box. Cropping the band above the page is a non-default mode.

#[test]
fn ready_made_apps_show_their_caption_by_default() {
    for app in app_panel_apps::BUILTIN_APPS.iter() {
        assert_eq!(app.mode, app_panel_apps::WindowMode::Caption, "{}", app.id);
    }
    assert_eq!(app_panel_apps::WindowMode::default(), app_panel_apps::WindowMode::Caption);
}

#[test]
fn a_window_that_shows_its_caption_has_no_band_to_crop() {
    // A live page widget 34 px below the top and a remembered band: neither is cropped.
    assert_eq!(hosted_band(Hosting::Caption, Some(34), 0, 1.0, Some((34, 1.0))), 0);
    assert_eq!(hosted_band(Hosting::Caption, None, 0, 1.5, None), 0);
}

#[test]
fn the_crop_mode_still_crops_the_band_above_the_page() {
    assert_eq!(hosted_band(Hosting::Crop, Some(34), 0, 1.0, None), 34);
    assert_eq!(hosted_band(Hosting::Crop, None, 0, 1.0, Some((34, 1.0))), 34);
    assert_eq!(hosted_band(Hosting::Crop, None, 0, 1.0, None), 31);
}

#[test]
fn own_apps_keep_their_client_area_band() {
    assert_eq!(hosted_band(Hosting::Own, Some(40), 30, 1.0, None), 10);
    assert_eq!(hosted_band(Hosting::Own, None, 30, 1.0, None), 0);
}

#[test]
fn the_hosting_follows_the_app_kind_and_its_window_mode() {
    use app_panel_apps::WindowMode;
    assert_eq!(Hosting::of(true, WindowMode::Caption), Hosting::Own);
    assert_eq!(Hosting::of(true, WindowMode::Crop), Hosting::Own);
    assert_eq!(Hosting::of(false, WindowMode::Caption), Hosting::Caption);
    assert_eq!(Hosting::of(false, WindowMode::Crop), Hosting::Crop);
}

// The caption's minimize button (#72): the window is left minimised (not fought back), and a click
// on its tab, or switching to it, restores it without focus and places it on the dock again.

#[test]
fn a_click_on_the_tab_of_a_minimised_window_restores_and_places_it() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: Some(clip), zoomed: false };
    let after_minimise = Applied { rect: None, placed: None, ..settled(screen, outer, clip) };
    let wanted = Wanted { app_minimized: true, restore: true, ..seen(screen, gone) };
    let plan = plan_follow(&after_minimise, &wanted);
    assert!(plan.restore);
    assert_eq!((plan.place, plan.show, plan.hide), (Some(screen), true, false));
}

#[test]
fn switching_to_the_tab_of_a_minimised_window_restores_it() {
    let screen = rect(10, 20, 300, 400);
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: None, zoomed: false };
    let other_tab = Applied { hwnd: Some(8), visible: true, rect: Some(screen), ..Applied::default() };
    let wanted = Wanted { app_minimized: true, ..seen(screen, gone) };
    let plan = plan_follow(&other_tab, &wanted);
    assert!(plan.restore);
    assert!(plan.hide_others);
    assert_eq!((plan.place, plan.show), (Some(screen), true));
}

#[test]
fn a_minimised_window_is_not_restored_without_a_request() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: Some(clip), zoomed: false };
    let after_minimise = Applied { rect: None, placed: None, ..settled(screen, outer, clip) };
    let plan = plan_follow(&after_minimise, &Wanted { app_minimized: true, ..seen(screen, gone) });
    assert!(!plan.restore);
    assert_eq!((plan.place, plan.show), (None, false));
}

#[test]
fn a_restore_request_on_a_normal_window_changes_nothing() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(2, -80, 316, 508), rect(8, 102, 300, 400));
    let live = Live { outer, clip: Some(clip), zoomed: false };
    let wanted = Wanted { restore: true, ..seen(screen, live) };
    assert_eq!(plan_follow(&settled(screen, outer, clip), &wanted), Plan::default());
}

#[test]
fn a_restore_request_is_taken_once() {
    let mut requested = true;
    assert!(take_restore(&mut requested));
    assert!(!take_restore(&mut requested));
}

// The caption's close button (#72): a hosted window that went away (closed, or its process ended)
// loses its tab. The follow loop prunes it and tells the page the new state.

#[test]
fn pruning_reports_the_tabs_whose_window_went_away() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("music", 1)));
    assert!(reg.add(entry("x", 2)));
    assert_eq!(reg.prune(|hwnd| hwnd != 2), vec!["x".to_owned()]);
    assert_eq!(reg.state(), PanelState { apps: vec!["music".to_owned()], active: Some("music".to_owned()), free: vec![] });
    assert!(reg.prune(|_| true).is_empty());
}

#[test]
fn the_page_hears_about_pruned_tabs_on_one_event_name() {
    assert_eq!(STATE_EVENT, "app-panel-state");
}

// The caption's maximize button (#72): a maximised hosted window is put back on the dock box
// (placement restores it without focus first), while a real full screen still only suspends.

#[test]
fn a_window_maximised_from_its_caption_goes_back_on_the_box_and_full_screen_still_suspends() {
    let (screen, outer, clip) = (rect(10, 20, 300, 400), rect(3, 20, 314, 407), rect(7, 0, 300, 400));
    let maximised = Live { outer: rect(-8, -8, 1936, 1096), clip: None, zoomed: true };
    assert!(!is_fullscreen(maximised.outer, MONITOR, Some(screen), true));
    let plan = plan_follow(&settled(screen, outer, clip), &seen(screen, maximised));
    assert_eq!(plan.place, Some(screen));
    assert!(!plan.suspend);
    // A page that goes full screen covers the monitor without the maximised state.
    assert!(is_fullscreen(MONITOR, MONITOR, Some(screen), false));
    let full = Wanted { fullscreen: true, ..seen(screen, Live { outer: MONITOR, clip: None, zoomed: false }) };
    let plan = plan_follow(&settled(screen, outer, clip), &full);
    assert!(plan.suspend);
    assert_eq!(plan.place, None);
}

// #73: Windows 11 draws its window border around the whole window rectangle, outside the clip
// region (a window kept wider than the dock by its minimum size showed an outline past the dock).
// The border is switched off while hosted and set back to the system default when given back.

#[test]
fn the_window_border_is_switched_off_while_hosted() {
    assert_eq!(app_panel_rescue::BORDER_NONE, 0xFFFF_FFFE);
    assert_eq!(border_change(Some(app_panel_rescue::BORDER_DEFAULT)), Some(app_panel_rescue::BORDER_NONE));
    assert_eq!(border_change(Some(0x0020_2020)), Some(app_panel_rescue::BORDER_NONE));
    assert_eq!(border_change(Some(app_panel_rescue::BORDER_NONE)), None);
    // Unreadable (older Windows): set it anyway, the call is harmless there.
    assert_eq!(border_change(None), Some(app_panel_rescue::BORDER_NONE));
}

#[test]
fn a_released_or_rescued_window_gets_the_default_border_back() {
    assert_eq!(app_panel_rescue::BORDER_DEFAULT, 0xFFFF_FFFF);
}

// Review of #72: a window yerminal hid itself (Win+D / Win+M minimised it together with the main
// window) comes back with the main window; only a minimise while it was shown is respected.

#[test]
fn a_minimised_window_that_yerminal_had_hidden_comes_back_when_shown_again() {
    let screen = rect(10, 20, 300, 400);
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: None, zoomed: false };
    let hidden = Applied { hwnd: Some(7), visible: false, rect: None, ..Applied::default() };
    let plan = plan_follow(&hidden, &Wanted { app_minimized: true, ..seen(screen, gone) });
    assert!(plan.restore);
    assert_eq!((plan.place, plan.show, plan.hide_others), (Some(screen), true, false));
}

#[test]
fn a_restore_request_survives_a_pass_that_was_skipped() {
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

const DOCK: PhysicalRect = PhysicalRect { x: 1000, y: 100, width: 400, height: 700 };
const FREE: PhysicalRect = PhysicalRect { x: 20, y: 30, width: 300, height: 400 };

fn free_wanted(screen: PhysicalRect, rel: PhysicalRect, live: Option<Live>) -> Wanted {
    Wanted { free: Some(rel), live, ..wanted(Some(7), true, false, Some(screen)) }
}

fn free_settled(screen: PhysicalRect, outer: PhysicalRect) -> Applied {
    Applied { hwnd: Some(7), visible: true, rect: Some(screen), placed: Some(placed(outer, free_clip(outer, screen))), ..Applied::default() }
}

fn live_free(outer: PhysicalRect, screen: PhysicalRect) -> Live {
    Live { outer, clip: Some(free_clip(outer, screen)), zoomed: false }
}

#[test]
fn a_free_rectangle_inside_the_dock_is_kept_as_it_is() {
    assert_eq!(clamp_free(FREE, 400, 700), FREE);
    assert_eq!(clamp_free(rect(0, 0, 400, 700), 400, 700), rect(0, 0, 400, 700));
}

#[test]
fn a_free_rectangle_dragged_out_is_pushed_back_inside_the_dock() {
    assert_eq!(clamp_free(rect(300, 30, 300, 400), 400, 700), rect(100, 30, 300, 400));
    assert_eq!(clamp_free(rect(-50, -9, 300, 400), 400, 700), rect(0, 0, 300, 400));
    assert_eq!(clamp_free(rect(20, 650, 300, 400), 400, 700), rect(20, 300, 300, 400));
}

#[test]
fn a_free_rectangle_larger_than_the_dock_shrinks_to_it() {
    assert_eq!(clamp_free(rect(20, 30, 500, 900), 400, 700), rect(0, 0, 400, 700));
    assert_eq!(clamp_free(rect(20, 30, 300, 400), 250, 700), rect(0, 30, 250, 400));
}

#[test]
fn the_free_clip_is_the_window_rectangle_inside_the_dock_box() {
    // Inside: the whole window shows.
    assert_eq!(free_clip(rect(1020, 130, 300, 400), DOCK), rect(0, 0, 300, 400));
    // Partly out to the left and the top: only the part over the dock box shows.
    assert_eq!(free_clip(rect(950, 80, 300, 400), DOCK), rect(50, 20, 250, 380));
    // Partly out to the right and the bottom.
    assert_eq!(free_clip(rect(1300, 600, 300, 400), DOCK), rect(0, 0, 100, 200));
    // Entirely outside: nothing shows.
    let none = free_clip(rect(0, 0, 100, 100), DOCK);
    assert_eq!((none.width, none.height), (0, 0));
}

#[test]
fn switching_to_free_keeps_the_current_rectangle_clamped_to_the_dock() {
    // A locked window overshoots the dock by its invisible frame and caption band.
    assert_eq!(start_free_rect(Some(rect(992, 69, 416, 738)), DOCK), rect(0, 0, 400, 700));
    // A window already inside the dock keeps its place and size.
    assert_eq!(start_free_rect(Some(rect(1020, 130, 300, 400)), DOCK), FREE);
    // Nothing placed yet: the whole dock box.
    assert_eq!(start_free_rect(None, DOCK), rect(0, 0, 400, 700));
}

#[test]
fn a_free_window_is_placed_at_its_own_rectangle_on_the_first_tick() {
    let plan = plan_follow(&Applied::default(), &free_wanted(DOCK, FREE, None));
    assert_eq!(plan.place, Some(DOCK));
    assert_eq!(plan.free, Some(rect(1020, 130, 300, 400)));
    assert!(plan.show && plan.hide_others);
    assert!(!plan.fit);
    assert_eq!(plan.remember, None);
}

#[test]
fn a_free_window_keeps_its_offset_when_yerminal_moves() {
    let outer = rect(1020, 130, 300, 400);
    let moved = rect(1050, 110, 400, 700);
    let plan = plan_follow(&free_settled(DOCK, outer), &free_wanted(moved, FREE, Some(live_free(outer, DOCK))));
    assert_eq!(plan.place, Some(moved));
    assert_eq!(plan.free, Some(rect(1070, 140, 300, 400)));
    assert_eq!(plan.remember, None, "the rectangle the user chose does not change");
    assert!(!plan.show);
}

#[test]
fn a_shrinking_dock_clamps_the_free_window_without_forgetting_its_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let narrow = rect(1150, 100, 250, 700);
    let plan = plan_follow(&free_settled(DOCK, outer), &free_wanted(narrow, FREE, Some(live_free(outer, DOCK))));
    assert_eq!(plan.free, Some(rect(1150, 130, 250, 400)));
    assert_eq!(plan.remember, None);
}

#[test]
fn a_settled_free_window_costs_nothing() {
    let outer = rect(1020, 130, 300, 400);
    let plan = plan_follow(&free_settled(DOCK, outer), &free_wanted(DOCK, FREE, Some(live_free(outer, DOCK))));
    assert_eq!(plan, Plan::default());
}

#[test]
fn a_free_window_resized_by_the_user_is_not_snapped_back_and_its_new_size_is_remembered() {
    let outer = rect(1020, 130, 300, 400);
    let wider = rect(1020, 130, 350, 420);
    let ended = Wanted { drag_ended: true, ..free_wanted(DOCK, FREE, Some(live_free(wider, DOCK))) };
    let plan = plan_follow(&free_settled(DOCK, outer), &ended);
    assert_eq!(plan.free, Some(wider), "placed where the user left it (the clip follows)");
    assert_eq!(plan.remember, Some(rect(20, 30, 350, 420)));
    assert!(!plan.fit && !plan.clip_only);
}

#[test]
fn a_free_window_dragged_out_of_the_dock_is_put_back_inside_once_the_drag_ends() {
    let outer = rect(1020, 130, 300, 400);
    let out = rect(1300, 130, 300, 400);
    let ended = Wanted { drag_ended: true, ..free_wanted(DOCK, FREE, Some(live_free(out, DOCK))) };
    let plan = plan_follow(&free_settled(DOCK, outer), &ended);
    assert_eq!(plan.free, Some(rect(1100, 130, 300, 400)));
    assert_eq!(plan.remember, Some(rect(100, 30, 300, 400)));
}

#[test]
fn while_the_user_drags_only_the_clip_follows_the_window() {
    let outer = rect(1020, 130, 300, 400);
    let out = rect(1300, 130, 300, 400);
    // The region is still the old one: re-clip at the live rectangle, never move it under the mouse.
    let stale = Live { outer: out, clip: Some(free_clip(outer, DOCK)), zoomed: false };
    let dragging = Wanted { moving: true, ..free_wanted(DOCK, FREE, Some(stale)) };
    let plan = plan_follow(&free_settled(DOCK, outer), &dragging);
    assert!(plan.clip_only, "a drag is never answered by a move");
    assert_eq!(plan.remember, None);
    // The region already matches: nothing to do until the drag ends.
    let clipped = Wanted { moving: true, ..free_wanted(DOCK, FREE, Some(live_free(out, DOCK))) };
    assert_eq!(plan_follow(&free_settled(DOCK, outer), &clipped), Plan::default());
}

#[test]
fn a_dock_that_moves_during_a_drag_still_only_re_clips_the_window() {
    let outer = rect(1020, 130, 300, 400);
    let moved = rect(1050, 100, 400, 700);
    let dragging = Wanted { moving: true, ..free_wanted(moved, FREE, Some(live_free(outer, DOCK))) };
    let plan = plan_follow(&free_settled(DOCK, outer), &dragging);
    assert_eq!(plan.place, Some(moved));
    assert!(plan.clip_only);
    assert_eq!(plan.remember, None);
}

#[test]
fn a_clip_only_placement_never_moves_the_window_even_when_it_moved_since_the_plan() {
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
fn a_drag_that_ended_after_live_re_clips_is_still_remembered() {
    // During the drag the window was re-clipped where it was, so what was read back is the live
    // rectangle; the change against the stored rectangle still counts once the drag ends.
    let dropped = rect(1050, 200, 300, 400);
    let ended = Wanted { drag_ended: true, ..free_wanted(DOCK, FREE, Some(live_free(dropped, DOCK))) };
    let plan = plan_follow(&free_settled(DOCK, dropped), &ended);
    assert_eq!(plan.remember, Some(rect(50, 100, 300, 400)));
}

#[test]
fn a_window_that_changes_its_own_size_without_a_drag_is_never_remembered() {
    // A minimum size, or a DPI change, resized the window: the user's rectangle stays stored and
    // the window is asked once more for it.
    let outer = rect(1020, 130, 300, 400);
    let grown = rect(1020, 130, 375, 500);
    let plan = plan_follow(&free_settled(DOCK, outer), &free_wanted(DOCK, FREE, Some(live_free(grown, DOCK))));
    assert_eq!(plan.remember, None);
    assert_eq!(plan.free, Some(outer));
    // It answered with its own size again: what was read back is accepted, no loop and no store.
    let plan = plan_follow(&free_settled(DOCK, grown), &free_wanted(DOCK, FREE, Some(live_free(grown, DOCK))));
    assert_eq!(plan, Plan::default());
}

#[test]
fn a_free_window_that_refuses_to_shrink_is_not_placed_again_and_again() {
    // The dock is narrower than the window's minimum width: the window answered 400 with 500.
    let stored = rect(0, 30, 400, 400);
    let refused = rect(1000, 130, 500, 400);
    let plan = plan_follow(&free_settled(DOCK, refused), &free_wanted(DOCK, stored, Some(live_free(refused, DOCK))));
    assert_eq!(plan, Plan::default());
}

#[test]
fn a_maximised_free_window_goes_back_to_its_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let maximised = Live { outer: rect(-8, -8, 1936, 1096), clip: None, zoomed: true };
    let plan = plan_follow(&free_settled(DOCK, outer), &free_wanted(DOCK, FREE, Some(maximised)));
    assert_eq!(plan.free, Some(outer));
    assert_eq!(plan.remember, None);
}

#[test]
fn a_free_window_still_suspends_for_full_screen_and_hides_with_the_tab() {
    let outer = rect(1020, 130, 300, 400);
    let full = Wanted { fullscreen: true, ..free_wanted(DOCK, FREE, Some(Live { outer: MONITOR, clip: None, zoomed: false })) };
    let plan = plan_follow(&free_settled(DOCK, outer), &full);
    assert!(plan.suspend);
    assert_eq!((plan.place, plan.free), (None, None));
    let hidden = Wanted { shown: false, ..free_wanted(DOCK, FREE, Some(live_free(outer, DOCK))) };
    assert!(plan_follow(&free_settled(DOCK, outer), &hidden).hide);
}

#[test]
fn a_minimised_free_window_comes_back_at_its_own_rectangle() {
    let outer = rect(1020, 130, 300, 400);
    let gone = Live { outer: rect(-32000, -32000, 160, 28), clip: None, zoomed: false };
    let after_minimise = Applied { rect: None, placed: None, ..free_settled(DOCK, outer) };
    let wanted = Wanted { app_minimized: true, restore: true, ..free_wanted(DOCK, FREE, Some(gone)) };
    let plan = plan_follow(&after_minimise, &wanted);
    assert!(plan.restore);
    assert_eq!((plan.place, plan.free), (Some(DOCK), Some(outer)));
}

#[test]
fn free_mode_never_fits_and_locked_mode_never_gets_a_free_target() {
    let outer = rect(1020, 130, 300, 400);
    let fitted = Applied { fit: true, rect: None, ..free_settled(DOCK, outer) };
    let free = Wanted { fitted: true, ..free_wanted(DOCK, FREE, Some(live_free(outer, DOCK))) };
    assert!(!plan_follow(&fitted, &free).fit);
    let locked = plan_follow(&Applied::default(), &wanted(Some(7), true, false, Some(DOCK)));
    assert_eq!((locked.place, locked.free), (Some(DOCK), None));
}

#[test]
fn a_mode_change_places_the_window_again_in_either_direction() {
    let outer = rect(1020, 130, 300, 400);
    // Free -> Locked: the window was settled as a free window; it fills the dock again.
    let applied = forget_for_replace(free_settled(DOCK, outer), true);
    let live = live_free(outer, DOCK);
    let plan = plan_follow(&applied, &Wanted { live: Some(live), ..wanted(Some(7), true, false, Some(DOCK)) });
    assert_eq!((plan.place, plan.free), (Some(DOCK), None));
    // Locked -> Free: placed at the starting free rectangle.
    let locked_outer = rect(992, 69, 416, 738);
    let locked = forget_for_replace(settled(DOCK, locked_outer, rect(8, 31, 400, 700)), true);
    let start = start_free_rect(Some(locked_outer), DOCK);
    let plan = plan_follow(&locked, &free_wanted(DOCK, start, Some(live_free(locked_outer, DOCK))));
    assert_eq!(plan.free, Some(DOCK));
    // No request: nothing is forgotten.
    assert_eq!(forget_for_replace(free_settled(DOCK, outer), false), free_settled(DOCK, outer));
}

#[test]
fn the_registry_knows_which_tabs_are_free() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("x", 1)));
    assert!(reg.add(Entry { free: Some(FREE), ..entry("music", 2) }));
    assert_eq!(reg.state().free, vec!["music".to_owned()]);
    assert!(reg.set_free("x", Some(rect(0, 0, 10, 10))));
    assert!(!reg.set_free("missing", None));
    assert_eq!(reg.state().free, vec!["x".to_owned(), "music".to_owned()]);
    assert!(reg.set_free("x", None));
    assert_eq!(reg.state().free, vec!["music".to_owned()]);
}

#[test]
fn only_a_free_tab_takes_a_rectangle_remembered_by_the_follow_loop() {
    let mut reg = Registry::default();
    assert!(reg.add(entry("x", 1)));
    assert!(reg.add(Entry { free: Some(FREE), ..entry("music", 2) }));
    // A pass that ran while the tab was still free must not turn a locked tab free again.
    assert_eq!(reg.remember_free(1, rect(5, 5, 50, 50)), None);
    assert_eq!(reg.entries()[0].free, None);
    assert_eq!(reg.remember_free(2, rect(5, 5, 50, 50)), Some("music".to_owned()));
    assert_eq!(reg.entries()[1].free, Some(rect(5, 5, 50, 50)));
}

#[test]
fn stored_and_hosted_free_rectangles_convert_both_ways() {
    let stored = app_panel_apps::FreeRect { x: 20, y: 30, width: 300, height: 400 };
    assert_eq!(PhysicalRect::from(stored), FREE);
    assert_eq!(app_panel_apps::FreeRect::from(FREE), stored);
}
