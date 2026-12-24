//! Recognizes a question an agent program shows with a list of choices (folder trust, permission,
//! a question to the user) on its screen. Enter would pick the marked choice there, so nothing is
//! typed into it.

use std::num::NonZeroU16;
use std::time::{Duration, Instant};

/// The key hint is on one of this many last lines (a status line may follow it).
const HINT_LINES: usize = 3;
/// Most rows between the marked choice and the key hint.
const MENU_ROWS: usize = 24;
/// Characters in front of the marked choice.
pub(super) const MARKERS: [char; 3] = ['❯', '›', '>'];
/// A run of this many line characters separates parts of the screen.
const RULE_WIDTH: usize = 10;
/// Output younger than this at a check may not be drawn completely: it is checked again.
const SETTLE: Duration = Duration::from_millis(300);
/// Silence before the screen of a started program is checked.
const QUIET: Duration = Duration::from_secs(1);
/// A screen that never goes silent (Codex keeps drawing under its question) is checked this often.
const BUSY_RECHECK: Duration = Duration::from_secs(5);

/// When the screen of a session was last checked for a menu, and what was found.
#[derive(Debug, Default)]
pub(crate) struct MenuWatch {
    shown: bool,
    checked: Option<Instant>,
}

impl MenuWatch {
    /// Whether the last check found a menu.
    pub(crate) fn shown(&self) -> bool {
        self.shown
    }

    /// Whether the screen may have changed since the last check. A program that still starts, or
    /// showed a menu, is checked without waiting for silence.
    pub(crate) fn due(&self, now: Instant, last_output: Option<Instant>, starting: bool) -> bool {
        let Some(output) = last_output else { return false };
        let since = |at: Instant| now.saturating_duration_since(at);
        let changed = self.checked.is_none_or(|checked| checked < output + SETTLE);
        let overdue = self.checked.is_none_or(|checked| since(checked) >= BUSY_RECHECK);
        changed && (starting || self.shown || overdue || since(output) >= QUIET)
    }

    pub(crate) fn note(&mut self, now: Instant, shown: bool) {
        self.checked = Some(now);
        self.shown = shown;
    }
}

/// Whether a `cols` x `rows` terminal that got `data` shows a menu.
pub(crate) fn shows_menu(data: &[u8], cols: u16, rows: u16) -> bool {
    let parser = parse(data, cols, rows);
    let screen: Vec<String> = parser.screen().rows(0, cols.max(2)).collect();
    is_menu(&screen)
}

pub(super) fn parse(data: &[u8], cols: u16, rows: u16) -> vt100::Parser {
    let rows = NonZeroU16::new(rows.max(2)).unwrap_or(NonZeroU16::MIN);
    let cols = NonZeroU16::new(cols.max(2)).unwrap_or(NonZeroU16::MIN);
    let mut parser = vt100::Parser::new(rows, cols, 0);
    parser.process(data);
    parser
}

/// A key hint near the end (`enter to confirm`), above it a marked choice (`❯ Yes`) next to another
/// line, and no rule in between: an input box is closed by a rule.
fn is_menu(screen: &[String]) -> bool {
    let filled = (0..screen.len()).rev().filter(|&row| !screen[row].trim().is_empty());
    filled.take(HINT_LINES).any(|row| is_key_hint(&screen[row]) && marked_choice_above(screen, row))
}

fn marked_choice_above(screen: &[String], hint: usize) -> bool {
    for row in (hint.saturating_sub(MENU_ROWS)..hint).rev() {
        if is_rule(&screen[row]) {
            return false;
        }
        if is_marked(&screen[row]) {
            let filled = |row: usize| screen.get(row).is_some_and(|line| !line.trim().is_empty() && !is_rule(line));
            return (row + 1 < hint && filled(row + 1)) || (row > 0 && filled(row - 1));
        }
    }
    false
}

fn is_key_hint(line: &str) -> bool {
    let line = line.to_lowercase();
    let enter = line.contains("enter") && ["confirm", "continue", "select", "submit"].iter().any(|word| line.contains(word));
    enter || line.contains("esc to cancel") || line.contains("esc back")
}

pub(super) fn is_rule(line: &str) -> bool {
    line.trim().chars().take_while(|c| matches!(c, '─' | '━' | '═' | '╰' | '└')).count() >= RULE_WIDTH
}

fn is_marked(line: &str) -> bool {
    let line = line.trim_start_matches(|c: char| c.is_whitespace() || c == '│');
    line.strip_prefix(MARKERS).is_some_and(|choice| choice.starts_with(' ') && !choice.trim().is_empty())
}

#[cfg(test)]
mod tests;
