//! Lines waiting to be typed into a session (a sub-agent's report notice for its parent). They are
//! typed only while the program in the session waits for input, never into a busy one; until then
//! they are queued. Each line has a key (the sub-agent id), so a newer line replaces an older one
//! and a line the parent no longer needs can be withdrawn.

/// Most lines kept per session; the oldest is dropped beyond this.
const MAX_LINES: usize = 16;

#[derive(Debug, Default)]
pub(crate) struct Inbox {
    lines: Vec<(String, String)>,
}

impl Inbox {
    /// Queues `line` under `key`, replacing a line queued under the same key.
    pub(crate) fn queue(&mut self, key: &str, line: &str) {
        self.withdraw(key);
        if self.lines.len() >= MAX_LINES {
            self.lines.remove(0);
        }
        self.lines.push((key.to_owned(), line.to_owned()));
    }

    /// Drops the line queued under `key`, if any.
    pub(crate) fn withdraw(&mut self, key: &str) {
        self.lines.retain(|(k, _)| k != key);
    }

    /// Takes every queued line, joined by spaces into one line; `None` when nothing is queued.
    pub(crate) fn take(&mut self) -> Option<String> {
        if self.lines.is_empty() {
            return None;
        }
        let lines = std::mem::take(&mut self.lines);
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
    fn the_queue_is_bounded() {
        let mut inbox = Inbox::default();
        for i in 0..40 {
            inbox.queue(&i.to_string(), &i.to_string());
        }
        let all = inbox.take().unwrap();
        assert_eq!(all.split(' ').count(), MAX_LINES);
        assert!(all.ends_with("39"));
    }
}
