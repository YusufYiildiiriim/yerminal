//! Finding the terminal an agent runs in: the bridge knows the process id of the caller; the
//! terminal is the one whose shell is that process or one of its ancestors.

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

use super::host::DesignHost;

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

/// Walks from `pid` up through its parents (at most [`MAX_STEPS`] processes) and returns the id
/// of the first terminal whose shell has that pid AND that start time. A pid that was reused by
/// another process has a different start time and does not match.
pub fn find_terminal(pid: u32, roots: &[TerminalRoot], lookup: impl Fn(u32) -> Option<ProcInfo>) -> Option<String> {
    let mut current = pid;
    for _ in 0..MAX_STEPS {
        let info = lookup(current)?;
        if let Some(root) = roots.iter().find(|r| r.pid == current && r.start_time == info.start_time) {
            return Some(root.id.clone());
        }
        match info.parent {
            Some(parent) if parent != current && parent != 0 => current = parent,
            _ => return None,
        }
    }
    None
}

/// The terminal of the host that the process `pid` runs in, using the live process table.
pub fn terminal_of<H: DesignHost>(host: &H, pid: u32) -> Option<String> {
    let roots = host.terminal_roots();
    if roots.is_empty() {
        return None;
    }
    let mut system = System::new().ok()?;
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    find_terminal(pid, &roots, |p| {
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
