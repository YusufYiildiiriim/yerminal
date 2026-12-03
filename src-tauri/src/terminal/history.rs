use std::collections::VecDeque;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutput {
    pub session_id: String,
    pub sequence: u64,
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOutputSnapshot {
    pub through_sequence: u64,
    pub events: Vec<TerminalOutput>,
    /// The reader has reached end of output (the session process ended).
    pub exited: bool,
}

#[derive(Default)]
pub(super) struct TerminalOutputHistory {
    next_sequence: u64,
    retained_bytes: usize,
    events: VecDeque<TerminalOutput>,
}

impl TerminalOutputHistory {
    pub(super) fn append(&mut self, session_id: String, data: String) -> TerminalOutput {
        self.next_sequence = self.next_sequence.saturating_add(1);
        let event = TerminalOutput {
            session_id,
            sequence: self.next_sequence,
            data,
        };
        self.retained_bytes = self.retained_bytes.saturating_add(event.data.len());
        self.events.push_back(event.clone());
        while self.retained_bytes > 2 * 1024 * 1024 && self.events.len() > 1 {
            if let Some(removed) = self.events.pop_front() {
                self.retained_bytes = self.retained_bytes.saturating_sub(removed.data.len());
            }
        }
        event
    }

    pub(super) fn snapshot(&self) -> TerminalOutputSnapshot {
        TerminalOutputSnapshot {
            through_sequence: self.next_sequence,
            events: self.events.iter().cloned().collect(),
            exited: false,
        }
    }
}

#[cfg(test)]
mod tests;
