use super::*;

#[test]
fn output_history_assigns_increasing_sequences() {
    let mut history = TerminalOutputHistory::default();

    let first = history.append("session-a".to_owned(), "first\n".to_owned());
    let second = history.append("session-a".to_owned(), "second\r\n".to_owned());
    let third = history.append("session-a".to_owned(), "third".to_owned());

    assert_eq!(first.sequence, 1);
    assert_eq!(second.sequence, 2);
    assert_eq!(third.sequence, 3);

    let snapshot = history.snapshot();
    assert_eq!(snapshot.through_sequence, 3);
    assert_eq!(snapshot.events.len(), 3);
    assert_eq!(snapshot.events[0].session_id, "session-a");
    assert_eq!(snapshot.events[0].data, "first\n");
    assert_eq!(snapshot.events[2].data, "third");
}

#[test]
fn output_history_evicts_old_events_within_retention_limit() {
    let mut history = TerminalOutputHistory::default();

    for index in 0..1500 {
        let data = format!("event-{index:04}-{}", "x".repeat(2000));
        history.append("session-a".to_owned(), data);
    }

    let snapshot = history.snapshot();
    assert_eq!(snapshot.through_sequence, 1500);
    assert!(
        snapshot.events.len() < 1500,
        "history should evict older events"
    );

    let retained_bytes: usize = snapshot.events.iter().map(|event| event.data.len()).sum();
    assert!(
        retained_bytes <= 1024 * 1024,
        "retained {retained_bytes} bytes exceeds 1 MiB"
    );

    let newest = snapshot.events.last().expect("history keeps recent events");
    assert_eq!(newest.sequence, 1500);
    assert!(newest.data.starts_with("event-1499-"));
    assert!(newest.data.ends_with("xxxxxxxxxx"));
}

#[test]
fn output_history_keeps_newest_event_even_when_it_alone_exceeds_the_cap() {
    let mut history = TerminalOutputHistory::default();

    history.append("session-a".to_owned(), "old\n".to_owned());
    let big = "y".repeat(1024 * 1024 + 4096);
    history.append("session-a".to_owned(), big.clone());

    let snapshot = history.snapshot();
    assert_eq!(snapshot.events.len(), 1);
    assert_eq!(snapshot.events[0].sequence, 2);
    assert_eq!(snapshot.events[0].data, big);
}

