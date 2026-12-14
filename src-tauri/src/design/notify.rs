//! Telling the agent's terminal that a round is ready. Not built yet: the body arrives with the
//! terminal side of design mode; callers already handle the outcome.

use serde::Serialize;

use super::host::DesignHost;
use super::session::Session;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotifyOutcome {
    pub notified: bool,
    pub reason: &'static str,
}

/// Tells the terminal of `session` that round `n` is ready.
pub fn notify_round<H: DesignHost>(_host: &H, _session: &Session, _n: u32) -> NotifyOutcome {
    NotifyOutcome { notified: false, reason: "not_implemented" }
}
