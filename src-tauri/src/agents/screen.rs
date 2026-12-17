//! Plain text of what a sub-agent's terminal shows: its output history is replayed through a
//! terminal emulator (`vt100`) and the last lines of the scrollback plus the screen are returned,
//! without colors or cursor movement.

use std::num::NonZeroU16;

/// Lines `agent_read` returns when it is not told how many.
pub const DEFAULT_LINES: usize = 40;
/// Most lines one `agent_read` returns.
pub const MAX_LINES: usize = 200;
/// Scrollback the emulator keeps; more than enough for [`MAX_LINES`].
const SCROLLBACK: usize = 2_000;

/// Replays `data` on a `cols` x `rows` terminal and returns its last `lines` lines (at most
/// [`MAX_LINES`]; trailing spaces trimmed, blank lines at the end dropped), joined by `\n`.
pub fn last_lines(data: &[u8], cols: u16, rows: u16, lines: usize) -> String {
    let rows_nz = NonZeroU16::new(rows.max(2)).unwrap_or(NonZeroU16::MIN);
    let cols_nz = NonZeroU16::new(cols.max(2)).unwrap_or(NonZeroU16::MIN);
    let mut parser = vt100::Parser::new(rows_nz, cols_nz, SCROLLBACK);
    parser.process(data);
    let all = all_lines(parser.screen_mut());
    let mut kept: Vec<&str> = all.iter().map(|line| line.trim_end()).collect();
    while kept.last().is_some_and(|line| line.is_empty()) {
        kept.pop();
    }
    let start = kept.len().saturating_sub(lines.min(MAX_LINES));
    kept[start..].join("\n")
}

/// Every line of the scrollback followed by every row of the screen, oldest first.
fn all_lines(screen: &mut vt100::Screen) -> Vec<String> {
    let width = screen.size().1.get();
    let height = usize::from(screen.size().0.get());
    screen.set_scrollback(usize::MAX);
    let back = screen.scrollback();
    let mut out = Vec::with_capacity(back + height);
    // At offset `k` the view starts `k` lines above the screen; step down one view at a time and
    // keep only the rows that are still above the screen, then the screen itself at offset 0.
    let mut offset = back;
    while offset > 0 {
        screen.set_scrollback(offset);
        out.extend(screen.rows(0, width).take(offset.min(height)));
        offset = offset.saturating_sub(height);
    }
    screen.set_scrollback(0);
    out.extend(screen.rows(0, width));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colors_and_cursor_moves_are_left_out() {
        let data = b"\x1b[31mred\x1b[0m text\r\n\x1b[2Kline two\r\n";
        assert_eq!(last_lines(data, 40, 5, 10), "red text\nline two");
    }

    #[test]
    fn returns_only_the_last_lines() {
        let data: String = (1..=10).map(|i| format!("l{i}\r\n")).collect();
        assert_eq!(last_lines(data.as_bytes(), 20, 4, 3), "l8\nl9\nl10");
    }

    #[test]
    fn lines_scrolled_off_the_screen_are_kept_in_order() {
        let data: String = (1..=25).map(|i| format!("row {i}\r\n")).collect();
        let text = last_lines(data.as_bytes(), 20, 4, 200);
        let expected: Vec<String> = (1..=25).map(|i| format!("row {i}")).collect();
        assert_eq!(text, expected.join("\n"));
    }

    #[test]
    fn a_redrawn_line_shows_its_last_state() {
        let data = b"working 10%\rworking 99%\r\ndone\r\n";
        assert_eq!(last_lines(data, 20, 4, 10), "working 99%\ndone");
    }

    #[test]
    fn the_line_count_is_capped() {
        let data: String = (1..=400).map(|i| format!("{i}\r\n")).collect();
        let text = last_lines(data.as_bytes(), 20, 10, 10_000);
        assert_eq!(text.lines().count(), MAX_LINES);
        assert!(text.ends_with("400"));
    }

    #[test]
    fn no_output_is_empty() {
        assert_eq!(last_lines(b"", 80, 24, 40), "");
    }
}
