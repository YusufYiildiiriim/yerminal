//! Per-file usage state and the cache that keeps it between snapshots.

use super::parse::{parse_claude_line, parse_codex_line};
use super::types::{ClaudeEntry, CodexEvent, CodexTotals, Source, TokenTotals};
use chrono::{NaiveDate, TimeZone};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

#[derive(Debug, Default)]
pub struct CodexFileUsage {
    pub prev: Option<CodexTotals>,
    pub daily: BTreeMap<NaiveDate, TokenTotals>,
}

impl CodexFileUsage {
    /// `total_token_usage` is cumulative per session; the day's usage is the delta
    /// attributed to the day of the event. A decrease means a counter reset.
    pub fn apply<Tz: TimeZone>(&mut self, event: &CodexEvent, tz: &Tz) {
        let Some(current) = event.totals else { return };
        let delta = match self.prev {
            Some(prev) if current.total >= prev.total => CodexTotals {
                input: current.input.saturating_sub(prev.input),
                output: current.output.saturating_sub(prev.output),
                cached: current.cached.saturating_sub(prev.cached),
                total: current.total - prev.total,
            },
            _ => current,
        };
        self.prev = Some(current);
        let day = event.at.with_timezone(tz).date_naive();
        let entry = self.daily.entry(day).or_default();
        // Codex input_tokens includes the cached part; keep only the uncached input so
        // input + output + cache_read equals total.
        entry.input += delta.input.saturating_sub(delta.cached);
        entry.output += delta.output;
        entry.cache_read += delta.cached;
        entry.total += delta.total;
    }
}

#[derive(Debug, Default)]
pub struct TrackedFile {
    pub offset: u64,
    pub codex: CodexFileUsage,
    pub claude_by_id: HashMap<String, ClaudeEntry>,
    pub claude_anonymous: Vec<ClaudeEntry>,
}

impl TrackedFile {
    pub fn ingest_line<Tz: TimeZone>(&mut self, source: Source, line: &str, tz: &Tz) {
        match source {
            Source::Codex => {
                if !line.contains("token_count") {
                    return;
                }
                if let Some(event) = parse_codex_line(line) {
                    self.codex.apply(&event, tz);
                }
            }
            Source::Claude => {
                if !line.contains("\"usage\"") {
                    return;
                }
                let Some(event) = parse_claude_line(line) else { return };
                let entry = ClaudeEntry {
                    day: event.at.with_timezone(tz).date_naive(),
                    model: event.model,
                    tokens: event.tokens,
                };
                match event.message_id {
                    Some(id) => {
                        self.claude_by_id
                            .entry(id)
                            .and_modify(|existing| existing.absorb(&entry))
                            .or_insert(entry);
                    }
                    None => self.claude_anonymous.push(entry),
                }
            }
        }
    }
}

#[derive(Debug, Default)]
pub struct AgentUsageCache {
    pub files: HashMap<PathBuf, TrackedFile>,
    pub rate_tails: HashMap<PathBuf, (u64, Option<CodexEvent>)>,
    pub opens: u64,
}

#[derive(Debug, Clone)]
pub struct UsageRoots {
    pub codex: Vec<PathBuf>,
    pub claude: PathBuf,
    /// File with the last known Claude limits (see `claude_limits`).
    pub claude_limits: Option<PathBuf>,
}

impl UsageRoots {
    pub fn from_home(home: &Path) -> Self {
        Self {
            codex: vec![
                home.join(".codex").join("sessions"),
                home.join(".codex").join("archived_sessions"),
            ],
            claude: home.join(".claude").join("projects"),
            claude_limits: None,
        }
    }

    /// Also reads the Claude limits stored in `folder`.
    pub fn with_data_folder(mut self, folder: Option<PathBuf>) -> Self {
        self.claude_limits = folder.map(|folder| folder.join(super::claude_limits::LIMITS_FILE));
        self
    }
}
