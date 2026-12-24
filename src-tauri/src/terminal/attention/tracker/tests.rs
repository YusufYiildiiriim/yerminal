use super::*;
use std::time::{Duration, Instant};

const SECOND: Duration = Duration::from_secs(1);

/// Streams `total` bytes evenly over `span`, starting at `start`. Returns the time of the last chunk.
fn burst(tracker: &mut AttentionTracker, start: Instant, span: Duration, total: usize) -> Instant {
    let steps = 10u32;
    let mut now = start;
    for step in 0..=steps {
        now = start + span * step / steps;
        tracker.on_output(now, total / (steps as usize + 1) + 1);
    }
    now
}

#[test]
fn a_line_typed_while_busy_does_not_hide_or_repeat_the_end_of_the_work() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    tracker.on_output(start, 3000);
    tracker.on_output(start + Duration::from_secs(2), 3000);
    tracker.on_line(start + Duration::from_secs(2));
    let quiet = start + Duration::from_secs(2) + IDLE_AFTER;
    assert!(!tracker.poll(quiet - Duration::from_millis(1), || true));
    assert!(tracker.poll(quiet, || true));
    assert!(!tracker.poll(quiet + IDLE_AFTER, || true));
}

#[test]
fn burst_then_silence_with_running_process_notifies_once() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    let end = burst(&mut tracker, start, 3 * SECOND, 8 * 1024);
    assert!(!tracker.idle_due(end + 5 * SECOND));
    assert!(!tracker.poll(end + 5 * SECOND, || true));
    assert!(tracker.idle_due(end + IDLE_AFTER));
    assert!(tracker.poll(end + IDLE_AFTER, || true));
    assert!(!tracker.poll(end + IDLE_AFTER + SECOND, || true));
    assert!(!tracker.poll(end + 10 * IDLE_AFTER, || true));
}

#[test]
fn silence_at_a_bare_prompt_does_not_notify() {
    let mut tracker = AttentionTracker::default();
    let end = burst(&mut tracker, Instant::now(), 3 * SECOND, 8 * 1024);
    assert!(!tracker.poll(end + IDLE_AFTER, || false));
    // The finished burst is forgotten: a process appearing later does not notify for it.
    assert!(!tracker.poll(end + 2 * IDLE_AFTER, || true));
}

#[test]
fn small_or_short_output_is_not_busy() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    let end = burst(&mut tracker, start, 3 * SECOND, 512);
    assert!(!tracker.poll(end + IDLE_AFTER, || true));

    let mut quick = AttentionTracker::default();
    let end = burst(&mut quick, start, Duration::from_millis(500), 64 * 1024);
    assert!(!quick.poll(end + IDLE_AFTER, || true));
}

#[test]
fn a_gap_restarts_the_burst() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    tracker.on_output(start, 4096);
    tracker.on_output(start + 4 * SECOND, 4096);
    assert!(!tracker.poll(start + 4 * SECOND + IDLE_AFTER, || true));
}

#[test]
fn has_process_is_only_checked_when_idle_is_due() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    assert!(!tracker.poll(start + IDLE_AFTER, || panic!("checked a session that never was busy")));
    let end = burst(&mut tracker, start, 3 * SECOND, 8 * 1024);
    assert!(!tracker.poll(end + SECOND, || panic!("checked before the silence")));
}

#[test]
fn explicit_signal_turns_the_heuristic_off() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    assert!(tracker.on_signal(start, SignalKind::Osc9));
    let end = burst(&mut tracker, start + SECOND, 3 * SECOND, 8 * 1024);
    assert!(!tracker.idle_due(end + IDLE_AFTER));
    assert!(!tracker.poll(end + IDLE_AFTER, || true));
}

#[test]
fn signals_notify_once_per_transition() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    assert!(tracker.on_signal(start, SignalKind::Osc777));
    assert!(!tracker.on_signal(start + SECOND, SignalKind::Osc9));
    // The user answers, then the agent asks again.
    tracker.on_input(start + 2 * SECOND);
    assert!(tracker.on_signal(start + 10 * SECOND, SignalKind::Osc9));
    // A new busy stretch re-arms too.
    let end = burst(&mut tracker, start + 11 * SECOND, 3 * SECOND, 8 * 1024);
    assert!(tracker.on_signal(end + SECOND, SignalKind::Osc9));
}

#[test]
fn bell_right_after_typing_is_ignored() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    tracker.on_input(start);
    assert!(!tracker.on_signal(start + Duration::from_millis(200), SignalKind::Bell));
    // An ignored bell does not count as an explicit signal: the heuristic still works.
    let end = burst(&mut tracker, start + SECOND, 3 * SECOND, 8 * 1024);
    assert!(tracker.poll(end + IDLE_AFTER, || true));
    tracker.on_input(end + IDLE_AFTER + SECOND);
    assert!(tracker.on_signal(end + IDLE_AFTER + 3 * SECOND, SignalKind::Bell));
}

#[test]
fn typing_keeps_the_echo_from_becoming_busy() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    let mut now = start;
    for _ in 0..40 {
        tracker.on_input(now);
        tracker.on_output(now, 400);
        now += Duration::from_millis(150);
    }
    assert!(!tracker.poll(now + IDLE_AFTER, || true));
}

#[test]
fn user_input_filter_skips_terminal_reports() {
    assert!(is_user_input("a"));
    assert!(is_user_input("\r"));
    assert!(is_user_input("\x1b[A"));
    assert!(is_user_input("\x1b"));
    assert!(!is_user_input("\x1b[I"));
    assert!(!is_user_input("\x1b[O"));
    assert!(!is_user_input("\x1b[12;40R"));
    assert!(!is_user_input("\x1b[?1;2c"));
    assert!(!is_user_input("\x1b[<0;10;5M"));
    assert!(!is_user_input("\x1b]11;rgb:0000/0000/0000\x1b\\"));
    assert!(!is_user_input(""));
}

#[test]
fn waiting_starts_at_a_transition_and_ends_with_input_or_new_work() {
    let mut tracker = AttentionTracker::default();
    assert!(!tracker.waiting());
    let start = Instant::now();
    let end = burst(&mut tracker, start, 3 * SECOND, 8 * 1024);
    assert!(!tracker.waiting(), "busy is not waiting");
    assert!(tracker.poll(end + IDLE_AFTER, || true));
    assert!(tracker.waiting());
    tracker.on_input(end + IDLE_AFTER + SECOND);
    assert!(!tracker.waiting(), "the user typed");

    let later = end + 3 * IDLE_AFTER;
    let end = burst(&mut tracker, later, 3 * SECOND, 8 * 1024);
    tracker.poll(end + IDLE_AFTER, || true);
    assert!(tracker.waiting());
    burst(&mut tracker, end + 2 * IDLE_AFTER, 3 * SECOND, 8 * 1024);
    assert!(!tracker.waiting(), "a new busy stretch");
}

#[test]
fn a_signal_marks_waiting_even_when_it_does_not_notify() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    assert!(tracker.on_signal(start, SignalKind::Osc9));
    assert!(tracker.waiting());
    tracker.clear_waiting();
    assert!(!tracker.waiting());
    assert!(!tracker.on_signal(start + SECOND, SignalKind::Osc9), "not re-armed");
    assert!(tracker.waiting());
}

#[test]
fn a_bare_prompt_without_a_program_is_not_waiting() {
    let mut tracker = AttentionTracker::default();
    let end = burst(&mut tracker, Instant::now(), 3 * SECOND, 8 * 1024);
    assert!(!tracker.poll(end + IDLE_AFTER, || false));
    assert!(!tracker.waiting());
}

#[test]
fn a_program_that_only_drew_its_first_screen_waits_after_a_silence() {
    let mut tracker = AttentionTracker::default();
    let start = Instant::now();
    tracker.settle_start(start + 2 * IDLE_AFTER);
    assert!(!tracker.waiting(), "no output yet");
    tracker.on_output(start, 500);
    tracker.settle_start(start + IDLE_AFTER - SECOND);
    assert!(!tracker.waiting());
    assert!(!tracker.idle_due(start + IDLE_AFTER), "it does not notify");
    tracker.settle_start(start + IDLE_AFTER);
    assert!(tracker.waiting() && !tracker.starting());
}

#[test]
fn only_the_first_silence_counts_as_the_start() {
    let mut tracker = AttentionTracker::default();
    let end = burst(&mut tracker, Instant::now(), 3 * SECOND, 8 * 1024);
    assert!(!tracker.starting());
    tracker.on_input(end);
    tracker.settle_start(end + 2 * IDLE_AFTER);
    assert!(!tracker.waiting());
}
