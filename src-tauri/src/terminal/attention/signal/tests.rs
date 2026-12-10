use super::*;

fn parse_all(chunks: &[&str]) -> Vec<AttentionSignal> {
    let mut parser = AttentionSignalParser::default();
    chunks.iter().flat_map(|chunk| parser.feed(chunk)).collect()
}

fn signal(kind: SignalKind, title: Option<&str>, body: Option<&str>) -> AttentionSignal {
    AttentionSignal {
        kind,
        title: title.map(str::to_owned),
        body: body.map(str::to_owned),
    }
}

#[test]
fn osc9_with_bel_or_st_terminator_is_a_signal() {
    assert_eq!(
        parse_all(&["before\x1b]9;Approve the edit?\x07after"]),
        vec![signal(SignalKind::Osc9, None, Some("Approve the edit?"))]
    );
    assert_eq!(
        parse_all(&["\x1b]9;Done\x1b\\"]),
        vec![signal(SignalKind::Osc9, None, Some("Done"))]
    );
}

#[test]
fn osc9_split_across_chunks_is_reassembled() {
    assert_eq!(
        parse_all(&["text\x1b", "]9", ";Wai", "ting for input", "\x1b", "\\tail"]),
        vec![signal(SignalKind::Osc9, None, Some("Waiting for input"))]
    );
}

#[test]
fn conemu_progress_and_other_numeric_subcommands_are_ignored() {
    assert!(parse_all(&["\x1b]9;4;1;50\x07"]).is_empty());
    assert!(parse_all(&["\x1b]9;4;0\x1b\\"]).is_empty());
    // Windows Terminal working-directory report, sent on every prompt.
    assert!(parse_all(&["\x1b]9;9;\"C:\\work\"\x07"]).is_empty());
}

#[test]
fn osc777_notify_carries_title_and_body() {
    assert_eq!(
        parse_all(&["\x1b]777;notify;Codex;Needs approval; now\x07"]),
        vec![signal(SignalKind::Osc777, Some("Codex"), Some("Needs approval; now"))]
    );
    assert!(parse_all(&["\x1b]777;preexec\x07"]).is_empty());
}

#[test]
fn osc99_simple_form_is_a_signal() {
    assert_eq!(
        parse_all(&["\x1b]99;;Hello from kitty\x1b\\"]),
        vec![signal(SignalKind::Osc99, Some("Hello from kitty"), None)]
    );
    assert_eq!(
        parse_all(&["\x1b]99;i=1:p=body;Body text\x07"]),
        vec![signal(SignalKind::Osc99, None, Some("Body text"))]
    );
    assert!(parse_all(&["\x1b]99;i=1:p=?;\x07"]).is_empty());
}

#[test]
fn standalone_bel_is_a_signal_but_osc_terminator_is_not() {
    assert_eq!(parse_all(&["ding\x07"]), vec![signal(SignalKind::Bell, None, None)]);
    // Title change ends with BEL: neither a signal nor a bell.
    assert!(parse_all(&["\x1b]0;my title\x07"]).is_empty());
    assert!(parse_all(&["\x1b]0;my ", "title", "\x07"]).is_empty());
}

#[test]
fn bel_inside_split_osc_is_not_counted_as_bell() {
    assert_eq!(
        parse_all(&["\x1b]2;x", "\x07", "\x07"]),
        vec![signal(SignalKind::Bell, None, None)]
    );
}

#[test]
fn other_escape_sequences_pass_without_signals() {
    assert!(parse_all(&["\x1b[31mred\x1b[0m \x1b[?25l"]).is_empty());
}

#[test]
fn oversized_osc_is_dropped_and_parsing_recovers() {
    let huge = format!("\x1b]9;{}\x07", "x".repeat(MAX_OSC_BYTES * 2));
    assert!(parse_all(&[&huge]).is_empty());
    assert_eq!(
        parse_all(&[&huge, "\x1b]9;after\x07"]),
        vec![signal(SignalKind::Osc9, None, Some("after"))]
    );
}

#[test]
fn long_messages_are_truncated() {
    let long = "y".repeat(MAX_TEXT_CHARS + 50);
    let signals = parse_all(&[&format!("\x1b]9;{long}\x07")]);
    assert_eq!(signals[0].body.as_deref().map(|body| body.chars().count()), Some(MAX_TEXT_CHARS));
}
