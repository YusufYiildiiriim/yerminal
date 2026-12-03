//! Per-terminal-session Windows Job Object: every process started from a
//! terminal (the shell and everything it launches) dies with the session.

use std::io;

/// Owns one kill-on-close job object. Stub: the real implementation follows.
pub(super) struct ProcessJob {
    _private: (),
}

impl ProcessJob {
    /// Stub: always returns a job without any kill semantics.
    #[cfg(windows)]
    pub(super) fn kill_on_close() -> io::Result<Self> {
        Ok(Self { _private: () })
    }

    /// Stub: assigns nothing.
    #[cfg(windows)]
    pub(super) fn assign(&self, _process_id: u32) -> io::Result<()> {
        Ok(())
    }

    /// Stub: never creates a job.
    pub(super) fn for_session(_process_id: Option<u32>) -> Option<Self> {
        None
    }

    /// Stub: terminates nothing.
    pub(super) fn terminate(&self) {}
}

#[cfg(test)]
mod tests;
