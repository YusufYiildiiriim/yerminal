use std::collections::{HashMap, HashSet};

use super::*;

fn root(
    session_id: &str,
    process_id: Option<u32>,
    process_start_time: Option<u64>,
    running: bool,
) -> TerminalProcessRoot {
    TerminalProcessRoot {
        session_id: session_id.to_owned(),
        process_id,
        process_start_time,
        running,
    }
}

#[test]
fn resource_monitor_reports_unavailable_roots() {
    let mut monitor = TerminalResourceMonitor::default();
    let pid = std::process::id();
    let start = read_process_start_time(pid);
    let usage = monitor.collect(vec![
        root("no-pid", None, Some(1), true),
        root("no-start", Some(pid), None, true),
        root("exited", Some(pid), start, false),
        root("reused-pid", Some(pid), start.map(|time| time + 1), true),
    ]);

    let ids: Vec<&str> = usage.iter().map(|item| item.session_id.as_str()).collect();
    assert_eq!(ids, vec!["no-pid", "no-start", "exited", "reused-pid"]);
    for item in &usage {
        assert!(!item.available, "{} should be unavailable", item.session_id);
        assert_eq!(item.process_count, 0);
        assert_eq!(item.memory_bytes, 0);
        assert_eq!(item.cpu_percent, None);
    }
}

#[test]
fn resource_monitor_measures_the_current_process() {
    let mut monitor = TerminalResourceMonitor::default();
    if monitor.metrics_system.is_none() {
        eprintln!("skipping: process metrics are unavailable on this platform");
        return;
    }
    let pid = std::process::id();
    let start = read_process_start_time(pid).expect("current process start time");

    let first = monitor.collect(vec![root("self", Some(pid), Some(start), true)]);
    assert_eq!(first.len(), 1);
    assert!(first[0].available);
    assert!(first[0].process_count >= 1);
    assert!(first[0].memory_bytes > 0);
    // CPU needs two samples of the same process set.
    assert_eq!(first[0].cpu_percent, None);

    // Other tests may briefly spawn child processes (which resets CPU
    // readiness), so allow a few samples for a stable process set.
    let cpu = (0..60)
        .find_map(|_| {
            std::thread::sleep(std::time::Duration::from_millis(25));
            let sample = monitor.collect(vec![root("self", Some(pid), Some(start), true)]);
            assert!(sample[0].available);
            sample[0].cpu_percent
        })
        .expect("cpu after repeated samples");
    assert!((0.0..=100.0).contains(&cpu), "{cpu}");
}


#[test]
fn process_tree_collects_descendants_once() {
    let children: HashMap<u32, Vec<u32>> = HashMap::from([
        (1, vec![2, 3]),
        (2, vec![4]),
        (4, vec![2]), // a cycle from a reused PID must not loop
        (9, vec![10]),
    ]);
    assert_eq!(process_tree(1, &children), HashSet::from([1, 2, 3, 4]));
    assert_eq!(process_tree(9, &children), HashSet::from([9, 10]));
    assert_eq!(process_tree(7, &children), HashSet::from([7]));

    // The all-sessions total is the union of the trees, so a shared process counts once.
    let mut union = process_tree(1, &children);
    union.extend(process_tree(2, &children));
    union.extend(process_tree(9, &children));
    assert_eq!(union.len(), 6);
}

#[test]
fn machine_cpu_percent_normalizes_per_core_usage() {
    assert_eq!(machine_cpu_percent(0.0, 8.0), 0.0);
    // One fully busy core on an 8-core machine is 12.5% of the machine.
    assert_eq!(machine_cpu_percent(100.0, 8.0), 12.5);
    assert_eq!(machine_cpu_percent(400.0, 4.0), 100.0);
    assert_eq!(machine_cpu_percent(900.0, 4.0), 100.0);
    assert_eq!(machine_cpu_percent(50.0, 0.0), 50.0);
    assert_eq!(machine_cpu_percent(-1.0, 4.0), 0.0);
    assert_eq!(machine_cpu_percent(f32::NAN, 4.0), 0.0);
}

#[test]
fn cpu_sample_needs_the_same_processes_in_both_samples() {
    let tree = HashSet::from([1u32, 2]);
    let current = HashMap::from([(1u32, 100u64), (2, 200)]);
    assert!(cpu_sample_ready(&tree, &current.clone(), &current));
    // A process that is new since the previous sample has no CPU delta yet.
    assert!(!cpu_sample_ready(&tree, &HashMap::from([(1u32, 100u64)]), &current));
    // A reused PID (different start time) is a different process.
    assert!(!cpu_sample_ready(&tree, &HashMap::from([(1u32, 100u64), (2, 150)]), &current));
}

#[test]
fn resource_report_totals_running_sessions_without_double_counting() {
    let mut monitor = TerminalResourceMonitor::default();
    if monitor.metrics_system.is_none() {
        eprintln!("skipping: process metrics are unavailable on this platform");
        return;
    }
    let pid = std::process::id();
    let start = read_process_start_time(pid).expect("current process start time");

    let report = monitor.collect_report(
        vec![root("self", Some(pid), Some(start), true)],
        vec![
            root("a", Some(pid), Some(start), true),
            root("b", Some(pid), Some(start), true),
            root("exited", Some(pid), Some(start), false),
            root("gone", None, None, false),
        ],
    );
    assert_eq!(report.sessions.len(), 1);
    assert!(report.sessions[0].available);
    assert_eq!(report.total.session_count, 2);
    // Both sessions point at the same tree, so the total equals one tree.
    assert_eq!(report.total.process_count, report.sessions[0].process_count);
    assert_eq!(report.total.memory_bytes, report.sessions[0].memory_bytes);
    assert_eq!(report.total.cpu_percent, None);
}

#[test]
fn resource_report_is_empty_without_running_sessions() {
    let mut monitor = TerminalResourceMonitor::default();
    let report = monitor.collect_report(
        vec![root("exited", Some(1), Some(1), false)],
        vec![root("exited", Some(1), Some(1), false)],
    );
    assert!(!report.sessions[0].available);
    assert_eq!(report.total, TerminalResourceTotal::default());
}
