//! Token and event types shared by the usage parsers and the aggregation.

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenTotals {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
    pub total: u64,
}

impl TokenTotals {
    pub(super) fn add(&mut self, other: &TokenTotals) {
        self.input += other.input;
        self.output += other.output;
        self.cache_read += other.cache_read;
        self.cache_write += other.cache_write;
        self.total += other.total;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CodexTotals {
    pub input: u64,
    pub output: u64,
    pub cached: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CodexRateWindow {
    pub used_percent: f64,
    pub window_minutes: u64,
    pub resets_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CodexRate {
    pub primary: Option<CodexRateWindow>,
    pub secondary: Option<CodexRateWindow>,
    pub plan_type: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CodexEvent {
    pub at: DateTime<FixedOffset>,
    pub totals: Option<CodexTotals>,
    pub rate: Option<CodexRate>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClaudeEvent {
    pub message_id: Option<String>,
    pub at: DateTime<FixedOffset>,
    pub model: String,
    pub tokens: TokenTotals,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClaudeEntry {
    pub day: NaiveDate,
    pub model: String,
    pub tokens: TokenTotals,
}

impl ClaudeEntry {
    /// Streaming logs repeat one message with growing usage; keep the largest value per field.
    pub fn absorb(&mut self, other: &ClaudeEntry) {
        let (mine, theirs) = (&mut self.tokens, other.tokens);
        mine.input = mine.input.max(theirs.input);
        mine.output = mine.output.max(theirs.output);
        mine.cache_read = mine.cache_read.max(theirs.cache_read);
        mine.cache_write = mine.cache_write.max(theirs.cache_write);
        mine.total = mine.total.max(theirs.total);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Codex,
    Claude,
}
