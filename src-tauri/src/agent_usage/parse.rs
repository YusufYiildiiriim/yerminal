//! Line parsers for the Codex and Claude JSONL logs. Only numeric fields are kept.

use super::types::{ClaudeEvent, CodexEvent, CodexRate, CodexRateWindow, CodexTotals, TokenTotals};
use chrono::DateTime;
use serde::Deserialize;

// Only the fields we need. Unknown fields (text, cwd, ids) are skipped by serde.
#[derive(Deserialize)]
struct CodexEnvelope {
    timestamp: Option<String>,
    payload: Option<CodexPayload>,
}

#[derive(Deserialize)]
struct CodexPayload {
    #[serde(rename = "type", default)]
    kind: Option<String>,
    #[serde(default)]
    info: Option<CodexInfo>,
    #[serde(default)]
    rate_limits: Option<CodexRateRaw>,
}

#[derive(Deserialize)]
struct CodexInfo {
    #[serde(default)]
    total_token_usage: Option<CodexUsageRaw>,
}

#[derive(Deserialize)]
struct CodexUsageRaw {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cached_input_tokens: Option<u64>,
    total_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct CodexRateRaw {
    primary: Option<CodexWindowRaw>,
    secondary: Option<CodexWindowRaw>,
    plan_type: Option<String>,
}

#[derive(Deserialize)]
struct CodexWindowRaw {
    used_percent: Option<f64>,
    window_minutes: Option<f64>,
    resets_at: Option<f64>,
}

#[derive(Deserialize)]
struct ClaudeEnvelope {
    #[serde(rename = "type")]
    kind: Option<String>,
    timestamp: Option<String>,
    message: Option<ClaudeMessage>,
}

#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeUsageRaw>,
}

#[derive(Deserialize)]
struct ClaudeUsageRaw {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
}

fn window_from_raw(raw: CodexWindowRaw) -> Option<CodexRateWindow> {
    Some(CodexRateWindow {
        used_percent: raw.used_percent?,
        window_minutes: raw.window_minutes? as u64,
        resets_at: raw.resets_at? as i64,
    })
}

pub fn parse_codex_line(line: &str) -> Option<CodexEvent> {
    if !line.contains("token_count") {
        return None;
    }
    let envelope: CodexEnvelope = serde_json::from_str(line).ok()?;
    let payload = envelope.payload?;
    if payload.kind.as_deref() != Some("token_count") {
        return None;
    }
    let at = DateTime::parse_from_rfc3339(envelope.timestamp.as_deref()?).ok()?;
    let totals = payload
        .info
        .and_then(|info| info.total_token_usage)
        .map(|usage| {
            let input = usage.input_tokens.unwrap_or(0);
            let output = usage.output_tokens.unwrap_or(0);
            CodexTotals {
                input,
                output,
                cached: usage.cached_input_tokens.unwrap_or(0),
                total: usage.total_tokens.unwrap_or(input + output),
            }
        });
    let rate = payload.rate_limits.and_then(|raw| {
        let primary = raw.primary.and_then(window_from_raw);
        let secondary = raw.secondary.and_then(window_from_raw);
        (primary.is_some() || secondary.is_some()).then_some(CodexRate {
            primary,
            secondary,
            plan_type: raw.plan_type,
        })
    });
    Some(CodexEvent { at, totals, rate })
}

pub fn parse_claude_line(line: &str) -> Option<ClaudeEvent> {
    if !line.contains("\"usage\"") {
        return None;
    }
    let envelope: ClaudeEnvelope = serde_json::from_str(line).ok()?;
    if envelope.kind.as_deref() != Some("assistant") {
        return None;
    }
    let message = envelope.message?;
    let usage = message.usage?;
    let at = DateTime::parse_from_rfc3339(envelope.timestamp.as_deref()?).ok()?;
    let input = usage.input_tokens.unwrap_or(0);
    let output = usage.output_tokens.unwrap_or(0);
    let cache_read = usage.cache_read_input_tokens.unwrap_or(0);
    let cache_write = usage.cache_creation_input_tokens.unwrap_or(0);
    Some(ClaudeEvent {
        message_id: message.id,
        at,
        model: message.model.unwrap_or_else(|| "unknown".to_owned()),
        tokens: TokenTotals {
            input,
            output,
            cache_read,
            cache_write,
            total: input + output + cache_read + cache_write,
        },
    })
}
