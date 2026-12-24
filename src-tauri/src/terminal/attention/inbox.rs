//! Lines waiting to be typed into a session (a sub-agent's report notice for its parent, news of a
//! sub-agent opened further down). They are
//! typed only while the program in the session waits for input, never into a busy one; until then
//! they are queued. Each line has a key (from the sub-agent id), so a newer line replaces an older one
//! and a line the parent no longer needs can be withdrawn.

use std::collections::VecDeque;

/// Most lines kept per session; beyond this the oldest news line is dropped (a later reply still
/// carries it), or the oldest line when there is none.
const MAX_LINES: usize = 16;
/// Start of the keys of news lines (see `agents::notices`).
pub(crate) const NEWS_KEY: &str = "spawn:";
/// Most keys of typed lines remembered per session.
const MAX_TYPED: usize = 256;

#[derive(Debug, Default)]
pub(crate) struct Inbox {
    lines: Vec<(String, String)>,
    typed: VecDeque<String>,
}

impl Inbox {
    /// Queues `line` under `key`, replacing a line queued under the same key.
    pub(crate) fn queue(&mut self, key: &str, line: &str) {
        self.withdraw(key);
        self.typed.retain(|k| k != key);
        if self.lines.len() >= MAX_LINES {
            let oldest = self.lines.iter().position(|(k, _)| k.starts_with(NEWS_KEY)).unwrap_or(0);
            self.lines.remove(oldest);
        }
        self.lines.push((key.to_owned(), line.to_owned()));
    }

    /// Drops the line queued under `key`, if any.
    pub(crate) fn withdraw(&mut self, key: &str) {
        self.lines.retain(|(k, _)| k != key);
    }

    /// Whether the line last queued under `key` was taken to be typed (not dropped or withdrawn).
    pub(crate) fn typed(&self, key: &str) -> bool {
        self.typed.iter().any(|k| k == key)
    }

    /// Takes every queued line, joined by spaces into one line; `None` when nothing is queued.
    pub(crate) fn take(&mut self) -> Option<String> {
        if self.lines.is_empty() {
            return None;
        }
        let lines = std::mem::take(&mut self.lines);
        self.typed.extend(lines.iter().map(|(key, _)| key.clone()));
        let excess = self.typed.len().saturating_sub(MAX_TYPED);
        self.typed.drain(..excess);
        Some(lines.into_iter().map(|(_, line)| line).collect::<Vec<_>>().join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_joined_in_order_and_taken_once() {
        let mut inbox = Inbox::default();
        assert_eq!(inbox.take(), None);
        inbox.queue("a", "first.");
        inbox.queue("b", "second.");
        assert_eq!(inbox.take().as_deref(), Some("first. second."));
        assert_eq!(inbox.take(), None);
    }

    #[test]
    fn a_key_keeps_only_its_newest_line_and_can_be_withdrawn() {
        let mut inbox = Inbox::default();
        inbox.queue("a", "old.");
        inbox.queue("b", "other.");
        inbox.queue("a", "new.");
        assert_eq!(inbox.take().as_deref(), Some("other. new."));
        inbox.queue("a", "x.");
        inbox.withdraw("a");
        assert_eq!(inbox.take(), None);
    }

    #[test]
    fn only_a_taken_line_counts_as_typed_until_its_key_is_queued_again() {
        let mut inbox = Inbox::default();
        inbox.queue("a", "first.");
        inbox.queue("b", "second.");
        inbox.withdraw("b");
        assert!(!inbox.typed("a"));
        inbox.take();
        assert!(inbox.typed("a") && !inbox.typed("b"));
        inbox.queue("a", "again.");
        assert!(!inbox.typed("a"));
    }

    #[test]
    fn the_queue_is_bounded() {
        let mut inbox = Inbox::default();
        for i in 0..40 {
            inbox.queue(&i.to_string(), &i.to_string());
        }
        let all = inbox.take().unwrap();
        assert_eq!(all.split(' ').count(), MAX_LINES);
        assert!(all.ends_with("39"));
    }

    #[test]
    fn news_lines_never_push_out_a_report() {
        let mut inbox = Inbox::default();
        inbox.queue("a1", "report");
        for i in 0..40 {
            inbox.queue(&format!("{NEWS_KEY}{i}"), "news");
        }
        assert!(!inbox.typed("spawn:0"));
        assert!(inbox.take().unwrap().starts_with("report "));
        assert!(!inbox.typed("spawn:0"), "a dropped line was not typed");
    }
}
