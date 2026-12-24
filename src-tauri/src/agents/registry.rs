//! The sub-agents of this run, in memory: who started each one, what it runs, its state and its
//! report. Waiters (`agent_wait`) sleep on one [`Notify`] that every report and exit wakes.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Notify;

use super::notices::Notices;
use super::permission::Level;

/// Limits of the agent tree, read from the `[limits]` table of `agents.toml`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// Deepest agent a tree may hold (a sub-agent of a terminal has depth 1).
    pub max_depth: usize,
    /// Most live (not exited) direct sub-agents of one parent.
    pub max_live_per_parent: usize,
    /// Most live sub-agents in the whole run.
    pub max_live_total: usize,
    /// Exited sub-agents kept per parent, so they can still be listed and read; older ones are dropped.
    pub max_ended_per_parent: usize,
    /// Closing an agent closes its whole subtree; when false its children move to its parent.
    pub close_cascade: bool,
}

impl Default for Limits {
    fn default() -> Self {
        Self { max_depth: 4, max_live_per_parent: 16, max_live_total: 64, max_ended_per_parent: 32, close_cascade: true }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentStatus {
    Running,
    Waiting,
    Reported,
    Exited,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReportStatus {
    Done,
    Blocked,
    Failed,
}

impl ReportStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Done => "done",
            Self::Blocked => "blocked",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Report {
    pub status: ReportStatus,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentRecord {
    pub id: String,
    /// Terminal that started it.
    pub parent: String,
    pub name: String,
    /// Agent profile id (`claude`, `codex`, ...).
    pub tool: String,
    pub cwd: String,
    /// What it may do without asking; the most it can give its own sub-agents.
    pub permission: Level,
    /// Unix time in milliseconds.
    pub started_at: u64,
    pub status: AgentStatus,
    pub report: Option<Report>,
    /// What the terminal showed when it exited, for `agent_read` after the session is gone.
    pub final_text: Option<String>,
}

impl AgentRecord {
    /// Reported or exited: what `agent_wait` waits for.
    pub fn finished(&self) -> bool {
        self.report.is_some() || self.status == AgentStatus::Exited
    }

    /// The bridge view: `{id, name, tool, status, started_at, report?}`.
    pub fn view(&self) -> Value {
        let mut value = json!({
            "id": self.id,
            "name": self.name,
            "tool": self.tool,
            "status": self.status,
            "started_at": self.started_at,
        });
        if let Some(report) = &self.report {
            value["report"] = json!(report);
        }
        value
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RegistryError {
    /// The new agent would be deeper than `max_depth`.
    Depth { max: usize },
    /// A live-agent limit is reached.
    Limit(String),
    /// No such sub-agent, or it belongs to another terminal.
    NotFound,
    /// The terminal is not a sub-agent.
    NotASubAgent,
}

#[derive(Default)]
pub struct AgentRegistry {
    agents: Mutex<Vec<AgentRecord>>,
    changed: Notify,
    pub(super) notices: Notices,
}

impl AgentRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Vec<AgentRecord>> {
        self.agents.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The sub-agent `id`, whoever started it.
    pub fn find(&self, id: &str) -> Option<AgentRecord> {
        self.lock().iter().find(|a| a.id == id).cloned()
    }

    /// Whether the terminal `id` is a sub-agent.
    pub fn is_sub_agent(&self, id: &str) -> bool {
        self.lock().iter().any(|a| a.id == id)
    }

    /// Depth of the terminal `id`: 0 for a terminal that is not a sub-agent, 1 for a sub-agent
    /// started by one, and so on.
    pub fn depth_of(&self, id: &str) -> usize {
        depth_in(&self.lock(), id)
    }

    /// Whether `anc` is a strict ancestor of the sub-agent `id`.
    pub fn is_ancestor(&self, anc: &str, id: &str) -> bool {
        ancestor_in(&self.lock(), anc, id)
    }

    /// Every sub-agent below `root` (children, their children, ...), parents before children.
    pub fn descendants(&self, root: &str) -> Vec<AgentRecord> {
        descendants_in(&self.lock(), root)
    }

    /// Checks depth and limits and adds `record`, atomically.
    pub fn add(&self, record: AgentRecord, limits: &Limits) -> Result<(), RegistryError> {
        let mut agents = self.lock();
        if depth_in(&agents, &record.parent) + 1 > limits.max_depth {
            return Err(RegistryError::Depth { max: limits.max_depth });
        }
        let live = agents.iter().filter(|a| a.parent == record.parent && a.status != AgentStatus::Exited).count();
        if live >= limits.max_live_per_parent {
            return Err(RegistryError::Limit(format!(
                "This agent already runs {} sub-agents, the most it may; wait for one to finish",
                limits.max_live_per_parent
            )));
        }
        let total = agents.iter().filter(|a| a.status != AgentStatus::Exited).count();
        if total >= limits.max_live_total {
            return Err(RegistryError::Limit(format!(
                "{} sub-agents already run, the most that may run at once; wait for one to finish",
                limits.max_live_total
            )));
        }
        // Drop the oldest exited sub-agent of this parent that has no children of its own.
        let ended: Vec<usize> = (0..agents.len())
            .filter(|&i| agents[i].parent == record.parent && agents[i].status == AgentStatus::Exited)
            .filter(|&i| !agents.iter().any(|a| a.parent == agents[i].id))
            .collect();
        if ended.len() >= limits.max_ended_per_parent {
            agents.remove(ended[0]);
        }
        agents.push(record);
        Ok(())
    }

    /// Forgets `id` (its start failed).
    pub fn remove(&self, id: &str) {
        self.lock().retain(|a| a.id != id);
    }

    /// Takes the sub-agent `id` (a descendant of `caller`) out while its terminal closes. With
    /// `cascade` its whole subtree goes too, children first; without, its children move to its
    /// parent. Returns the places for [`Self::restore`]. Waiters are not woken: call
    /// [`Self::wake`] once the close succeeded.
    pub fn take(&self, caller: &str, id: &str, cascade: bool) -> Result<Taken, RegistryError> {
        let mut agents = self.lock();
        if !owned_in(&agents, caller, id) {
            return Err(RegistryError::NotFound);
        }
        let mut order: Vec<String> = Vec::new();
        let mut reparented = Vec::new();
        if cascade {
            order.extend(descendants_in(&agents, id).into_iter().rev().map(|a| a.id));
        } else {
            let new_parent = agents.iter().find(|a| a.id == id).map(|a| a.parent.clone()).unwrap_or_default();
            for child in agents.iter_mut().filter(|a| a.parent == id) {
                child.parent = new_parent.clone();
                reparented.push(child.id.clone());
            }
        }
        order.push(id.to_owned());
        let mut entries = Vec::new();
        for taken in order {
            if let Some(at) = agents.iter().position(|a| a.id == taken) {
                entries.push((at, agents.remove(at)));
            }
        }
        Ok(Taken { entries, reparented })
    }

    /// Puts back records [`Self::take`] took (their terminals did not close), at their old places.
    /// `entries` are the taken ones not yet closed, in taking order; `reparented` goes back under
    /// the last of them (the agent whose close was asked).
    pub fn restore(&self, entries: Vec<(usize, AgentRecord)>, reparented: &[String]) {
        let mut agents = self.lock();
        let owner = entries.last().map(|(_, a)| a.id.clone());
        for (at, record) in entries.into_iter().rev() {
            let at = at.min(agents.len());
            agents.insert(at, record);
        }
        if let Some(owner) = owner {
            for agent in agents.iter_mut().filter(|a| reparented.contains(&a.id)) {
                agent.parent = owner.clone();
            }
        }
    }

    /// Wakes the waiters: a taken sub-agent's terminal closed, or there is news for them.
    pub fn wake(&self) {
        self.changed.notify_waiters();
    }

    /// The sub-agents of `parent`, oldest first.
    pub fn children(&self, parent: &str) -> Vec<AgentRecord> {
        self.lock().iter().filter(|a| a.parent == parent).cloned().collect()
    }

    /// The sub-agent `id` when `caller` started it or is one of its ancestors.
    pub fn owned(&self, caller: &str, id: &str) -> Result<AgentRecord, RegistryError> {
        let agents = self.lock();
        if !owned_in(&agents, caller, id) {
            return Err(RegistryError::NotFound);
        }
        agents.iter().find(|a| a.id == id).cloned().ok_or(RegistryError::NotFound)
    }

    /// Stores the report of the sub-agent `child` and wakes the waiters. A newer report replaces an
    /// older one.
    pub fn report(&self, child: &str, report: Report) -> Result<AgentRecord, RegistryError> {
        let record = {
            let mut agents = self.lock();
            let agent = agents.iter_mut().find(|a| a.id == child).ok_or(RegistryError::NotASubAgent)?;
            agent.report = Some(report);
            if agent.status != AgentStatus::Exited {
                agent.status = AgentStatus::Reported;
            }
            agent.clone()
        };
        self.changed.notify_waiters();
        Ok(record)
    }

    /// Ids of the sub-agents that have not exited, for the watcher.
    pub fn live_ids(&self) -> Vec<String> {
        self.lock().iter().filter(|a| a.status != AgentStatus::Exited).map(|a| a.id.clone()).collect()
    }

    /// Updates the state the watcher saw: `running` false means the process ended (then
    /// `final_text` is kept). Returns the record when its status changed.
    pub fn observe(&self, id: &str, running: bool, waiting: bool, final_text: Option<String>) -> Option<AgentRecord> {
        let changed = {
            let mut agents = self.lock();
            let agent = agents.iter_mut().find(|a| a.id == id)?;
            let status = match (running, agent.report.is_some()) {
                (false, _) => AgentStatus::Exited,
                (true, true) => AgentStatus::Reported,
                (true, false) if waiting => AgentStatus::Waiting,
                (true, false) => AgentStatus::Running,
            };
            if status == agent.status {
                return None;
            }
            agent.status = status;
            if status == AgentStatus::Exited {
                agent.final_text = final_text;
            }
            agent.clone()
        };
        if changed.status == AgentStatus::Exited {
            self.changed.notify_waiters();
        }
        Some(changed)
    }

    /// Waits until one of the watched sub-agents of `parent` that was not finished at the start
    /// finishes or is closed, `interrupted` holds (checked at every [`Self::wake`]), or `timeout`
    /// passes; returns at once when none was unfinished. `ids` `None` watches all of them.
    /// Result: `(finished, unfinished)`.
    pub async fn wait(
        &self,
        parent: &str,
        ids: Option<&[String]>,
        timeout: Duration,
        interrupted: impl Fn() -> bool,
    ) -> Result<(Vec<AgentRecord>, Vec<AgentRecord>), RegistryError> {
        let watched: Vec<String> = match ids {
            Some(ids) => {
                for id in ids {
                    self.owned(parent, id)?;
                }
                ids.to_vec()
            }
            None => self.children(parent).into_iter().map(|a| a.id).collect(),
        };
        let pending: Vec<String> = self.split(parent, &watched).1.into_iter().map(|a| a.id).collect();
        let deadline = tokio::time::Instant::now() + timeout;
        while !pending.is_empty() {
            // Registered before the check, so a change between the check and the await still wakes.
            let mut notified = std::pin::pin!(self.changed.notified());
            notified.as_mut().enable();
            // A pending agent that is no longer unfinished either finished or was closed.
            let (_, unfinished) = self.split(parent, &watched);
            if interrupted() || pending.iter().any(|id| !unfinished.iter().any(|a| &a.id == id)) {
                break;
            }
            if tokio::time::timeout_at(deadline, notified).await.is_err() {
                break;
            }
        }
        Ok(self.split(parent, &watched))
    }

    fn split(&self, parent: &str, ids: &[String]) -> (Vec<AgentRecord>, Vec<AgentRecord>) {
        let agents = self.lock();
        let records = ids
            .iter()
            .filter(|id| owned_in(&agents, parent, id))
            .filter_map(|id| agents.iter().find(|a| &a.id == id).cloned());
        records.partition(AgentRecord::finished)
    }
}

/// Records [`AgentRegistry::take`] removed, with their old places.
#[derive(Debug)]
pub struct Taken {
    /// `(place, record)` in taking order: children before parents, the closed agent last.
    pub entries: Vec<(usize, AgentRecord)>,
    /// Children that moved to the closed agent's parent.
    pub reparented: Vec<String>,
}

fn depth_in(agents: &[AgentRecord], id: &str) -> usize {
    let mut depth = 0;
    let mut current = id;
    while let Some(agent) = agents.iter().find(|a| a.id == current) {
        depth += 1;
        current = &agent.parent;
        if depth > agents.len() {
            break;
        }
    }
    depth
}

fn ancestor_in(agents: &[AgentRecord], anc: &str, id: &str) -> bool {
    let mut current = id;
    for _ in 0..=agents.len() {
        let Some(agent) = agents.iter().find(|a| a.id == current) else { return false };
        if agent.parent == anc {
            return true;
        }
        current = &agent.parent;
    }
    false
}

fn owned_in(agents: &[AgentRecord], caller: &str, id: &str) -> bool {
    ancestor_in(agents, caller, id)
}

/// Breadth-first, so every record comes after its parent.
fn descendants_in(agents: &[AgentRecord], root: &str) -> Vec<AgentRecord> {
    let mut found: Vec<AgentRecord> = Vec::new();
    let mut next = 0;
    let mut parents: Vec<String> = vec![root.to_owned()];
    while next < parents.len() {
        let parent = parents[next].clone();
        next += 1;
        for child in agents.iter().filter(|a| a.parent == parent) {
            if child.id != root && !found.iter().any(|f| f.id == child.id) {
                found.push(child.clone());
                parents.push(child.id.clone());
            }
        }
    }
    found
}
