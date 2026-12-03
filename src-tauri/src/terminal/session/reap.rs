//! Kills and reaps session children outside the session manager lock.
//!
//! `wait` can block for as long as a process takes to die, so it must never run
//! while the global manager mutex is held: that would freeze every other terminal.

use std::{
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use super::{SessionManager, TerminalSession};

/// Closes `id` through the shared manager lock, reaping its child in the background.
/// RED stub: it reaps inline, so the caller waits for the child while the command runs.
pub fn close_session(manager: &Mutex<SessionManager>, id: &str) -> Result<(), String> {
    let pending = manager
        .lock()
        .map_err(|_| "Terminal manager is unavailable".to_owned())?
        .close(id)?;
    if let Some(pending) = pending {
        pending.reap_inline();
    }
    Ok(())
}

/// Time app exit may spend on children that refuse to die.
const EXIT_REAP_TIMEOUT: Duration = Duration::from_secs(2);
const EXIT_POLL_INTERVAL: Duration = Duration::from_millis(10);

/// A session already removed from the manager whose child still has to be
/// killed and reaped. Dispose of it only after the manager lock is released.
pub struct PendingKill(Arc<TerminalSession>);

impl PendingKill {
    pub(super) fn new(session: Arc<TerminalSession>) -> Self {
        Self(session)
    }

    /// Kills and reaps the child on a named background thread, so the caller
    /// returns at once. If no thread can be started the reap runs inline.
    pub fn reap_in_background(self, id: &str) {
        let session = Arc::clone(&self.0);
        let spawned = thread::Builder::new()
            .name(format!("pty-reap-{id}"))
            .spawn(move || kill_and_wait(&session));
        if spawned.is_err() {
            kill_and_wait(&self.0);
        }
    }
}

impl PendingKill {
    /// RED stub only: kills and waits in the calling thread.
    pub(super) fn reap_inline(self) {
        kill_and_wait(&self.0);
    }
}

fn kill_and_wait(session: &TerminalSession) {
    if let Ok(mut child) = session.child.lock() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Reaps the children at app exit. Every child is killed first so they die in
/// parallel, then each is polled until it exits or the shared `timeout` runs
/// out, so one stuck child cannot hang the exit.
pub(super) fn reap_all_bounded(pending: Vec<PendingKill>, timeout: Duration) {
    for pending in &pending {
        if let Ok(mut child) = pending.0.child.lock() {
            let _ = child.kill();
        }
    }
    let deadline = Instant::now() + timeout;
    for pending in &pending {
        if let Ok(mut child) = pending.0.child.lock() {
            while let Ok(None) = child.try_wait() {
                if Instant::now() >= deadline {
                    break;
                }
                thread::sleep(EXIT_POLL_INTERVAL);
            }
        }
    }
}

/// Reaps the children at app exit within `EXIT_REAP_TIMEOUT`.
pub fn reap_all_on_exit(pending: Vec<PendingKill>) {
    reap_all_bounded(pending, EXIT_REAP_TIMEOUT);
}
