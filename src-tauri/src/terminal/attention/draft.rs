//! Whether the user has typed something into the program and not submitted it yet. A line the app
//! types on its own would be appended to that text and submit it, so it waits meanwhile.
//!
//! Only keys are seen, not the input box, so this is an estimate that prefers to wait: a key the
//! program treats as a command counts as text until Enter, Ctrl+C or Ctrl+U.

const PASTE_START: &str = "\x1b[200~";
const PASTE_END: &str = "\x1b[201~";

#[derive(Debug, Default)]
pub(super) struct Draft {
    /// Characters typed since the input box was last empty.
    length: usize,
    /// The last character was a backslash; Enter after it starts a new line in agent programs.
    escaped: bool,
}

impl Draft {
    pub(super) fn is_empty(&self) -> bool {
        self.length == 0
    }

    /// Notes what the user sent to the program: a key, a paste, or several keys at once.
    pub(super) fn observe(&mut self, data: &str) {
        let mut rest = data;
        while let Some(character) = rest.chars().next() {
            if let Some(paste) = rest.strip_prefix(PASTE_START) {
                let (text, after) = paste.split_once(PASTE_END).unwrap_or((paste, ""));
                self.length = self.length.saturating_add(text.chars().count());
                self.escaped = false;
                rest = after;
                continue;
            }
            if character == '\x1b' {
                self.escape(rest);
                return;
            }
            self.key(character);
            rest = &rest[character.len_utf8()..];
        }
    }

    fn key(&mut self, character: char) {
        match character {
            '\r' if !self.escaped => self.length = 0,
            '\x03' | '\x15' => self.length = 0,
            '\x7f' | '\x08' => self.length = self.length.saturating_sub(1),
            '\r' | '\n' => self.length = self.length.saturating_add(1),
            character if character.is_control() => {}
            _ => self.length = self.length.saturating_add(1),
        }
        self.escaped = character == '\\';
    }

    /// An escape sequence: Up brings back an earlier message, Down leaves it again, and Alt+Enter
    /// starts a new line. Other keys and the terminal's own answers change no text.
    fn escape(&mut self, sequence: &str) {
        match sequence {
            "\x1b[A" | "\x1bOA" | "\x1b\r" => self.length = self.length.saturating_add(1),
            "\x1b[B" | "\x1bOB" => self.length = self.length.saturating_sub(1),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty_after(keys: &[&str]) -> bool {
        let mut draft = Draft::default();
        keys.iter().for_each(|key| draft.observe(key));
        draft.is_empty()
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
    fn a_recalled_message_is_a_draft_but_terminal_answers_are_not() {
        assert!(!empty_after(&["\x1b[A"]));
        assert!(empty_after(&["\x1b[A", "\x1b[B", "\x1b[B"]));
        assert!(empty_after(&["\x1b[I", "\x1b[12;40R", "\x1b]11;rgb:0/0/0\x07", "\x1b[?2026;2$y", "\x1b[C", "\t"]));
    }
}
