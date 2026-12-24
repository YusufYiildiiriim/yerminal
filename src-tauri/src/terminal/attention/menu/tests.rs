//! Screens as the programs drew them, with the paths replaced.

use super::*;

const RULE: &str = "────────────────────────────────────────";

fn menu(screen: &str) -> bool {
    let data = screen.replace("RULE", RULE).replace('\n', "\r\n");
    shows_menu(data.as_bytes(), 120, 30)
}

#[test]
fn folder_trust_questions_are_menus() {
    assert!(menu(
        "RULE\n Trust this folder?\n C:\\work\\app\n\n ❯ No, exit\n   Yes, I trust this folder\n\n enter to confirm · esc to cancel"
    ));
    assert!(menu(
        "Do you trust the contents of this project?\n\n> Yes, I trust this folder\n  No, exit\n\n  ↑/↓ Navigate · enter Confirm\n\n                                   auto · Gemini Neon · medium"
    ));
    assert!(menu(
        "  Trust this folder?\n\n› 1. Trust and continue\n  2. Back to Agent Command Center\n\n  enter continue · esc back · ctrl+c quit"
    ));
}

#[test]
fn questions_and_permission_prompts_are_menus() {
    assert!(menu(
        "❯ ask me\nRULE\n  Tea or coffee?\n\n  ❯ 1. Tea\n       Go with tea.\n    2. Coffee\n       Go with coffee.\n\n  ↑/↓ to navigate · enter to select · esc to cancel"
    ));
    let last = " Do you want to proceed?\n   1. Yes\n   2. Yes, and always allow\n ❯ 3. No\n\n tab to amend · ctrl+x r to report unwanted prompt · esc to cancel";
    assert!(menu(last));
}

#[test]
fn a_command_approval_of_codex_is_a_menu() {
    assert!(menu(
        "  Would you like to run the following command?\n\n  Environment: local\n\n  $ node -e console.log(42)\n\n› 1. Yes, proceed (y)\n  2. Yes, and don't ask again (p)\n  3. No, and tell Codex what to do differently (esc)\n\n  Press enter to confirm or esc to cancel"
    ));
}

#[test]
fn an_input_box_is_no_menu() {
    assert!(!menu("> do it\n  second line\nRULE\n> Auto mode: edits approved\nRULE\nesc to cancel        auto · Gemini Neon"));
    assert!(!menu("❯ do it\n\n● Working\nRULE\n❯ \nRULE\n  auto mode on · esc to interrupt"));
    assert!(!menu("› do it\n\nRULE\n› Ask Codex to do anything\nRULE\n  gpt · ? for shortcuts"));
}

#[test]
fn a_menu_named_in_the_transcript_is_no_menu() {
    assert!(!menu("❯ press enter to confirm\n  or not\n\n● I did.\nRULE\n❯ \nRULE\n  ? for shortcuts"));
    assert!(!menu("press enter to continue"));
    assert!(!menu(""));
}

#[test]
fn an_answered_menu_is_gone() {
    let answered = "❯ No\n  Yes\n\nenter to confirm\x1b[2J\x1b[Hready\r\n❯ ";
    assert!(!menu(answered));
}

#[test]
fn a_screen_is_checked_once_it_is_quiet_and_again_after_output() {
    let start = Instant::now();
    let at = |ms: u64| start + Duration::from_millis(ms);
    let mut watch = MenuWatch::default();
    assert!(!watch.due(at(5_000), None, true));
    assert!(watch.due(at(500), Some(start), true), "a starting program is checked at once");
    assert!(watch.due(at(1_000), Some(start), false));
    watch.note(at(1_000), true);
    assert!(!watch.due(at(9_000), Some(start), false));
    assert!(watch.due(at(9_100), Some(at(9_000)), false), "a shown menu may be answered now");
    watch.note(at(9_100), false);
    assert!(watch.due(at(10_000), Some(at(9_000)), false), "the last check may have been too early");
}

#[test]
fn a_screen_that_never_goes_silent_is_checked_now_and_then() {
    let start = Instant::now();
    let at = |ms: u64| start + Duration::from_millis(ms);
    let mut watch = MenuWatch::default();
    watch.note(start, false);
    assert!(!watch.due(at(4_900), Some(at(4_800)), false));
    assert!(watch.due(at(5_000), Some(at(4_900)), false));
    watch.note(at(5_000), false);
    assert!(!watch.due(at(6_000), Some(at(5_900)), false));
}
