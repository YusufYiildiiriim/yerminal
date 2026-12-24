//! Reads whether the input box of an agent program holds text. The keys the user pressed do not
//! tell that: a key may have answered a question, and what Esc or Ctrl+W removes differs between
//! programs.

use vt100::{Color, Screen};

use super::menu::{is_rule, parse, MARKERS};

/// Most rows of an input box.
const BOX_ROWS: u16 = 24;
/// Bright black, the color of a hint in an empty box (Antigravity).
const HINT_COLOR: Color = Color::Idx(8);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum InputBox {
    Empty,
    /// It holds text the user has not submitted.
    Filled,
    /// The screen shows no input box of a known look.
    Unknown,
}

/// The input box on the screen of a `cols` x `rows` terminal that got `data`.
pub(crate) fn input_box(data: &[u8], cols: u16, rows: u16) -> InputBox {
    let parser = parse(data, cols, rows);
    let screen = parser.screen();
    ruled_box(screen).or_else(|| barred_box(screen)).unwrap_or(InputBox::Unknown)
}

/// Claude, Antigravity, Codex: a marker and the text between the last two rules of the screen.
fn ruled_box(screen: &Screen) -> Option<InputBox> {
    let (rows, cols) = size(screen);
    let rule = |row: &u16| is_rule(&line(screen, *row, cols));
    let bottom = (0..rows).rev().find(rule)?;
    let top = (bottom.saturating_sub(BOX_ROWS)..bottom).rev().find(rule)?;
    let first = line(screen, top + 1, cols);
    let text = first.trim_start().strip_prefix(MARKERS)?;
    let marker = u16::try_from(first.chars().count() - text.chars().count()).ok()?;
    let filled = (top + 1..bottom).any(|row| holds_text(screen, row, if row == top + 1 { marker } else { 0 }, cols));
    Some(if filled { InputBox::Filled } else { InputBox::Empty })
}

/// opencode: rows behind a bar, the last one with the model, closed by a corner and half blocks.
fn barred_box(screen: &Screen) -> Option<InputBox> {
    let (rows, cols) = size(screen);
    let starts = |row: u16, bar: char| line(screen, row, cols).trim_start().starts_with(bar);
    let bottom = (0..rows).rev().find(|&row| starts(row, '╹'))?;
    let corner = line(screen, bottom, cols);
    let start = u16::try_from(corner.chars().take_while(|c| *c != '╹').count()).ok()? + 1;
    let end = u16::try_from(corner.chars().take_while(|c| matches!(c, ' ' | '╹' | '▀')).count()).ok()?;
    let top = (0..bottom).rev().take_while(|&row| starts(row, '┃')).last()?;
    let filled = (top..bottom - 1).any(|row| holds_text(screen, row, start, end));
    Some(if filled { InputBox::Filled } else { InputBox::Empty })
}

fn size(screen: &Screen) -> (u16, u16) {
    let (rows, cols) = screen.size();
    (rows.get(), cols.get())
}

fn line(screen: &Screen, row: u16, cols: u16) -> String {
    screen.contents_between(row, 0, row, cols)
}

/// Whether the cells hold anything but a hint, which programs draw faintly.
fn holds_text(screen: &Screen, row: u16, from: u16, to: u16) -> bool {
    (from..to).filter_map(|col| screen.cell(row, col)).any(|cell| {
        let blank = cell.contents().chars().all(char::is_whitespace);
        !blank && !cell.dim() && cell.fgcolor() != HINT_COLOR
    })
}

#[cfg(test)]
mod tests;
