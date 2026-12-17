use super::fake::FakeHost;
use super::uia_tests::SCANS;
use crate::design::model::{is_part, Rect01};
use crate::design::uia::chrome::*;
use crate::design::uia::tree::*;
use crate::design::uia::*;

fn rect(left: i32, top: i32, right: i32, bottom: i32) -> ScreenRect {
    ScreenRect { left, top, right, bottom }
}

const EMPTY: ScreenRect = ScreenRect { left: 0, top: 0, right: 0, bottom: 0 };

/// A Notepad-like window at (100, 50), 800 x 600: icon 108..130, title 130..750, buttons after.
fn info() -> TitleBarInfo {
    let mut rects = [EMPTY; 6];
    rects[2] = rect(750, 50, 800, 80);
    rects[3] = rect(800, 50, 850, 80);
    rects[4] = rect(700, 50, 750, 80);
    rects[5] = rect(850, 50, 900, 80);
    let mut states = [0; 6];
    states[1] = STATE_INVISIBLE;
    states[4] = STATE_INVISIBLE; // no help button
    TitleBarInfo { title: rect(130, 50, 750, 80), states, rects }
}

fn frame() -> ScreenRect {
    rect(100, 50, 900, 650)
}

fn el(role: &str, path: &str, depth: usize, r: (i32, i32, i32, i32)) -> Found {
    Found { role: role.into(), name: path.into(), path: path.into(), depth, rect: Some(rect(r.0, r.1, r.2, r.3)) }
}

/// The UIA tree of a native title bar: system menu, then three buttons (localized names).
fn uia_bar() -> Vec<Found> {
    vec![
        el("title_bar", "title_bar:TitleBar", 1, (100, 50, 900, 80)),
        el("menu_bar", "title_bar:TitleBar/menu_bar:SystemMenuBar", 2, (104, 52, 128, 78)),
        el("button", "title_bar:TitleBar/button:Schliessen", 2, (850, 50, 900, 80)),
        el("button", "title_bar:TitleBar/button:Minimieren", 2, (750, 50, 800, 80)),
        el("button", "title_bar:TitleBar/button:Maximieren", 2, (800, 50, 850, 80)),
        el("pane", "pane", 1, (100, 80, 900, 650)),
    ]
}

fn names(parts: &[ChromePart]) -> Vec<&str> {
    parts.iter().map(|p| p.part).collect()
}

#[test]
fn every_part_name_is_a_valid_item_part() {
    for part in [PART_TITLE, PART_ICON, PART_MINIMIZE, PART_MAXIMIZE, PART_CLOSE] {
        assert!(is_part(part), "{part}");
    }
}

#[test]
fn the_title_bar_info_gives_title_icon_and_shown_buttons() {
    let parts = chrome_parts(Some(&info()), &[], frame());
    assert_eq!(names(&parts), [PART_TITLE, PART_ICON, PART_MINIMIZE, PART_MAXIMIZE, PART_CLOSE]);
    assert_eq!(parts[0].rect, rect(130, 50, 750, 80));
    assert_eq!(parts[0].depth, TITLE_DEPTH);
    // The icon is the gap left of the reported title bar, at most as wide as the bar is high.
    assert_eq!(parts[1].rect, rect(100, 50, 130, 80));
    assert_eq!(parts[4].rect, rect(850, 50, 900, 80));
    assert!(parts[1..].iter().all(|p| p.depth == BUTTON_DEPTH && p.depth > MAX_DEPTH));
}

#[test]
fn hidden_or_offscreen_entries_are_left_out() {
    let mut i = info();
    i.states[3] = STATE_INVISIBLE; // a dialog without maximize
    i.states[2] = STATE_OFFSCREEN;
    assert_eq!(names(&chrome_parts(Some(&i), &[], frame())), [PART_TITLE, PART_ICON, PART_CLOSE]);
    assert!(!shown(0, &EMPTY));
    assert!(shown(0x1, &rect(0, 0, 4, 4))); // unavailable (greyed) still shows
}

#[test]
fn a_window_without_a_title_bar_has_no_chrome() {
    let mut i = info();
    i.states = [STATE_INVISIBLE; 6];
    assert!(chrome_parts(Some(&i), &[], frame()).is_empty());
    assert!(chrome_parts(None, &[], frame()).is_empty());
}

#[test]
fn no_icon_when_the_title_bar_starts_at_the_frame() {
    let mut i = info();
    i.title.left = 104;
    assert_eq!(icon_rect(Some(&i), &[], frame()), None);
}

#[test]
fn uia_fills_in_when_the_window_reports_nothing() {
    let parts = chrome_parts(None, &uia_bar(), frame());
    assert_eq!(names(&parts), [PART_TITLE, PART_ICON, PART_MINIMIZE, PART_MAXIMIZE, PART_CLOSE]);
    assert_eq!(parts[0].rect, rect(100, 50, 900, 80));
    assert_eq!(parts[1].rect, rect(104, 52, 128, 78));
    // Buttons by position, whatever their (localized) names.
    assert_eq!(parts[2].rect, rect(750, 50, 800, 80));
    assert_eq!(parts[4].rect, rect(850, 50, 900, 80));
}

#[test]
fn the_uia_system_menu_is_preferred_for_the_icon() {
    assert_eq!(icon_rect(Some(&info()), &uia_bar(), frame()), Some(rect(104, 52, 128, 78)));
}

#[test]
fn an_odd_number_of_uia_buttons_names_only_a_lone_close() {
    let mut bar = uia_bar();
    bar.remove(4);
    assert!(button_rects(None, &bar).is_empty());
    let lone = vec![bar[0].clone(), el("button", "title_bar:TitleBar/button:X", 2, (850, 50, 900, 80))];
    assert_eq!(button_rects(None, &lone), [(PART_CLOSE, rect(850, 50, 900, 80))]);
}

fn raw(found: Vec<Found>) -> RawScan {
    let chrome = chrome_parts(Some(&info()), &found, frame());
    RawScan { app: "notepad".into(), screen: "Untitled - Notepad".into(), frame: frame(), found, chrome }
}

#[test]
fn chrome_parts_can_be_picked_on_the_layer() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    let project = host.project("app").to_string_lossy().into_owned();
    scan_core(&host, Some(&project), Some(raw(uia_bar()))).unwrap();
    // The frame is 800 x 600 at (100, 50): the title bar is the top 30 px (0.05).
    let title = element_at_core(0.5, 0.02).unwrap();
    assert_eq!((title.id, title.part.as_deref()), (None, Some(PART_TITLE)));
    assert_eq!(title.bounds, Rect01 { x: 0.0375, y: 0.0, w: 0.775, h: 0.05 });
    assert_eq!(element_at_core(0.97, 0.02).unwrap().part.as_deref(), Some(PART_CLOSE));
    assert_eq!(element_at_core(0.01, 0.02).unwrap().part.as_deref(), Some(PART_ICON));
    // Below the title bar the elements answer as before.
    let body = element_at_core(0.5, 0.5).unwrap();
    assert!(body.id.is_some() && body.part.is_none());
}

#[test]
fn chrome_stays_pickable_without_an_element_tree() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    let out = scan_core(&host, None, Some(raw(Vec::new()))).unwrap();
    assert_eq!(out.adapter, ADAPTER_NONE);
    assert_eq!(element_at_core(0.5, 0.02).unwrap().part.as_deref(), Some(PART_TITLE));
    assert_eq!(element_at_core(0.5, 0.5), None);
}

#[test]
fn chrome_outside_the_visible_frame_is_dropped() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    // A cropped window: the visible frame starts below the title bar.
    let mut scan = raw(Vec::new());
    scan.frame = rect(100, 80, 900, 650);
    scan_core(&host, None, Some(scan)).unwrap();
    assert_eq!(element_at_core(0.5, 0.0), None);
}
