//! Finding the terminal an agent runs in: the bridge knows the process id of the caller; the
//! terminal is the one whose shell is that process or one of its ancestors. Shared by design mode
//! and the sub-agent methods.

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

pub use super::agent_chain::AgentProcess;

/// Parent steps walked at most (the caller itself is step one).
pub const MAX_STEPS: usize = 16;

/// A terminal shell: its terminal id, process id and the start time that process had.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TerminalRoot {
    pub id: String,
    pub pid: u32,
    pub start_time: u64,
}

/// What the process table says about one process.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcInfo {
    pub parent: Option<u32>,
    pub start_time: u64,
}

/// Where a client runs: its terminal and the agent processes that started it, the one nearest to
/// the shell first. The client itself is left out (an agent restarts its MCP server while it runs)
/// unless the shell started it directly; the shell is never part of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Caller {
    pub terminal: String,
    pub agent: Vec<AgentProcess>,
}

/// Walks from `pid` up through its parents (at most [`MAX_STEPS`] processes) to the first terminal
/// whose shell has that pid AND that start time. A pid that was reused by another process has a
/// different start time and does not match.
pub fn find_caller(pid: u32, roots: &[TerminalRoot], lookup: impl Fn(u32) -> Option<ProcInfo>) -> Option<Caller> {
    let mut current = pid;
    let mut below: Vec<AgentProcess> = Vec::new();
    for _ in 0..MAX_STEPS {
        let info = lookup(current)?;
        if let Some(root) = roots.iter().find(|r| r.pid == current && r.start_time == info.start_time) {
            if below.len() > 1 {
                below.remove(0);
            }
            below.reverse();
            return Some(Caller { terminal: root.id.clone(), agent: below });
        }
        below.push(AgentProcess { pid: current, start_time: info.start_time });
        match info.parent {
            Some(parent) if parent != current && parent != 0 => current = parent,
            _ => return None,
        }
    }
    None
}

/// The terminal among `roots` that the process `pid` runs in, using the live process table.
pub fn caller_for_pid(roots: &[TerminalRoot], pid: u32) -> Option<Caller> {
    if roots.is_empty() {
        return None;
    }
    let mut system = System::new().ok()?;
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    find_caller(pid, roots, |p| {
        let process = system.process(Pid::from(p as usize))?;
        Some(ProcInfo { parent: process.parent().map(|pp| pp.as_u32()), start_time: process.start_time() })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn table(rows: &[(u32, Option<u32>, u64)]) -> impl Fn(u32) -> Option<ProcInfo> {
        let map: HashMap<u32, ProcInfo> =
            rows.iter().map(|&(p, parent, start_time)| (p, ProcInfo { parent, start_time })).collect();
        move |p| map.get(&p).copied()
    }

    fn root(id: &str, pid: u32, start_time: u64) -> TerminalRoot {
        TerminalRoot { id: id.into(), pid, start_time }
    }

    fn find_terminal(pid: u32, roots: &[TerminalRoot], lookup: impl Fn(u32) -> Option<ProcInfo>) -> Option<String> {
        find_caller(pid, roots, lookup).map(|caller| caller.terminal)
    }

    #[test]
    fn the_agent_is_what_runs_between_the_client_and_the_shell() {
        let rows = [(50, Some(40), 500), (40, Some(30), 400), (30, Some(20), 300), (20, Some(1), 200)];
        let agent = |pid| find_caller(pid, &[root("t1", 20, 200)], table(&rows)).unwrap().agent;
        let process = |pid, start_time| AgentProcess { pid, start_time };
        assert_eq!(agent(50), vec![process(30, 300), process(40, 400)], "nearest to the shell first");
        assert_eq!(agent(40), vec![process(30, 300)]);
        assert_eq!(agent(30), vec![process(30, 300)], "a client the shell started is the agent itself");
        assert_eq!(agent(20), vec![], "the shell is no agent");
    }

    #[test]
    fn walks_up_to_the_shell_of_a_terminal() {
        // mcp(40) -> agent(30) -> shell(20, terminal t1) -> app(1)
        let t = table(&[(40, Some(30), 400), (30, Some(20), 300), (20, Some(1), 200), (1, None, 1)]);
        assert_eq!(find_terminal(40, &[root("t0", 99, 1), root("t1", 20, 200)], t).as_deref(), Some("t1"));
    }

    #[test]
    fn the_caller_itself_may_be_the_shell() {
        let t = table(&[(20, Some(1), 200), (1, None, 1)]);
        assert_eq!(find_terminal(20, &[root("t1", 20, 200)], t).as_deref(), Some("t1"));
    }

    #[test]
    fn a_reused_pid_with_another_start_time_does_not_match() {
        let t = table(&[(40, Some(20), 400), (20, Some(1), 999), (1, None, 1)]);
        assert_eq!(find_terminal(40, &[root("t1", 20, 200)], t), None);
    }

    #[test]
    fn no_terminal_in_the_chain_is_none() {
        let t = table(&[(40, Some(30), 400), (30, None, 300)]);
        assert_eq!(find_terminal(40, &[root("t1", 20, 200)], t), None);
        assert_eq!(find_terminal(77, &[root("t1", 20, 200)], table(&[])), None);
    }

    #[test]
    fn the_walk_stops_after_sixteen_steps() {
        // Chain 100 -> 101 -> ... ; the shell is the Nth process of the chain.
        let rows: Vec<(u32, Option<u32>, u64)> = (0..30).map(|i| (100 + i, Some(101 + i), 5)).collect();
        let shell_at = |n: u32| vec![root("t", 100 + n - 1, 5)]; // the nth process (1-based)
        assert_eq!(find_terminal(100, &shell_at(16), table(&rows)).as_deref(), Some("t"));
        assert_eq!(find_terminal(100, &shell_at(17), table(&rows)), None);
    }

    #[test]
    fn a_parent_cycle_ends() {
        let t = table(&[(10, Some(11), 1), (11, Some(10), 1)]);
        assert_eq!(find_terminal(10, &[root("t", 99, 1)], t), None);
    }
}
