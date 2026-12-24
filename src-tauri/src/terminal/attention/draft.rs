//! Whether the user has typed something into the program and not submitted it yet. A line the app
//! types on its own would be appended to that text and submit it, so it waits meanwhile.
//!
//! The keys only tell that there may be text: a key can answer a question, and Esc, Esc twice or
//! Ctrl+W remove text in some programs and not in others. So the keys alone never end a draft
//! except where all programs agree, and while a line waits the screen decides (see [`InputBox`]).

use std::time::{Duration, Instant};

use super::input_box::InputBox;

const PASTE_START: &str = "\x1b[200~";
const PASTE_END: &str = "\x1b[201~";
/// Time without a key before the screen is asked: the program has drawn the last one by then.
const KEYS_QUIET: Duration = Duration::from_secs(3);
/// Pause between two looks at a box that holds text.
const RECHECK: Duration = Duration::from_secs(5);
/// Time without a key after which text is no longer assumed when the screen shows no known box.
pub(super) const DRAFT_LIMIT: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Default)]
pub(super) struct Draft {
    /// Characters typed since the input box was last empty.
    length: usize,
    /// Steps back in the history of messages: each brought text of unknown length.
    recalled: usize,
    /// The last character was a backslash; Enter after it starts a new line in agent programs.
    escaped: bool,
    last_key: Option<Instant>,
    checked: Option<Instant>,
    /// The last look found the box empty. One look can hit a half-drawn screen, two do not.
    seen_empty: bool,
}

impl Draft {
    pub(super) fn is_empty(&self) -> bool {
        self.length == 0 && self.recalled == 0
    }

    /// Whether the screen should be asked now if the box still holds text.
    pub(super) fn due(&self, now: Instant) -> bool {
        let past = |at: Option<Instant>, wait| at.is_none_or(|at| now.saturating_duration_since(at) >= wait);
        !self.is_empty() && past(self.last_key, KEYS_QUIET) && (self.seen_empty || past(self.checked, RECHECK))
    }

    /// Notes what the screen showed at `now`. Text that is seen is never given up.
    pub(super) fn note_box(&mut self, now: Instant, shown: InputBox) {
        if self.last_key.is_some_and(|key| key > now) {
            return;
        }
        let expired = self.last_key.is_none_or(|key| now.saturating_duration_since(key) >= DRAFT_LIMIT);
        let gone = match shown {
            InputBox::Empty => self.seen_empty,
            InputBox::Filled => false,
            InputBox::Unknown => expired,
        };
        if gone {
            self.clear();
        }
        self.checked = Some(now);
        self.seen_empty = !gone && shown == InputBox::Empty;
    }

    fn clear(&mut self) {
        self.length = 0;
        self.recalled = 0;
    }

    /// Notes what the user sent to the program: a key, a paste, or several keys at once. Returns
    /// whether an Enter submitted something.
    pub(super) fn observe(&mut self, now: Instant, data: &str) -> bool {
        let mut submitted = false;
        self.last_key = Some(now);
        self.seen_empty = false;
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
                return submitted;
            }
            submitted |= character == '\r' && !self.escaped;
            self.key(character);
            rest = &rest[character.len_utf8()..];
        }
        submitted
    }

    fn key(&mut self, character: char) {
        match character {
            '\r' if !self.escaped => self.clear(),
            '\x03' | '\x15' => self.clear(),
            '\x7f' | '\x08' => self.length = self.length.saturating_sub(1),
            '\r' | '\n' => self.length = self.length.saturating_add(1),
            character if character.is_control() => {}
            _ => self.length = self.length.saturating_add(1),
        }
        self.escaped = character == '\\';
    }

    /// An escape sequence: Up brings back an earlier message, Down leaves it again, and Alt+Enter
    /// starts a new line. Other keys and the terminal's own answers change no text for certain.
    fn escape(&mut self, sequence: &str) {
        match sequence {
            "\x1b[A" | "\x1bOA" => self.recalled = self.recalled.saturating_add(1),
            "\x1b[B" | "\x1bOB" => self.recalled = self.recalled.saturating_sub(1),
            "\x1b\r" => self.length = self.length.saturating_add(1),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests;
