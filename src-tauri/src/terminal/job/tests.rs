use std::time::Duration;

use super::ProcessJob;
#[cfg(windows)]
use crate::terminal::test_support::ProcessTree;

#[cfg(windows)]
const WAIT: Duration = Duration::from_secs(5);

#[test]
fn for_session_without_a_shell_pid_gives_no_job() {
    assert!(ProcessJob::for_session(None).is_none());
}

#[cfg(windows)]
#[test]
fn a_failed_assignment_gives_no_job_and_no_error_to_the_session() {
    assert!(ProcessJob::for_session(Some(u32::MAX)).is_none());
    let job = ProcessJob::kill_on_close().expect("create job object");
    assert!(job.assign(u32::MAX).is_err(), "assigning a missing pid must fail");
}

#[cfg(windows)]
#[test]
fn dropping_the_job_kills_the_shell_and_its_grandchild() {
    let mut tree = ProcessTree::start();
    let job = ProcessJob::kill_on_close().expect("create job object");
    job.assign(tree.shell_pid()).expect("assign shell to job");
    assert!(tree.grandchild_started(WAIT), "grandchild ping never started");
    drop(job);
    assert!(tree.all_gone(WAIT), "shell or grandchild survived closing the job");
}

#[cfg(windows)]
#[test]
fn terminate_kills_the_shell_and_its_grandchild_while_the_job_is_still_open() {
    let mut tree = ProcessTree::start();
    let job = ProcessJob::kill_on_close().expect("create job object");
    job.assign(tree.shell_pid()).expect("assign shell to job");
    assert!(tree.grandchild_started(WAIT), "grandchild ping never started");
    job.terminate();
    assert!(tree.all_gone(WAIT), "shell or grandchild survived terminate");
    drop(job);
}
