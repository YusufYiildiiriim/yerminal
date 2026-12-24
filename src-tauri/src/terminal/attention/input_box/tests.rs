//! Boxes as the programs drew them.

use super::*;

const RULE: &str = "────────────────────────────────────────";

fn look(screen: &str) -> InputBox {
    let data = screen.replace("RULE", RULE).replace('\n', "\r\n");
    input_box(data.as_bytes(), 120, 30)
}

#[test]
fn an_empty_box_may_show_a_faint_hint() {
    assert_eq!(look("● READY\nRULE\n❯\u{a0}\nRULE\n  auto mode on"), InputBox::Empty);
    assert_eq!(look("READY\nRULE\n> \x1b[90mAuto mode: edits approved\x1b[m\nRULE\n? for shortcuts"), InputBox::Empty);
    assert_eq!(look("• READY\nRULE\n› \x1b[2mAsk Codex to do anything\x1b[m\nRULE\n  GPT low"), InputBox::Empty);
}

#[test]
fn text_in_any_row_of_the_box_fills_it() {
    for marker in ["❯\u{a0}", "> ", "› "] {
        assert_eq!(look(&format!("READY\nRULE\n{marker}hello-x\nRULE\n  status")), InputBox::Filled);
    }
    assert_eq!(look("RULE\n❯ \n  second line\nRULE\n  status"), InputBox::Filled);
}

#[test]
fn the_box_of_opencode_is_read_up_to_its_edge() {
    let screen = |text: &str| format!("  ┃  asked before\n\n  ┃\n  ┃  {text}\n  ┃\n  ┃  Build · GLM\n  ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀\n  ctrl+p commands");
    assert_eq!(look(&screen("")), InputBox::Empty);
    assert_eq!(look(&screen("hello-x")), InputBox::Filled);
    assert_eq!(look(&screen("                           sidebar")), InputBox::Empty);
}

#[test]
fn a_screen_without_a_box_is_unknown() {
    for screen in ["", "PS C:\\> dir", "❯ asked before\n● READY", "RULE\n Trust this folder?\n ❯ Yes\n   No\n enter to confirm", "RULE\nplain text\nRULE"] {
        assert_eq!(look(screen), InputBox::Unknown, "{screen}");
    }
}
