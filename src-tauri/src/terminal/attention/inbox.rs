//! Lines waiting to be typed into a session (a sub-agent's report notice for its parent, news of a
//! sub-agent opened further down). A report is typed only while the program in the session waits for
//! input. News is typed into a busy program, too: agent programs keep a line entered during their
//! work and take it up on their own. Until then lines are queued. Each line has a key (from the sub-agent id), so a newer line replaces an older one
//! and a line the parent no longer needs can be withdrawn.

use std::collections::VecDeque;

/// Most lines kept per session; beyond this the oldest news line is dropped (a later reply still
/// carries it), or the oldest line when there is none.
const MAX_LINES: usize = 16;
/// Start of the keys of news lines (see `agents::notices`): an opened sub-agent, and one that
/// waits for a confirmation.
pub(crate) const NEWS_KEY: &str = "spawn:";
pub(crate) const CONFIRM_KEY: &str = "confirm:";
/// Most keys of typed lines remembered per session.
const MAX_TYPED: usize = 256;

fn is_news(key: &str) -> bool {
    key.starts_with(NEWS_KEY) || key.starts_with(CONFIRM_KEY)
}

/// Queued lines with their keys, oldest first.
pub(crate) type KeyedLines = Vec<(String, String)>;

#[derive(Debug, Default)]
pub(crate) struct Inbox {
    lines: KeyedLines,
    typed: VecDeque<String>,
}

impl Inbox {
    /// Queues `line` under `key`, replacing a line queued under the same key.
    pub(crate) fn queue(&mut self, key: &str, line: &str) {
        self.withdraw(key);
        self.typed.retain(|k| k != key);
        if self.lines.len() >= MAX_LINES {
            let oldest = self.lines.iter().position(|(k, _)| is_news(k)).unwrap_or(0);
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

    pub(crate) fn is_empty(&self) -> bool {
        self.lines.is_empty()
    }

    pub(crate) fn has_news(&self) -> bool {
        self.lines.iter().any(|(key, _)| is_news(key))
    }

    /// Takes every queued line; `None` when nothing is queued.
    pub(crate) fn take(&mut self) -> Option<KeyedLines> {
        let lines = std::mem::take(&mut self.lines);
        self.note_typed(lines)
    }

    /// Takes the queued news lines only.
    pub(crate) fn take_news(&mut self) -> Option<KeyedLines> {
        let (news, rest) = std::mem::take(&mut self.lines).into_iter().partition(|(key, _)| is_news(key));
        self.lines = rest;
        self.note_typed(news)
    }

    fn note_typed(&mut self, lines: KeyedLines) -> Option<KeyedLines> {
        if lines.is_empty() {
            return None;
        }
        self.typed.extend(lines.iter().map(|(key, _)| key.clone()));
        let excess = self.typed.len().saturating_sub(MAX_TYPED);
        self.typed.drain(..excess);
        Some(lines)
    }

    /// Puts taken lines back in front, except those whose key was queued anew.
    pub(crate) fn restore(&mut self, lines: KeyedLines) {
        let mut lines: Vec<_> = lines.into_iter().filter(|(key, _)| self.typed(key)).collect();
        self.typed.retain(|key| lines.iter().all(|(k, _)| k != key));
        lines.append(&mut self.lines);
        self.lines = lines;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn take(inbox: &mut Inbox) -> Option<String> {
        let lines = inbox.take()?;
        Some(lines.into_iter().map(|(_, line)| line).collect::<Vec<_>>().join(" "))
    }

    #[test]
    fn restored_lines_come_first_and_do_not_count_as_typed() {
        let mut inbox = Inbox::default();
        inbox.queue("a", "first.");
        inbox.queue("b", "second.");
        let taken = inbox.take().unwrap();
        inbox.queue("c", "third.");
        inbox.queue("b", "newer.");
        inbox.restore(taken);
        assert!(!inbox.typed("a") && !inbox.typed("b"));
        assert_eq!(take(&mut inbox).as_deref(), Some("first. third. newer."));
    }

    #[test]
    fn lines_are_joined_in_order_and_taken_once() {
        let mut inbox = Inbox::default();
        assert_eq!(take(&mut inbox), None);
        inbox.queue("a", "first.");
        inbox.queue("b", "second.");
        assert_eq!(take(&mut inbox).as_deref(), Some("first. second."));
        assert_eq!(take(&mut inbox), None);
    }

    #[test]
    fn a_key_keeps_only_its_newest_line_and_can_be_withdrawn() {
        let mut inbox = Inbox::default();
        inbox.queue("a", "old.");
        inbox.queue("b", "other.");
        inbox.queue("a", "new.");
        assert_eq!(take(&mut inbox).as_deref(), Some("other. new."));
        inbox.queue("a", "x.");
        inbox.withdraw("a");
        assert_eq!(take(&mut inbox), None);
    }

    #[test]
    fn only_a_taken_line_counts_as_typed_until_its_key_is_queued_again() {
        let mut inbox = Inbox::default();
        inbox.queue("a", "first.");
        inbox.queue("b", "second.");
        inbox.withdraw("b");
        assert!(!inbox.typed("a"));
        take(&mut inbox);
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
        let all = take(&mut inbox).unwrap();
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
        assert!(take(&mut inbox).unwrap().starts_with("report "));
        assert!(!inbox.typed("spawn:0"), "a dropped line was not typed");
    }
}
