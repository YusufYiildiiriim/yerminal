use super::*;

pub(crate) const OWN_EXE: &str = r"C:\Windows\System32\charmap.exe";

pub(crate) fn own(hwnd: isize, title: &str) -> TopWindow {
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

pub(crate) fn nobody(_: u32) -> bool {
    false
}

#[test]
pub(crate) fn an_own_app_window_is_the_new_window_of_the_launched_exe_whatever_its_class() {
    let after = [own(1, "Old"), own(9, "Character Map")];
    assert_eq!(
        pick_custom_window(&[1], &after, OWN_EXE, &mut nobody),
        Some(9)
    );
}

#[test]
pub(crate) fn an_own_app_never_takes_a_window_of_another_executable() {
    let mut code = own(9, "main.rs - Visual Studio Code");
    code.exe = r"C:\Users\x\AppData\Local\Programs\Microsoft VS Code\Code.exe".to_owned();
    code.class = CLASS.to_owned();
    assert_eq!(pick_custom_window(&[], &[code], OWN_EXE, &mut nobody), None);
}

#[test]
pub(crate) fn an_own_app_ignores_windows_that_were_open_before_the_launch() {
    assert_eq!(
        pick_custom_window(&[9], &[own(9, "Character Map")], OWN_EXE, &mut nobody),
        None
    );
}

#[test]
pub(crate) fn an_own_app_skips_hidden_owned_untitled_tool_popup_and_devtools_windows() {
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
    assert_eq!(
        pick_custom_window(&[], &splash_window, OWN_EXE, &mut nobody),
        Some(8)
    );
}

#[test]
pub(crate) fn a_window_of_a_child_process_counts_when_the_launcher_hands_over() {
    // The started exe is only a stub; the window belongs to a process below it.
    let mut app = own(9, "Postman");
    app.exe = r"C:\Users\x\AppData\Local\Postman\app-11\Postman.exe".to_owned();
    app.pid = 77;
    assert_eq!(
        pick_custom_window(&[], &[app.clone()], OWN_EXE, &mut |pid| pid == 77),
        Some(9)
    );
    assert_eq!(pick_custom_window(&[], &[app], OWN_EXE, &mut nobody), None);
}

#[test]
pub(crate) fn a_window_of_the_launched_exe_wins_over_one_found_by_the_process_tree() {
    let mut child = own(4, "Child");
    child.exe = r"C:\Other\child.exe".to_owned();
    child.pid = 77;
    let after = [child, own(9, "Main")];
    assert_eq!(
        pick_custom_window(&[], &after, OWN_EXE, &mut |pid| pid == 77),
        Some(9)
    );
}

#[test]
pub(crate) fn ancestry_follows_parents_up_to_the_launched_process() {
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
pub(crate) fn ancestry_stops_on_a_parent_cycle() {
    let cyclic = |pid: u32| Some(if pid == 1 { 2 } else { 1 });
    assert!(!descends_from(1, 99, &cyclic));
}

#[test]
pub(crate) fn a_native_window_has_no_band_above_its_client_area() {
    // Title bar and frame are non-client: the insets already hold them and no extra band is cut.
    assert_eq!(own_band(None, 31), 0);
    // A Chromium based app with a normal frame: the page widget starts at the client top.
    assert_eq!(own_band(Some(38), 38), 0);
    // An app that draws its own bar inside the client area keeps what the widget measures.
    assert_eq!(own_band(Some(38 + 40), 38), 40);
    assert_eq!(own_band(Some(10), 38), 0);
}

#[test]
pub(crate) fn a_native_window_is_placed_so_that_its_client_area_covers_the_dock() {
    // Outer 816x639 with an 8 px frame, 31 px title bar: insets from the live window.
    let insets = measure_insets(rect(100, 100, 816, 639), (108, 131), (800, 600));
    let dock = rect(1000, 112, 380, 700);
    let (outer, visible) = hosted_frame(dock, insets, own_band(None, insets.top));
    assert_eq!(
        (visible.x, visible.y, visible.width, visible.height),
        (8, 31, 380, 700)
    );
    // The clip region starts at the client area, so the title bar and frame are cut away.
    assert_eq!((outer.x + visible.x, outer.y + visible.y), (dock.x, dock.y));
}

#[test]
pub(crate) fn own_apps_have_their_own_messages_and_flag_on_the_entry() {
    assert!(NO_OWN_WINDOW_MESSAGE.contains("already be open"));
    let mut e = entry("custom-1", 5);
    e.custom = true;
    assert!(e.custom && !entry("x", 6).custom);
}
