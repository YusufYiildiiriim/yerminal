//! Local AI agent usage (Codex CLI, Claude Code).
//!
//! Reads only the agents' local JSONL logs. Each file keeps a byte offset in
//! memory so later calls parse just the new complete lines. Only numeric
//! summaries leave this module: no message text, working directories, session
//! or message ids, or project names. Nothing is sent over the network, and only
//! the Claude rate limits are kept in a file (see `claude_limits`): Claude does
//! not log them, it only hands them to its status line command.
//!
//! The on/off gate is the `enabled` flag the frontend passes with each call. The
//! setting itself lives in the webview's localStorage, so this module does not
//! read it; it only refuses to open any file while the flag is false.

use chrono::{DateTime, NaiveDate, TimeZone};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;

mod cache;
mod claude_limits;
mod discover;
mod parse;
mod report;
mod settings_text;
mod status_line;
mod sync;
mod tail;
mod types;

pub use cache::{AgentUsageCache, CodexFileUsage, TrackedFile, UsageRoots};
pub use claude_limits::{parse_capture_args, run_capture};
pub use parse::{parse_claude_line, parse_codex_line};
pub use report::{AgentUsage, AgentUsageSnapshot, LimitSnapshot, LimitWindow, ModelUsage};
pub use status_line::{configure, data_folder, StatusLineReport, StatusLineState};
pub use sync::sync_file;
pub use tail::last_rate_in_file;
pub use types::{ClaudeEntry, ClaudeEvent, CodexEvent, CodexRate, CodexRateWindow, CodexTotals, Source, TokenTotals};

use discover::{accept_any, collect_jsonl, is_codex_name};
use report::{empty_agent, remaining_window};
use tail::cached_rate_tail;

pub const WINDOW_DAYS: i64 = 7;
const DAY_MS: i64 = 86_400_000;
const MAX_DEPTH: usize = 8;
const TAIL_CHUNK: u64 = 64 * 1024;
const TAIL_MAX_BYTES: u64 = 8 * 1024 * 1024;
const TAIL_CANDIDATES: usize = 3;
const READ_ERROR: &str = "Could not read usage logs";
/// Longer lines are skipped without being parsed or buffered in full.
pub const MAX_LINE_BYTES: usize = 1024 * 1024;
/// Upper bound on candidate log files per snapshot.
pub const MAX_CANDIDATE_FILES: usize = 2000;

pub fn collect<Tz: TimeZone>(
    cache: &mut AgentUsageCache,
    roots: &UsageRoots,
    now: DateTime<Tz>,
) -> AgentUsageSnapshot {
    let tz = now.timezone();
    let today = now.date_naive();
    let week_start = today - chrono::Duration::days(WINDOW_DAYS - 1);
    let cutoff_ms = now.timestamp_millis() - WINDOW_DAYS * DAY_MS;
    let in_window = |day: NaiveDate| day >= week_start && day <= today;

    let mut codex_files = Vec::new();
    let mut codex_error = false;
    for root in &roots.codex {
        if collect_jsonl(root, is_codex_name, cutoff_ms, 0, &mut codex_files, MAX_CANDIDATE_FILES).is_err() {
            codex_error = true;
        }
    }
    let mut claude_files = Vec::new();
    let claude_error = collect_jsonl(&roots.claude, accept_any, cutoff_ms, 0, &mut claude_files, MAX_CANDIDATE_FILES).is_err();

    let keep: HashSet<PathBuf> = codex_files.iter().chain(claude_files.iter()).map(|c| c.path.clone()).collect();
    cache.files.retain(|path, _| keep.contains(path));
    cache.rate_tails.retain(|path, _| keep.contains(path));

    for candidate in &codex_files {
        if sync_file(cache, &candidate.path, Source::Codex, &tz).is_err() {
            codex_error = true;
        }
    }
    let mut claude_error = claude_error;
    for candidate in &claude_files {
        if sync_file(cache, &candidate.path, Source::Claude, &tz).is_err() {
            claude_error = true;
        }
    }

    // Codex: daily totals from cached deltas; limits from the newest few files.
    let mut codex = empty_agent("codex", "Codex CLI", true);
    codex.limits_supported = true;
    codex.available = roots.codex.iter().any(|root| root.is_dir());
    for candidate in &codex_files {
        if let Some(file) = cache.files.get(&candidate.path) {
            for (day, totals) in file.codex.daily.range(week_start..=today) {
                codex.week.add(totals);
                if *day == today {
                    codex.today.add(totals);
                }
            }
        }
    }
    let mut newest = codex_files.clone();
    newest.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
    let mut best: Option<CodexEvent> = None;
    for candidate in newest.iter().take(TAIL_CANDIDATES) {
        if let Some(event) = cached_rate_tail(cache, &candidate.path, candidate.size) {
            if best.as_ref().map_or(true, |current| event.at > current.at) {
                best = Some(event);
            }
        }
    }
    if let Some(event) = best {
        if let Some(rate) = event.rate {
            codex.plan_type = rate.plan_type.clone();
            codex.limits = Some(LimitSnapshot {
                primary: rate.primary.map(|window| remaining_window(window, now.timestamp_millis())),
                secondary: rate.secondary.map(|window| remaining_window(window, now.timestamp_millis())),
                observed_at_ms: event.at.timestamp_millis(),
            });
        }
    }
    codex.error = codex_error.then(|| READ_ERROR.to_owned());

    // Claude: dedupe by message id across files, then sum the window.
    let mut claude = empty_agent("claude", "Claude Code", true);
    claude.limits_supported = true;
    claude.limits =
        roots.claude_limits.as_deref().and_then(|path| claude_limits::stored_limits(path, now.timestamp_millis()));
    claude.available = roots.claude.is_dir() || claude.limits.is_some();
    let mut merged: HashMap<&str, ClaudeEntry> = HashMap::new();
    let mut anonymous: Vec<&ClaudeEntry> = Vec::new();
    for candidate in &claude_files {
        if let Some(file) = cache.files.get(&candidate.path) {
            for (id, entry) in &file.claude_by_id {
                if !in_window(entry.day) {
                    continue;
                }
                merged
                    .entry(id.as_str())
                    .and_modify(|existing| existing.absorb(entry))
                    .or_insert_with(|| entry.clone());
            }
            anonymous.extend(file.claude_anonymous.iter().filter(|entry| in_window(entry.day)));
        }
    }
    let mut by_model: BTreeMap<String, u64> = BTreeMap::new();
    for entry in merged.values().chain(anonymous.into_iter()) {
        claude.week.add(&entry.tokens);
        if entry.day == today {
            claude.today.add(&entry.tokens);
        }
        *by_model.entry(entry.model.clone()).or_insert(0) += entry.tokens.total;
    }
    let mut models: Vec<ModelUsage> = by_model
        .into_iter()
        .map(|(model, total)| ModelUsage { model, total })
        .collect();
    models.sort_by(|a, b| b.total.cmp(&a.total).then_with(|| a.model.cmp(&b.model)));
    claude.models = models;
    claude.error = claude_error.then(|| READ_ERROR.to_owned());

    AgentUsageSnapshot {
        status: "ok".to_owned(),
        generated_at_ms: now.timestamp_millis(),
        agents: vec![
            codex,
            claude,
            empty_agent("agy", "Antigravity (agy)", false),
            empty_agent("custom", "Custom agents (agents.toml)", false),
        ],
    }
}

pub fn snapshot_with<Tz: TimeZone>(
    cache: &Mutex<AgentUsageCache>,
    enabled: bool,
    roots: &UsageRoots,
    now: DateTime<Tz>,
) -> Result<AgentUsageSnapshot, String> {
    if !enabled {
        return Ok(AgentUsageSnapshot {
            status: "disabled".to_owned(),
            generated_at_ms: now.timestamp_millis(),
            agents: Vec::new(),
        });
    }
    let mut guard = cache
        .lock()
        .map_err(|_| "Agent usage cache is unavailable".to_owned())?;
    Ok(collect(&mut guard, roots, now))
}

#[cfg(test)]
mod tests;
