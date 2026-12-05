//! Limits how many Git read commands run at the same time.
//!
//! A workspace can hold many repositories, and every card asks for its status, remote state and
//! outgoing commits as soon as it appears. Running all of those at once saturates the disk and CPU
//! and makes the window stutter, so reads pass through a small first-in, first-out gate.

use std::collections::{BTreeMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// How many Git reads may run at once in one repository.
pub const GIT_REPO_READ_LIMIT: usize = 2;

/// How many Git reads may run at once across all repositories.
pub const GIT_READ_LIMIT: usize = 4;

/// Error when a read could not get a slot before its wait limit.
pub const BUSY: &str = "Git is busy, try again";

struct State {
    active: usize,
    next_ticket: u64,
    queue: VecDeque<u64>,
}

/// A fair (first-in, first-out) counting gate. Waiting readers block their own worker thread only.
pub struct ReadGate {
    limit: usize,
    state: Mutex<State>,
    released: Condvar,
}

impl ReadGate {
    pub const fn new(limit: usize) -> Self {
        Self {
            limit,
            state: Mutex::new(State { active: 0, next_ticket: 0, queue: VecDeque::new() }),
            released: Condvar::new(),
        }
    }

    /// Runs `work` once a slot is free. The slot is returned even when `work` panics.
    pub fn run<T>(&self, work: impl FnOnce() -> T) -> T {
        let _slot = self
            .acquire(None)
            .expect("no deadline, so a slot is always granted");
        work()
    }

    /// Number of readers waiting for a slot (not counting the ones running).
    pub fn waiting(&self) -> usize {
        self.lock().queue.len()
    }

    /// Waits for a slot until `deadline` (no limit when `None`). Gives up with `None` and leaves the queue.
    fn acquire(&self, deadline: Option<Instant>) -> Option<Slot<'_>> {
        let mut state = self.lock();
        let ticket = state.next_ticket;
        state.next_ticket += 1;
        state.queue.push_back(ticket);
        while !(state.active < self.limit && state.queue.front() == Some(&ticket)) {
            match deadline {
                None => {
                    state = self
                        .released
                        .wait(state)
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                }
                Some(deadline) => {
                    let now = Instant::now();
                    if now >= deadline {
                        state.queue.retain(|queued| *queued != ticket);
                        drop(state);
                        self.released.notify_all();
                        return None;
                    }
                    let (next, _) = match self.released.wait_timeout(state, deadline - now) {
                        Ok(pair) => pair,
                        Err(poisoned) => poisoned.into_inner(),
                    };
                    state = next;
                }
            }
        }
        state.queue.pop_front();
        state.active += 1;
        drop(state);
        // The next reader in line may now have a free slot as well.
        self.released.notify_all();
        Some(Slot { gate: self })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

struct Slot<'a> {
    gate: &'a ReadGate,
}

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        self.gate.lock().active -= 1;
        self.gate.released.notify_all();
    }
}

/// Read gates per repository, plus one cap across all of them.
///
/// A read takes its repository's slot first and the global slot second, so a read waiting on a busy
/// repository never holds a global slot. Only running work holds global slots, and it always finishes.
pub struct RepoReadGates {
    per_repo: usize,
    global: ReadGate,
    repos: Mutex<BTreeMap<String, Arc<ReadGate>>>,
}

impl RepoReadGates {
    pub const fn new(per_repo: usize, global: usize) -> Self {
        Self {
            per_repo,
            global: ReadGate::new(global),
            repos: Mutex::new(BTreeMap::new()),
        }
    }

    /// Runs `work` for the repository `key` once both slots are free. Gives up with `BUSY` when a slot
    /// is not free within `wait`. A running `work` is never interrupted; its slots return even on panic.
    pub fn run<T>(
        &self,
        key: &str,
        wait: Duration,
        work: impl FnOnce() -> T,
    ) -> Result<T, &'static str> {
        let deadline = Instant::now() + wait;
        let repo = self.gate_for(key);
        let _repo_slot = repo.acquire(Some(deadline)).ok_or(BUSY)?;
        let _global_slot = self.global.acquire(Some(deadline)).ok_or(BUSY)?;
        Ok(work())
    }

    /// Number of reads of `key` waiting for a slot.
    pub fn waiting(&self, key: &str) -> usize {
        self.gate_for(key).waiting()
    }

    fn gate_for(&self, key: &str) -> Arc<ReadGate> {
        let mut repos = self
            .repos
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        repos
            .entry(key.to_owned())
            .or_insert_with(|| Arc::new(ReadGate::new(self.per_repo)))
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::panic::AssertUnwindSafe;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc, Mutex};
    use std::thread;
    use std::time::{Duration, Instant};

    fn wait_until(mut condition: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !condition() {
            assert!(Instant::now() < deadline, "condition not reached in time");
            thread::sleep(Duration::from_millis(1));
        }
    }

    #[test]
    fn never_runs_more_than_the_limit_at_once() {
        let gate = Arc::new(ReadGate::new(2));
        let in_flight = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        let finished = Arc::new(AtomicUsize::new(0));
        let handles: Vec<_> = (0..6)
            .map(|_| {
                let (gate, in_flight, peak, finished) =
                    (gate.clone(), in_flight.clone(), peak.clone(), finished.clone());
                thread::spawn(move || {
                    gate.run(|| {
                        let now = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                        peak.fetch_max(now, Ordering::SeqCst);
                        thread::sleep(Duration::from_millis(30));
                        in_flight.fetch_sub(1, Ordering::SeqCst);
                    });
                    finished.fetch_add(1, Ordering::SeqCst);
                })
            })
            .collect();
        for handle in handles {
            handle.join().expect("reader thread");
        }
        assert_eq!(finished.load(Ordering::SeqCst), 6, "every read finishes");
        assert!(peak.load(Ordering::SeqCst) <= 2, "peak {} exceeds limit 2", peak.load(Ordering::SeqCst));
    }

    #[test]
    fn queued_reads_start_in_arrival_order() {
        let gate = Arc::new(ReadGate::new(1));
        let order = Arc::new(Mutex::new(Vec::new()));
        let (held_tx, held_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let holder = {
            let gate = gate.clone();
            thread::spawn(move || {
                gate.run(|| {
                    held_tx.send(()).expect("signal held");
                    release_rx.recv().expect("release signal");
                })
            })
        };
        held_rx.recv().expect("slot is held");

        let mut readers = Vec::new();
        for id in 0..4 {
            let (reader_gate, order) = (gate.clone(), order.clone());
            readers.push(thread::spawn(move || reader_gate.run(|| order.lock().expect("order").push(id))));
            wait_until(|| gate.waiting() == id + 1);
        }

        release_tx.send(()).expect("release holder");
        holder.join().expect("holder thread");
        for reader in readers {
            reader.join().expect("reader thread");
        }
        assert_eq!(*order.lock().expect("order"), vec![0, 1, 2, 3]);
    }

    #[test]
    fn a_panicking_read_gives_its_slot_back() {
        let gate = ReadGate::new(1);
        let _ = std::panic::catch_unwind(AssertUnwindSafe(|| gate.run(|| panic!("read failed"))));
        assert_eq!(gate.run(|| 7), 7);
        assert_eq!(gate.waiting(), 0);
    }

    #[test]
    fn a_blocked_repository_does_not_block_another() {
        let gates = Arc::new(RepoReadGates::new(1, 4));
        let (held_tx, held_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let holder = {
            let gates = gates.clone();
            thread::spawn(move || {
                gates.run("repo-a", Duration::from_secs(5), || {
                    held_tx.send(()).expect("signal held");
                    release_rx.recv().expect("release signal");
                })
            })
        };
        held_rx.recv().expect("repo a slot is held");

        let other = gates.run("repo-b", Duration::from_secs(5), || 42);
        assert_eq!(other, Ok(42), "repo b waited behind repo a");

        release_tx.send(()).expect("release holder");
        holder
            .join()
            .expect("holder thread")
            .expect("holder finishes");
    }

    #[test]
    fn queued_reads_of_one_repository_start_in_arrival_order() {
        let gates = Arc::new(RepoReadGates::new(1, 4));
        let order = Arc::new(Mutex::new(Vec::new()));
        let (held_tx, held_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let holder = {
            let gates = gates.clone();
            thread::spawn(move || {
                gates.run("repo-a", Duration::from_secs(5), || {
                    held_tx.send(()).expect("signal held");
                    release_rx.recv().expect("release signal");
                })
            })
        };
        held_rx.recv().expect("slot is held");

        let mut readers = Vec::new();
        for id in 0..4 {
            let (reader_gates, order) = (gates.clone(), order.clone());
            readers.push(thread::spawn(move || {
                reader_gates.run("repo-a", Duration::from_secs(5), || {
                    order.lock().expect("order").push(id)
                })
            }));
            wait_until(|| gates.waiting("repo-a") == id + 1);
        }

        release_tx.send(()).expect("release holder");
        holder
            .join()
            .expect("holder thread")
            .expect("holder finishes");
        for reader in readers {
            reader
                .join()
                .expect("reader thread")
                .expect("reader finishes");
        }
        assert_eq!(*order.lock().expect("order"), vec![0, 1, 2, 3]);
    }

    #[test]
    fn a_read_that_waits_too_long_for_its_repository_gives_up_as_busy() {
        let gates = Arc::new(RepoReadGates::new(1, 4));
        let (held_tx, held_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let holder = {
            let gates = gates.clone();
            thread::spawn(move || {
                gates.run("repo-a", Duration::from_secs(5), || {
                    held_tx.send(()).expect("signal held");
                    release_rx.recv().expect("release signal");
                })
            })
        };
        held_rx.recv().expect("slot is held");

        let started = Instant::now();
        let busy = gates.run("repo-a", Duration::from_millis(50), || 1);
        assert_eq!(busy, Err(BUSY), "a read past its wait limit must report busy");
        assert!(started.elapsed() < Duration::from_secs(4), "the wait did not end at the timeout");
        assert_eq!(gates.waiting("repo-a"), 0, "the timed-out read left the queue");

        release_tx.send(()).expect("release holder");
        holder.join().expect("holder thread").expect("holder finishes");
        assert_eq!(gates.run("repo-a", Duration::from_secs(5), || 2), Ok(2));
    }

    #[test]
    fn a_panicking_repository_read_gives_its_slot_back() {
        let gates = RepoReadGates::new(1, 4);
        let _ = std::panic::catch_unwind(AssertUnwindSafe(|| {
            gates.run("repo-a", Duration::from_secs(5), || panic!("read failed"))
        }));
        assert_eq!(gates.run("repo-a", Duration::from_secs(5), || 7), Ok(7));
        assert_eq!(gates.waiting("repo-a"), 0);
    }
}
