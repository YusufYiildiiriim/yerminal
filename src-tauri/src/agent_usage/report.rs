//! Serialized usage report types and the helpers that fill them.

use super::types::{CodexRateWindow, TokenTotals};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LimitWindow {
    /// `None` once the window has ended: the last reading no longer describes it.
    pub remaining_percent: Option<f64>,
    pub window_minutes: u64,
    pub resets_at_ms: i64,
    pub ended: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LimitSnapshot {
    pub primary: Option<LimitWindow>,
    pub secondary: Option<LimitWindow>,
    pub observed_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub model: String,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsage {
    pub id: String,
    pub name: String,
    pub supported: bool,
    pub available: bool,
    pub limits_supported: bool,
    pub limits: Option<LimitSnapshot>,
    pub plan_type: Option<String>,
    pub today: TokenTotals,
    pub week: TokenTotals,
    pub models: Vec<ModelUsage>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentUsageSnapshot {
    pub status: String,
    pub generated_at_ms: i64,
    pub agents: Vec<AgentUsage>,
}

/// Once `resets_at` has passed the stored reading describes a finished window, so
/// no percentage is reported for it.
pub(super) fn remaining_window(window: CodexRateWindow, now_ms: i64) -> LimitWindow {
    let resets_at_ms = window.resets_at.saturating_mul(1000);
    let ended = resets_at_ms <= now_ms;
    LimitWindow {
        remaining_percent: (!ended).then(|| (100.0 - window.used_percent).clamp(0.0, 100.0)),
        window_minutes: window.window_minutes,
        resets_at_ms,
        ended,
    }
}

pub(super) fn empty_agent(id: &str, name: &str, supported: bool) -> AgentUsage {
    AgentUsage {
        id: id.to_owned(),
        name: name.to_owned(),
        supported,
        available: false,
        limits_supported: false,
        limits: None,
        plan_type: None,
        today: TokenTotals::default(),
        week: TokenTotals::default(),
        models: Vec::new(),
        error: None,
    }
}
