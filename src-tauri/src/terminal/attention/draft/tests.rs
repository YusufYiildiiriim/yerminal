use super::*;

fn after(start: Instant, keys: &[&str]) -> Draft {
    let mut draft = Draft::default();
    keys.iter().for_each(|key| {
        draft.observe(start, key);
    });
    draft
}

fn empty_after(keys: &[&str]) -> bool {
    after(Instant::now(), keys).is_empty()
}

#[test]
fn typed_or_pasted_text_is_a_draft_until_it_is_submitted_or_cleared() {
    assert!(empty_after(&[]));
    assert!(!empty_after(&["h", "i"]));
    assert!(!empty_after(&["\x1b[200~two\rlines\r\x1b[201~"]));
    for end in ["\r", "\x03", "\x15"] {
        assert!(empty_after(&["h", "i", end]));
    }
    assert!(empty_after(&["dir\r"]));
    assert!(!empty_after(&["dir\rec"]));
}

#[test]
fn deleting_every_character_empties_it() {
    assert!(empty_after(&["h", "\u{e9}", "\x7f", "\x7f", "\x7f"]));
    assert!(!empty_after(&["h", "i", "\x7f"]));
}

#[test]
fn a_new_line_inside_the_draft_does_not_submit_it() {
    assert!(!empty_after(&["h", "\x1b\r"]));
    assert!(!empty_after(&["h", "\\", "\r"]));
    assert!(empty_after(&["h", "\\", "\r", "\r"]));
}

#[test]
fn only_an_enter_outside_the_text_submits() {
    let submits = |data| Draft::default().observe(Instant::now(), data);
    assert!(submits("\r") && submits("dir\rec"));
    for data in ["h", "\x1b\r", "\\\r", "\x03", "\x1b[200~a\rb\x1b[201~"] {
        assert!(!submits(data), "{data:?}");
    }
}

#[test]
fn a_recalled_message_is_a_draft_but_terminal_answers_are_not() {
    assert!(!empty_after(&["\x1b[A"]));
    assert!(!empty_after(&["\x1b[A", "\x7f"]), "one character of many was deleted");
    assert!(!empty_after(&["h", "\x1b[B"]), "Down deletes nothing");
    assert!(empty_after(&["\x1b[A", "\x1b[B", "\x1b[B"]));
    assert!(empty_after(&["\x1b[I", "\x1b[12;40R", "\x1b]11;rgb:0/0/0\x07", "\x1b[?2026;2$y", "\x1b[C", "\t"]));
}

#[test]
fn esc_and_ctrl_w_end_a_draft_once_the_screen_shows_an_empty_box() {
    let start = Instant::now();
    for keys in [&["h", "i", "\x1b", "\x1b"][..], &["h", "i", "\x17"]] {
        let mut draft = after(start, keys);
        assert!(!draft.is_empty(), "some programs keep the text");
        assert!(!draft.due(start + Duration::from_secs(2)), "it may not be drawn yet");
        let first = start + KEYS_QUIET;
        assert!(draft.due(first));
        draft.note_box(first, InputBox::Empty);
        assert!(!draft.is_empty(), "the screen may have been half drawn");
        assert!(draft.due(first + Duration::from_secs(1)));
        draft.note_box(first + Duration::from_secs(1), InputBox::Empty);
        assert!(draft.is_empty());
    }
}

#[test]
fn text_seen_in_the_box_stays_a_draft_however_old() {
    let start = Instant::now();
    let mut draft = after(start, &["h", "i", "\x1b", "\x1b"]);
    let late = start + DRAFT_LIMIT * 10;
    draft.note_box(late, InputBox::Filled);
    assert!(!draft.is_empty());
    assert!(!draft.due(late + Duration::from_secs(1)), "no look every second");
    assert!(draft.due(late + RECHECK));
}

#[test]
fn a_draft_on_an_unreadable_screen_ends_after_the_limit() {
    let start = Instant::now();
    let mut draft = after(start, &["1"]);
    draft.note_box(start + DRAFT_LIMIT - Duration::from_secs(1), InputBox::Unknown);
    assert!(!draft.is_empty());
    draft.observe(start + Duration::from_secs(60), "2");
    draft.note_box(start + DRAFT_LIMIT, InputBox::Unknown);
    assert!(!draft.is_empty(), "the time runs from the last key");
    draft.note_box(start + DRAFT_LIMIT + Duration::from_secs(60), InputBox::Unknown);
    assert!(draft.is_empty());
}

#[test]
fn a_key_after_the_look_keeps_the_draft() {
    let start = Instant::now();
    let mut draft = after(start, &["h"]);
    draft.note_box(start + Duration::from_secs(4), InputBox::Empty);
    draft.observe(start + Duration::from_secs(6), "i");
    draft.note_box(start + Duration::from_secs(5), InputBox::Empty);
    draft.note_box(start + Duration::from_secs(10), InputBox::Empty);
    assert!(!draft.is_empty(), "two looks after the last key are needed");
}
