//! Which processes make up the agent program of a terminal, and whether they still run. The app
//! learns them when the agent calls one of its MCP tools: they are the processes between that
//! client and the terminal's shell. A child of the shell that never called (a build, a server left
//! in the background) is therefore never taken for an agent, and neither is the bare prompt.
//!
//! Limits: a suspended or backgrounded agent still counts as running, and an agent that was
//! started again in the same terminal is known from its first call on.

use std::sync::{Mutex, MutexGuard, PoisonError};

use sysinfo::{Pid, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System};

/// One process; the start time tells it from a later one with the same id.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AgentProcess {
    pub pid: u32,
    pub start_time: u64,
}

/// The agent processes of one session, the one nearest to the shell first; empty when none are
/// known (no call yet, or they ended).
#[derive(Debug, Default)]
pub(super) struct AgentProcesses {
    chain: Mutex<Vec<AgentProcess>>,
}

impl AgentProcesses {
    fn lock(&self) -> MutexGuard<'_, Vec<AgentProcess>> {
        self.chain.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Remembers the processes of the agent that just called. A call from something the known
    /// agent started (a nested agent) keeps the outer one. Returns whether the agent changed.
    pub(super) fn learn(&self, chain: &[AgentProcess]) -> bool {
        let mut known = self.lock();
        if chain.is_empty() || (!known.is_empty() && chain.starts_with(&known)) {
            return false;
        }
        *known = chain.to_vec();
        true
    }

    /// Whether every known agent process still runs. Asks the process table for just those; once
    /// one ended the agent is forgotten, so later calls cost nothing.
    pub(super) fn alive(&self) -> bool {
        let chain = self.lock().clone();
        if chain.is_empty() {
            return false;
        }
        if all_running(&chain) {
            return true;
        }
        let mut known = self.lock();
        if *known == chain {
            known.clear();
        }
        false
    }
}

fn all_running(chain: &[AgentProcess]) -> bool {
    let Ok(mut system) = System::new() else { return false };
    let pids: Vec<Pid> = chain.iter().map(|process| Pid::from(process.pid as usize)).collect();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), true, ProcessRefreshKind::nothing());
    chain.iter().zip(&pids).all(|(process, pid)| {
        system.process(*pid).is_some_and(|found| found.start_time() == process.start_time && !has_ended(found.status()))
    })
}

/// On Unix an ended process stays in the process table until its parent waits for it.
fn has_ended(status: ProcessStatus) -> bool {
    matches!(status, ProcessStatus::Zombie | ProcessStatus::Dead)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Child, Command, Stdio};

    fn sleeper() -> Child {
        #[cfg(windows)]
        let mut command = {
            let mut command = Command::new("ping");
            command.args(["-n", "30", "127.0.0.1"]);
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap()
    }

    fn process(pid: u32) -> AgentProcess {
        let mut system = System::new().unwrap();
        let id = Pid::from(pid as usize);
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[id]), true, ProcessRefreshKind::nothing());
        AgentProcess { pid, start_time: system.process(id).unwrap().start_time() }
    }

    fn fake(pid: u32) -> AgentProcess {
        AgentProcess { pid, start_time: 1 }
    }

    #[test]
    fn an_unknown_agent_is_not_running() {
        assert!(!AgentProcesses::default().alive());
    }

    #[test]
    fn a_killed_agent_is_not_running_even_before_it_is_reaped() {
        let mut child = sleeper();
        let agent = AgentProcesses::default();
        agent.learn(&[process(std::process::id()), process(child.id())]);
        assert!(agent.alive());
        child.kill().unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while agent.alive() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(!agent.alive());
        assert!(agent.lock().is_empty(), "an ended agent is forgotten");
        let _ = child.wait();
    }

    #[test]
    fn a_reused_process_id_is_not_the_agent() {
        let agent = AgentProcesses::default();
        agent.learn(&[fake(std::process::id())]);
        assert!(!agent.alive());
    }

    #[test]
    fn a_nested_caller_keeps_the_outer_agent_and_a_new_agent_replaces_it() {
        let agent = AgentProcesses::default();
        assert!(!agent.learn(&[]));
        assert!(agent.learn(&[fake(1)]));
        assert!(!agent.learn(&[fake(1), fake(2)]));
        assert_eq!(*agent.lock(), vec![fake(1)]);
        assert!(agent.learn(&[fake(3), fake(4)]));
        assert!(agent.learn(&[fake(3)]), "the outer agent itself called");
        assert_eq!(*agent.lock(), vec![fake(3)]);
    }
}
