use std::collections::{HashMap, HashSet};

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

impl TerminalResourceMonitor {
    pub(crate) fn collect(
        &mut self,
        roots: Vec<TerminalProcessRoot>,
    ) -> Vec<TerminalResourceUsage> {
        let Some(metrics_system) = self.metrics_system.as_mut() else {
            return roots
                .into_iter()
                .map(|root| TerminalResourceUsage::unavailable(root.session_id))
                .collect();
        };

        metrics_system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().with_cpu().with_memory(),
        );

        let process_start_times: HashMap<Pid, u64> = metrics_system
            .processes()
            .iter()
            .map(|(pid, process)| (pid.clone(), process.start_time()))
            .collect();
        let mut children: HashMap<Pid, Vec<Pid>> = HashMap::new();
        for (pid, process) in metrics_system.processes() {
            if let Some(parent_pid) = process.parent() {
                let parent_start_time = metrics_system
                    .process(parent_pid.clone())
                    .map(|parent| parent.start_time());
                if parent_start_time.is_some_and(|start_time| process.start_time() >= start_time) {
                    children.entry(parent_pid).or_default().push(pid.clone());
                }
            }
        }

        let cpu_count = std::thread::available_parallelism()
            .map(|count| count.get() as f32)
            .unwrap_or(1.0);
        let metrics = roots
            .into_iter()
            .map(|root| {
                let Some(process_id) = root.process_id else {
                    return TerminalResourceUsage::unavailable(root.session_id);
                };
                let Some(expected_start_time) = root.process_start_time else {
                    return TerminalResourceUsage::unavailable(root.session_id);
                };
                if !root.running {
                    return TerminalResourceUsage::unavailable(root.session_id);
                }

                let root_pid = Pid::from(process_id as usize);
                if metrics_system
                    .process(root_pid.clone())
                    .is_none_or(|process| process.start_time() != expected_start_time)
                {
                    return TerminalResourceUsage::unavailable(root.session_id);
                }

                let mut process_ids = HashSet::new();
                let mut pending = vec![root_pid.clone()];
                while let Some(parent_pid) = pending.pop() {
                    if !process_ids.insert(parent_pid.clone()) {
                        continue;
                    }
                    if let Some(child_pids) = children.get(&parent_pid) {
                        pending.extend(child_pids.iter().cloned());
                    }
                }

                let cpu_ready = process_ids.iter().all(|pid| {
                    self.previous_process_start_times.get(pid) == process_start_times.get(pid)
                });
                let mut memory_bytes = 0u64;
                let mut cpu_usage = 0.0f32;
                for pid in &process_ids {
                    if let Some(process) = metrics_system.process(pid.clone()) {
                        memory_bytes = memory_bytes.saturating_add(process.memory());
                        cpu_usage += process.cpu_usage();
                    }
                }

                TerminalResourceUsage {
                    session_id: root.session_id,
                    available: true,
                    process_count: process_ids.len(),
                    memory_bytes,
                    cpu_percent: cpu_ready.then(|| (cpu_usage / cpu_count).clamp(0.0, 100.0)),
                }
            })
            .collect();

        self.previous_process_start_times = process_start_times;
        metrics
    }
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
