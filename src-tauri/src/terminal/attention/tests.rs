use super::*;

/// Replays what bash sends for `sleep 8; printf '\e]9;merhaba\a'`: the echo of the typed
/// line (literal backslashes), then the real OSC 9 in a later chunk, wrapped in prompt sequences.
#[test]
fn shell_typed_osc9_after_sleep_produces_a_notice() {
    let attention = SessionAttention::new(false);
    // Captured from bash on Ubuntu with VTE shell integration (OSC 666/7/0/133).
    let prompt = "\x1b]666;vte.shell.postexec=0\x1b\\\x1b]7;file://host/home/user\x1b\\\x1b]0;user@host:~\x1b\\\x1b]666;vte.shell.precmd!\x1b\\\x1b[?2004h\x1b]0;user@host: ~\x07\x1b[01;32muser@host\x1b[00m:\x1b[01;34m~\x1b[00m$ ";
    assert!(attention.observe_output("s1", prompt).is_none());
    let typed = r"sleep 8; printf '\e]9;merhaba\a'";
    for character in typed.chars() {
        let key = character.to_string();
        attention.observe_input(&key);
        assert!(attention.observe_output("s1", &key).is_none());
    }
    attention.observe_input("\r");
    assert!(attention.observe_output("s1", "\r\n\x1b[?2004l\r\x1b]133;C\x1b\\\r\x1b]666;vte.shell.preexec!\x1b\\").is_none());

    let notice = attention
        .observe_output("s1", "\x1b]9;merhaba\x07")
        .expect("OSC 9 from the shell should notify");
    assert_eq!(notice.session_id, "s1");
    assert_eq!(notice.source, "signal");
    assert_eq!(notice.body.as_deref(), Some("merhaba"));
    assert!(attention.observe_output("s1", prompt).is_none());
}

#[test]
fn osc9_split_across_chunks_with_prompt_still_notifies() {
    let attention = SessionAttention::new(false);
    attention.observe_input("\r");
    assert!(attention.observe_output("s1", "\x1b]9;mer").is_none());
    let notice = attention
        .observe_output("s1", "haba\x07\x1b[?2004h\x1b]0;user@host: ~\x07user@host:~$ ")
        .expect("split OSC 9 should notify");
    assert_eq!(notice.body.as_deref(), Some("merhaba"));
}

#[test]
fn each_command_rearms_the_signal() {
    let attention = SessionAttention::new(false);
    attention.observe_input("\r");
    assert!(attention.observe_output("s1", "\x1b]9;one\x07").is_some());
    assert!(attention.observe_output("s1", "\x1b]9;again\x07").is_none());
    attention.observe_input("\r");
    assert!(attention.observe_output("s1", "\x1b]9;two\x07").is_some());
}

#[test]
fn queued_lines_wait_until_the_program_waits_for_input() {
    let attention = SessionAttention::new(true);
    attention.queue_line("a1", "Sub-agent done.");
    assert_eq!(attention.take_deliverable(), None, "not waiting yet");
    attention.observe_output("s1", "\x1b]9;ready\x07");
    assert!(attention.waiting());
    assert_eq!(attention.take_deliverable(), Some(vec![("a1".to_owned(), "Sub-agent done.".to_owned())]));
    assert!(!attention.waiting(), "typing the line makes it busy");
    assert_eq!(attention.take_deliverable(), None);
}

#[test]
fn a_withdrawn_line_is_never_typed() {
    let attention = SessionAttention::new(true);
    attention.queue_line("a1", "Sub-agent done.");
    attention.withdraw_line("a1");
    attention.observe_output("s1", "\x1b]9;ready\x07");
    assert_eq!(attention.take_deliverable(), None);
    assert!(attention.waiting(), "nothing was typed, so it still waits");
}

#[test]
fn a_menu_counts_as_waiting_but_gets_no_queued_line() {
    let attention = SessionAttention::new(true);
    attention.queue_line("a1", "Sub-agent done.");
    attention.observe_output("s1", "\x1b]9;pick one\x07");
    attention.note_menu(Instant::now(), true);
    assert!(attention.waiting() && attention.confirming());
    assert!(!attention.has_deliverable());
    assert_eq!(attention.take_deliverable(), None);
    attention.note_menu(Instant::now(), false);
    assert!(attention.has_deliverable());
}

#[test]
fn text_removed_again_leaves_the_program_waiting() {
    let attention = SessionAttention::new(false);
    attention.observe_output("s1", "\x1b]9;ready\x07");
    attention.queue_line("a1", "Sub-agent done.");
    attention.observe_input("h");
    assert!(!attention.waiting() && !attention.has_deliverable());
    attention.observe_input("\x7f");
    assert!(attention.waiting() && attention.has_deliverable());
    attention.observe_input("h");
    attention.observe_input("\r");
    assert!(!attention.waiting(), "submitted: the program works now");
    attention.observe_input("h");
    attention.observe_input("\x7f");
    assert!(!attention.waiting(), "it was not waiting before");
}

#[test]
fn a_program_that_ends_its_work_while_the_user_types_is_seen_waiting() {
    let attention = SessionAttention::new(false);
    attention.mark_started();
    attention.queue_line("a1", "Sub-agent done.");
    attention.observe_output("s1", "working");
    for key in ["h", "\x7f"] {
        attention.observe_input(key);
    }
    let start = Instant::now();
    attention.settle(start + tracker::IDLE_AFTER - Duration::from_secs(1));
    assert!(!attention.has_deliverable(), "it may still work");
    attention.settle(start + tracker::IDLE_AFTER);
    assert!(attention.has_deliverable());
    attention.observe_input("\r");
    attention.settle(start + tracker::IDLE_AFTER * 3);
    assert!(!attention.has_deliverable(), "it got something to do");
}

fn keys(lines: Option<KeyedLines>) -> Vec<String> {
    lines.unwrap_or_default().into_iter().map(|(key, _)| key).collect()
}

#[test]
fn news_is_typed_into_a_busy_program_and_a_report_waits() {
    let attention = SessionAttention::new(false);
    attention.queue_line("a1", "Sub-agent done.");
    attention.queue_line("spawn:a2", "Opened a2.");
    assert_eq!(attention.take_deliverable(), None, "the program still starts");
    attention.mark_started();
    assert!(attention.has_deliverable());
    assert_eq!(keys(attention.take_deliverable()), ["spawn:a2"]);
    assert!(!attention.has_deliverable());
    attention.observe_output("s1", "\x1b]9;ready\x07");
    assert_eq!(keys(attention.take_deliverable()), ["a1"]);
}

#[test]
fn queued_lines_wait_while_the_user_has_unsent_text() {
    let attention = SessionAttention::new(false);
    attention.mark_started();
    attention.queue_line("spawn:a2", "Opened a2.");
    attention.observe_input("h");
    attention.observe_input("i");
    assert!(!attention.has_deliverable());
    attention.observe_output("s1", &"x".repeat(10));
    assert_eq!(attention.take_deliverable(), None);
    attention.observe_input("\r");
    assert_eq!(keys(attention.take_deliverable()), ["spawn:a2"]);
}

#[test]
fn a_key_that_answers_a_menu_is_no_unsent_text() {
    let attention = SessionAttention::new(false);
    attention.mark_started();
    attention.queue_line("spawn:a2", "Opened a2.");
    attention.note_menu(Instant::now(), true);
    attention.observe_input("1");
    attention.note_menu(Instant::now(), false);
    assert_eq!(keys(attention.take_deliverable()), ["spawn:a2"]);
}
