//! Registry, service and watcher behavior over the fake host. Shared helpers live here.

mod access;
mod closing;
mod commands;
mod limits;
mod notices;
mod permissions;
mod reports;
mod spawning;

use super::fake::FakeHost;
use super::host::AgentHost;
use super::permission::Level;
use super::registry::{Report, ReportStatus};
use super::service::{self, SpawnRequest};

const PARENT: &str = "term-parent";

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().expect("test runtime").block_on(future)
}

fn host() -> FakeHost {
    let host = FakeHost::new();
    host.place(100, PARENT, "/work/repo");
    host
}

fn task(text: &str) -> SpawnRequest {
    SpawnRequest { task: text.into(), ..SpawnRequest::default() }
}

fn spawn(host: &FakeHost, text: &str) -> String {
    service::spawn(host, PARENT, task(text)).expect("spawn").id
}

fn done(summary: &str) -> Report {
    Report { status: ReportStatus::Done, summary: summary.into() }
}

/// Spawns a sub-agent of `parent`; the new agent's terminal is placed so it can spawn too.
fn spawn_under(host: &FakeHost, parent: &str, text: &str) -> String {
    let id = service::spawn(host, parent, task(text)).expect("spawn").id;
    host.place(1000 + host.registry().descendants(PARENT).len() as u32, &id, "/work/repo");
    id
}

fn chain(host: &FakeHost, length: usize) -> Vec<String> {
    let mut ids = vec![];
    let mut parent = PARENT.to_owned();
    for i in 0..length {
        parent = spawn_under(host, &parent, &format!("level {i}"));
        ids.push(parent.clone());
    }
    ids
}

fn with_level(level: Level, tool: &str, cwd: &str) -> SpawnRequest {
    SpawnRequest { tool: Some(tool.into()), cwd: Some(cwd.into()), permission: level, ..task("t") }
}
