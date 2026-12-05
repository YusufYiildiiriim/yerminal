use super::*;

pub(crate) fn candidates() -> Vec<Browser> {
    browser_candidates(
        Some("C:/Program Files"),
        Some("C:/Program Files (x86)"),
        Some("C:/Users/u/AppData/Local"),
    )
}

#[test]
pub(crate) fn brave_is_preferred_over_edge_when_both_are_installed() {
    let all = |_: &Path| true;
    let list = candidates();
    let picked = pick_browser(&list, &all).unwrap();
    assert_eq!(picked.name, "Brave");
    assert!(picked.exe.ends_with("brave.exe"));
}

#[test]
pub(crate) fn edge_is_used_when_brave_is_missing() {
    let only_edge = |p: &Path| p.to_string_lossy().contains("msedge.exe");
    let list = candidates();
    let picked = pick_browser(&list, &only_edge).unwrap();
    assert_eq!(picked.name, "Edge");
}

#[test]
pub(crate) fn per_user_brave_install_is_found() {
    let per_user = |p: &Path| p.starts_with("C:/Users/u/AppData/Local");
    let list = candidates();
    let picked = pick_browser(&list, &per_user).unwrap();
    assert_eq!(
        picked.exe,
        PathBuf::from("C:/Users/u/AppData/Local/BraveSoftware/Brave-Browser/Application/brave.exe")
    );
}

#[test]
pub(crate) fn no_browser_gives_a_clear_message() {
    let none = |_: &Path| false;
    assert!(pick_browser(&candidates(), &none).is_none());
    assert_eq!(
        NO_BROWSER_MESSAGE,
        "No supported browser found. Install Brave or Microsoft Edge."
    );
}

#[test]
pub(crate) fn new_window_is_the_app_window_absent_before_launch() {
    let before = [1, 2];
    let after = [
        window(1, "Other"),
        window(2, "Other"),
        window(5, "YouTube Music"),
    ];
    assert_eq!(
        pick_new_window(&before, &after, CLASS, "YouTube Music", BROWSER),
        Some(5)
    );
}

#[test]
pub(crate) fn new_window_is_none_when_nothing_new_appeared() {
    assert_eq!(
        pick_new_window(&[1], &[window(1, "Other")], CLASS, "YouTube Music", BROWSER),
        None
    );
}

#[test]
pub(crate) fn new_window_skips_main_browser_windows_hidden_owned_untitled_and_other_classes() {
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
    assert_eq!(
        pick_new_window(&[], &after, CLASS, "YouTube Music", BROWSER),
        None
    );
}

#[test]
pub(crate) fn main_browser_titles_are_recognised_by_their_browser_suffix() {
    assert!(is_main_browser_title("GitHub - Brave"));
    assert!(is_main_browser_title("GitHub - Microsoft Edge"));
    assert!(is_main_browser_title("GitHub - Google Chrome"));
    assert!(!is_main_browser_title("YouTube Music"));
    assert!(!is_main_browser_title("Home / X"));
}

// The panel only takes a window it caused: a window that was already open before the launch is
// never taken, even when its title matches the app (the user's own YouTube Music window).
#[test]
pub(crate) fn a_window_open_before_the_launch_is_never_taken_even_with_a_matching_title() {
    let after = [window(2, "Lofi mix - YouTube Music")];
    assert_eq!(
        pick_new_window(&[2], &after, CLASS, "YouTube Music", BROWSER),
        None
    );
}

#[test]
pub(crate) fn only_the_window_that_appeared_after_the_launch_is_taken() {
    let after = [
        window(2, "Lofi mix - YouTube Music"),
        window(9, "YouTube Music"),
    ];
    assert_eq!(
        pick_new_window(&[2], &after, CLASS, "YouTube Music", BROWSER),
        Some(9)
    );
}

#[test]
pub(crate) fn among_new_windows_the_one_matching_the_app_title_wins() {
    let after = [window(8, "Some other app"), window(9, "Home / X")];
    assert_eq!(pick_new_window(&[], &after, CLASS, "X", BROWSER), Some(9));
}

#[test]
pub(crate) fn a_new_window_with_another_title_is_taken_while_the_page_has_not_titled_itself_yet() {
    assert_eq!(
        pick_new_window(
            &[1],
            &[window(1, "Old"), window(9, "music.youtube.com")],
            CLASS,
            "YouTube Music",
            BROWSER
        ),
        Some(9)
    );
}

#[test]
pub(crate) fn hint_matching_is_exact_or_by_suffix() {
    assert!(title_matches_hint("YouTube Music", "YouTube Music"));
    assert!(title_matches_hint("Mix - YouTube", "YouTube"));
    assert!(title_matches_hint("Home / X", "X"));
    assert!(!title_matches_hint("Mix - YouTube Music", "YouTube"));
}
