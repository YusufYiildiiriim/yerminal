use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResourceUsage {
    pub session_id: String,
    pub available: bool,
    pub process_count: usize,
    pub memory_bytes: u64,
    pub cpu_percent: Option<f32>,
}

/// Combined usage of every running terminal session (shell process trees, each
/// process counted once even when trees overlap).
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResourceTotal {
    pub session_count: usize,
    pub process_count: usize,
    pub memory_bytes: u64,
    pub cpu_percent: Option<f32>,
}

/// One sample: the requested sessions plus the all-sessions total.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalResourceReport {
    pub sessions: Vec<TerminalResourceUsage>,
    pub total: TerminalResourceTotal,
}

#[derive(Debug)]
pub(crate) struct TerminalProcessRoot {
    pub(super) session_id: String,
    pub(super) process_id: Option<u32>,
    pub(super) process_start_time: Option<u64>,
    pub(super) running: bool,
}

pub struct TerminalResourceMonitor {
    metrics_system: Option<System>,
    previous_process_start_times: HashMap<Pid, u64>,
}

impl Default for TerminalResourceMonitor {
    fn default() -> Self {
        Self {
            metrics_system: System::new().ok(),
            previous_process_start_times: HashMap::new(),
        }
    }
}

/// Every process reachable from `root` through `children`, including `root`.
pub(super) fn process_tree<P: Clone + Eq + Hash>(
    root: P,
    children: &HashMap<P, Vec<P>>,
) -> HashSet<P> {
    let mut tree = HashSet::new();
    let mut pending = vec![root];
    while let Some(parent) = pending.pop() {
        if !tree.insert(parent.clone()) {
            continue;
        }
        if let Some(child_ids) = children.get(&parent) {
            pending.extend(child_ids.iter().cloned());
        }
    }
    tree
}

/// Turns the summed per-core CPU usage (sysinfo reports 100% per busy core) into
/// a share of the whole machine.
pub(super) fn machine_cpu_percent(per_core_percent_sum: f32, cpu_count: f32) -> f32 {
    if !per_core_percent_sum.is_finite() {
        return 0.0;
    }
    (per_core_percent_sum / cpu_count.max(1.0)).clamp(0.0, 100.0)
}

/// CPU usage is a delta between two refreshes, so it is only trusted when every
/// process was already present (same PID and start time) in the previous sample.
pub(super) fn cpu_sample_ready<P: Eq + Hash>(
    processes: &HashSet<P>,
    previous_start_times: &HashMap<P, u64>,
    current_start_times: &HashMap<P, u64>,
) -> bool {
    processes
        .iter()
        .all(|pid| previous_start_times.get(pid) == current_start_times.get(pid))
}

impl TerminalResourceMonitor {
    #[cfg(test)]
    pub(crate) fn collect(&mut self, roots: Vec<TerminalProcessRoot>) -> Vec<TerminalResourceUsage> {
        self.collect_report(roots, Vec::new()).sessions
    }

    /// Samples `requested` sessions one by one and `all_sessions` as one total,
    /// from a single process-table refresh. Nothing is refreshed when no root runs.
    pub(crate) fn collect_report(
        &mut self,
        requested: Vec<TerminalProcessRoot>,
        all_sessions: Vec<TerminalProcessRoot>,
    ) -> TerminalResourceReport {
        let has_running_root = requested.iter().chain(&all_sessions).any(|root| root.running);
        let metrics_system = match self.metrics_system.as_mut() {
            Some(system) if has_running_root => system,
            _ => {
                return TerminalResourceReport {
                    sessions: requested
                        .into_iter()
                        .map(|root| TerminalResourceUsage::unavailable(root.session_id))
                        .collect(),
                    total: TerminalResourceTotal::default(),
                };
            }
        };

        // Two passes: the process table alone (pid, parent, start time), then CPU and memory only
        // for the processes of the terminal trees. Asking every process on the machine for CPU and
        // memory opens each of them, every tick.
        metrics_system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());

        let process_start_times: HashMap<Pid, u64> = metrics_system
            .processes()
            .iter()
            .map(|(pid, process)| (pid.clone(), process.start_time()))
            .collect();
        let (requested_trees, session_trees) = {
            let system: &System = metrics_system;
            let children = child_map(system);
            let tree_of = |root: &TerminalProcessRoot| -> Option<HashSet<Pid>> {
                if !root.running {
                    return None;
                }
                let root_pid = Pid::from(root.process_id? as usize);
                let expected_start_time = root.process_start_time?;
                if system
                    .process(root_pid.clone())
                    .is_none_or(|process| process.start_time() != expected_start_time)
                {
                    return None;
                }
                Some(process_tree(root_pid, &children))
            };
            let requested_trees: Vec<(TerminalProcessRoot, Option<HashSet<Pid>>)> = requested
                .into_iter()
                .map(|root| {
                    let tree = tree_of(&root);
                    (root, tree)
                })
                .collect();
            let session_trees: Vec<HashSet<Pid>> = all_sessions.iter().filter_map(tree_of).collect();
            (requested_trees, session_trees)
        };

        let measured: HashSet<Pid> = requested_trees
            .iter()
            .filter_map(|(_, tree)| tree.as_ref())
            .chain(&session_trees)
            .flatten()
            .cloned()
            .collect();
        if !measured.is_empty() {
            let measured: Vec<Pid> = measured.into_iter().collect();
            metrics_system.refresh_processes_specifics(
                ProcessesToUpdate::Some(&measured),
                false,
                ProcessRefreshKind::nothing().with_cpu().with_memory(),
            );
        }

        let system: &System = metrics_system;
        let cpu_count = std::thread::available_parallelism()
            .map(|count| count.get() as f32)
            .unwrap_or(1.0);
        let sum = |process_ids: &HashSet<Pid>| {
            let mut memory_bytes = 0u64;
            let mut cpu_usage = 0.0f32;
            for pid in process_ids {
                if let Some(process) = system.process(pid.clone()) {
                    memory_bytes = memory_bytes.saturating_add(process.memory());
                    cpu_usage += process.cpu_usage();
                }
            }
            (memory_bytes, cpu_usage)
        };
        let previous = &self.previous_process_start_times;
        let cpu_of = |process_ids: &HashSet<Pid>, cpu_usage: f32| {
            cpu_sample_ready(process_ids, previous, &process_start_times)
                .then(|| machine_cpu_percent(cpu_usage, cpu_count))
        };

        let sessions = requested_trees
            .into_iter()
            .map(|(root, tree)| {
                let Some(process_ids) = tree else {
                    return TerminalResourceUsage::unavailable(root.session_id);
                };
                let (memory_bytes, cpu_usage) = sum(&process_ids);
                TerminalResourceUsage {
                    session_id: root.session_id,
                    available: true,
                    process_count: process_ids.len(),
                    memory_bytes,
                    cpu_percent: cpu_of(&process_ids, cpu_usage),
                }
            })
            .collect();

        let session_count = session_trees.len();
        let all_process_ids: HashSet<Pid> = session_trees.into_iter().flatten().collect();
        let (memory_bytes, cpu_usage) = sum(&all_process_ids);
        let total = TerminalResourceTotal {
            session_count,
            process_count: all_process_ids.len(),
            memory_bytes,
            cpu_percent: cpu_of(&all_process_ids, cpu_usage),
        };

        self.previous_process_start_times = process_start_times;
        TerminalResourceReport { sessions, total }
    }
}

/// Parent to children, skipping links to a reused parent pid (a child older than its "parent").
fn child_map(system: &System) -> HashMap<Pid, Vec<Pid>> {
    let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
    for (pid, process) in system.processes() {
        if let Some(parent_pid) = process.parent() {
            let parent_start_time = system
                .process(parent_pid.clone())
                .map(|parent| parent.start_time());
            if parent_start_time.is_some_and(|start_time| process.start_time() >= start_time) {
                children.entry(parent_pid).or_default().push(pid.clone());
            }
        }
    }
    children
}

/// Ids of the sessions whose root (same pid and start time) still runs and has
/// at least one descendant process. One process-table refresh, no CPU or memory.
pub(super) fn roots_with_descendants(
    system: &mut System,
    roots: &[TerminalProcessRoot],
) -> HashSet<String> {
    if !roots.iter().any(|root| root.running) {
        return HashSet::new();
    }
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let children = child_map(system);
    roots
        .iter()
        .filter(|root| root.running)
        .filter(|root| {
            let (Some(process_id), Some(start_time)) = (root.process_id, root.process_start_time) else {
                return false;
            };
            let pid = Pid::from(process_id as usize);
            system
                .process(pid.clone())
                .is_some_and(|process| process.start_time() == start_time)
                && process_tree(pid, &children).len() > 1
        })
        .map(|root| root.session_id.clone())
        .collect()
}

pub(super) fn read_process_start_time(process_id: u32) -> Option<u64> {
    let mut system = System::new().ok()?;
    let pid = Pid::from(process_id as usize);
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid.clone()]),
        true,
        ProcessRefreshKind::nothing(),
    );
    system.process(pid).map(|process| process.start_time())
}

impl TerminalResourceUsage {
    fn unavailable(session_id: String) -> Self {
        Self {
            session_id,
            available: false,
            process_count: 0,
            memory_bytes: 0,
            cpu_percent: None,
        }
    }
}

#[cfg(test)]
mod tests;
