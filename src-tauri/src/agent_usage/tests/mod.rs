//! Tests for the agent usage parsers, sync and snapshot.

use super::*;
use std::path::Path;
use chrono::{Duration, NaiveDate, Utc};
use std::fs::{self, OpenOptions};
use std::io::Write;

const CODEX_TOKEN_LINE: &str = r#"{"timestamp":"2026-11-20T10:00:00.000Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":1000,"cached_input_tokens":400,"output_tokens":200,"reasoning_output_tokens":50,"total_tokens":1200}},"rate_limits":{"primary":{"used_percent":25.0,"window_minutes":300,"resets_at":1763632800},"secondary":{"used_percent":40.5,"window_minutes":10080,"resets_at":1764000000},"plan_type":"plus"}}}"#;

const CLAUDE_ASSISTANT_LINE: &str = r#"{"type":"assistant","timestamp":"2026-11-20T09:00:00.000Z","cwd":"/synthetic/project","message":{"id":"msg_A","model":"claude-sonnet-x","usage":{"input_tokens":10,"output_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":20}}}"#;

fn day(y: i32, m: u32, d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(y, m, d).unwrap()
}

fn codex_line(at: DateTime<Utc>, total: u64) -> String {
    format!(
        r#"{{"timestamp":"{}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":{t},"cached_input_tokens":0,"output_tokens":0,"reasoning_output_tokens":0,"total_tokens":{t}}}}}}}}}"#,
        at.to_rfc3339(),
        t = total
    )
}

fn codex_rate_line(at: DateTime<Utc>, used: f64) -> String {
    codex_rate_line_resetting(at, used, at.timestamp() + 3 * 3600)
}

fn codex_rate_line_resetting(at: DateTime<Utc>, used: f64, resets_at: i64) -> String {
    format!(
        r#"{{"timestamp":"{}","type":"event_msg","payload":{{"type":"token_count","info":null,"rate_limits":{{"primary":{{"used_percent":{used},"window_minutes":300,"resets_at":{resets_at}}},"secondary":null,"plan_type":"plus"}}}}}}"#,
        at.to_rfc3339(),
        used = used,
        resets_at = resets_at
    )
}

fn codex_session_meta() -> String {
    concat!(
        r#"{"timestamp":"2026-11-20T08:00:00.000Z","type":"session_meta","payload":{"id":"SYNTH_CODEX_SESSION","cwd":"C:/SYNTH_CWD_MARKER","cli_version":"0.0.0"}}"#,
        "\n",
        r#"{"timestamp":"2026-11-20T08:00:01.000Z","type":"response_item","payload":{"type":"message","role":"user","content":"SYNTH_TEXT_MARKER"}}"#,
    )
    .to_owned()
}

fn claude_user_line(at: DateTime<Utc>) -> String {
    format!(
        r#"{{"type":"user","sessionId":"SYNTH_CLAUDE_SESSION","cwd":"C:/SYNTH_CWD_MARKER","timestamp":"{}","message":{{"role":"user","content":"SYNTH_TEXT_MARKER"}}}}"#,
        at.to_rfc3339()
    )
}

fn claude_line(at: DateTime<Utc>, id: &str, model: &str, input: u64, output: u64) -> String {
    format!(
        r#"{{"type":"assistant","timestamp":"{}","message":{{"id":"{}","model":"{}","usage":{{"input_tokens":{},"output_tokens":{},"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}}}}"#,
        at.to_rfc3339(),
        id,
        model,
        input,
        output
    )
}

fn append(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut file = OpenOptions::new().create(true).append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn event(ts: &str, total: u64) -> CodexEvent {
    CodexEvent {
        at: DateTime::parse_from_rfc3339(ts).unwrap(),
        totals: Some(CodexTotals { input: total, output: 0, cached: 0, total }),
        rate: None,
    }
}

mod claude_limits;
mod parse;
mod snapshot;
mod status_line;
mod sync;
