//! Sessions the attention monitor should check for the idle heuristic.

use std::{sync::Arc, time::Instant};

use super::SessionManager;
use crate::terminal::attention::SessionAttention;
use crate::terminal::reader::OutputGate;
use crate::terminal::resources::TerminalProcessRoot;

pub(in crate::terminal) struct IdleCandidate {
    pub(in crate::terminal) attention: Arc<SessionAttention>,
    pub(in crate::terminal) gate: Arc<OutputGate>,
    pub(in crate::terminal) root: TerminalProcessRoot,
}

impl SessionManager {
    /// Sessions whose busy stretch has been silent long enough. Cheap: no
    /// process-table work happens under the manager lock.
    pub(in crate::terminal) fn idle_candidates(&self, now: Instant) -> Vec<IdleCandidate> {
        self.sessions
            .iter()
            .filter(|(_, session)| session.attention.idle_due(now))
            .map(|(id, session)| IdleCandidate {
                attention: Arc::clone(&session.attention),
                gate: Arc::clone(&session.output_gate),
                root: self.process_root(id),
            })
            .collect()
    }
}
