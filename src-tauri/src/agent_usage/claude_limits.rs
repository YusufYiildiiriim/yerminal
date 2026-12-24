//! Claude Code rate limits, taken from the JSON that Claude hands to its status line command.
//!
//! The capture side is the yerminal executable itself, started by Claude as
//! `--claude-usage-capture <folder>`: no window and no Tauri. It keeps two percentages, two reset
//! times and the time of writing, and drops everything else in the input. It prints nothing and
//! ignores every failure, so Claude never notices it.

use super::report::{remaining_window, LimitSnapshot, LimitWindow};
use super::status_line::SETTINGS_FILE;
use super::types::CodexRateWindow;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{IsTerminal, Read};
use std::path::{Path, PathBuf};

pub const CAPTURE_FLAG: &str = "--claude-usage-capture";
/// The last known limits, next to the settings file that switches the capture on.
pub const LIMITS_FILE: &str = "claude-limits.json";
/// Larger input is dropped unread; the real one is a few KB.
pub(super) const MAX_INPUT_BYTES: u64 = 256 * 1024;
const FIVE_HOUR_MINUTES: u64 = 300;
const WEEK_MINUTES: u64 = 10_080;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ClaudeWindow {
    pub used_percentage: f64,
    /// Unix seconds.
    pub resets_at: i64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct ClaudeLimits {
    pub five_hour: Option<ClaudeWindow>,
    pub seven_day: Option<ClaudeWindow>,
    /// When the values last changed, in Unix seconds.
    pub written_at: i64,
}

fn window(value: Option<&Value>) -> Option<ClaudeWindow> {
    let value = value?;
    let used_percentage = value.get("used_percentage")?.as_f64().filter(|used| *used >= 0.0)?;
    let resets_at = value.get("resets_at")?.as_f64().filter(|at| *at > 0.0)? as i64;
    Some(ClaudeWindow { used_percentage, resets_at })
}

/// The limits in a status line input; `None` when it is broken or holds no usable window.
pub fn parse_status_input(input: &[u8], now: i64) -> Option<ClaudeLimits> {
    let value: Value = serde_json::from_slice(input).ok()?;
    let limits = value.get("rate_limits")?;
    let (five_hour, seven_day) = (window(limits.get("five_hour")), window(limits.get("seven_day")));
    (five_hour.is_some() || seven_day.is_some()).then_some(ClaudeLimits { five_hour, seven_day, written_at: now })
}

/// Several sessions report the same account, and an idle one may repeat an old reading: within one
/// window the highest use wins, and a finished window never replaces a later one.
fn newer(stored: Option<ClaudeWindow>, incoming: Option<ClaudeWindow>, now: i64) -> Option<ClaudeWindow> {
    match (stored, incoming) {
        (Some(old), Some(new)) if old.resets_at == new.resets_at => {
            Some(if old.used_percentage > new.used_percentage { old } else { new })
        }
        (Some(old), Some(new)) if new.resets_at <= now && old.resets_at > new.resets_at => Some(old),
        (_, Some(new)) => Some(new),
        (old, None) => old,
    }
}

fn read_limits(path: &Path) -> Option<ClaudeLimits> {
    let mut bytes = Vec::new();
    std::fs::File::open(path).ok()?.take(MAX_INPUT_BYTES).read_to_end(&mut bytes).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Writes through a temporary file of this process and renames, so a reader never sees half a file.
pub(super) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, path)).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Stores the limits found in `input`. Does nothing while the settings file is missing: the "Agent
/// usage" setting is off, and only a session started before that still calls.
pub(super) fn capture(dir: &Path, input: impl Read, now: i64) -> Option<()> {
    if !dir.join(SETTINGS_FILE).is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    input.take(MAX_INPUT_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_INPUT_BYTES {
        return None;
    }
    let incoming = parse_status_input(&bytes, now)?;
    let path = dir.join(LIMITS_FILE);
    let stored = read_limits(&path).unwrap_or_default();
    let merged = ClaudeLimits {
        five_hour: newer(stored.five_hour, incoming.five_hour, now),
        seven_day: newer(stored.seven_day, incoming.seven_day, now),
        written_at: now,
    };
    // An idle session repeats its last reading: that must not make the values look new.
    if (merged.five_hour, merged.seven_day) == (stored.five_hour, stored.seven_day) {
        return Some(());
    }
    write_atomic(&path, &serde_json::to_vec(&merged).ok()?).ok()
}

/// `[exe, --claude-usage-capture, <folder>]` -> folder.
pub fn parse_capture_args(args: &[String]) -> Option<PathBuf> {
    (args.get(1).map(String::as_str) == Some(CAPTURE_FLAG)).then(|| args.get(2).map(PathBuf::from))?
}

/// Capture body: reads standard input, stores the limits, never reports a failure.
pub fn run_capture(dir: &Path) {
    let stdin = std::io::stdin();
    if !stdin.is_terminal() {
        let _ = capture(dir, stdin.lock(), chrono::Utc::now().timestamp());
    }
}

/// The stored limits as the report shows them; a finished window has no percentage.
pub(super) fn stored_limits(path: &Path, now_ms: i64) -> Option<LimitSnapshot> {
    let limits = read_limits(path)?;
    let report = |window: Option<ClaudeWindow>, window_minutes| -> Option<LimitWindow> {
        let ClaudeWindow { used_percentage: used_percent, resets_at } = window?;
        Some(remaining_window(CodexRateWindow { used_percent, window_minutes, resets_at }, now_ms))
    };
    let primary = report(limits.five_hour, FIVE_HOUR_MINUTES);
    let secondary = report(limits.seven_day, WEEK_MINUTES);
    (primary.is_some() || secondary.is_some()).then_some(LimitSnapshot {
        primary,
        secondary,
        observed_at_ms: limits.written_at.saturating_mul(1000),
    })
}
