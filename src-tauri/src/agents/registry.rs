//! The sub-agents of this run, in memory: who started each one, what it runs, its state and its
//! report. Waiters (`agent_wait`) sleep on one [`Notify`] that every report and exit wakes.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Notify;

/// Most sub-agents one terminal may run at once (exited ones do not count).
pub const MAX_PER_PARENT: usize = 8;
/// Exited sub-agents kept per parent, so they can still be listed and read; older ones are dropped.
const MAX_ENDED_PER_PARENT: usize = 32;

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegistryError {
    /// The parent is itself a sub-agent.
    Nested,
    /// The parent already runs [`MAX_PER_PARENT`] sub-agents.
    Limit,
    /// No such sub-agent, or it belongs to another terminal.
    NotFound,
    /// The terminal is not a sub-agent.
    NotASubAgent,
}

#[derive(Default)]
pub struct AgentRegistry {
    agents: Mutex<Vec<AgentRecord>>,
    changed: Notify,
}

impl AgentRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Vec<AgentRecord>> {
        self.agents.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether the terminal `id` is a sub-agent.
    pub fn is_sub_agent(&self, id: &str) -> bool {
        self.lock().iter().any(|a| a.id == id)
    }

    /// Checks depth and limit and adds `record`, atomically.
    pub fn add(&self, record: AgentRecord) -> Result<(), RegistryError> {
        let mut agents = self.lock();
        if agents.iter().any(|a| a.id == record.parent) {
            return Err(RegistryError::Nested);
        }
        let live = agents.iter().filter(|a| a.parent == record.parent && a.status != AgentStatus::Exited).count();
        if live >= MAX_PER_PARENT {
            return Err(RegistryError::Limit);
        }
        let ended: Vec<usize> = (0..agents.len())
            .filter(|&i| agents[i].parent == record.parent && agents[i].status == AgentStatus::Exited)
            .collect();
        if ended.len() >= MAX_ENDED_PER_PARENT {
            agents.remove(ended[0]);
        }
        agents.push(record);
        Ok(())
    }

    /// Forgets `id` (its start failed).
    pub fn remove(&self, id: &str) {
        self.lock().retain(|a| a.id != id);
    }

    /// Takes the sub-agent `id` of `parent` out while its terminal closes; returns its place for
    /// [`Self::restore`]. Waiters are not woken: call [`Self::closed`] once the close succeeded.
    pub fn take(&self, parent: &str, id: &str) -> Result<(usize, AgentRecord), RegistryError> {
        let mut agents = self.lock();
        let at = agents.iter().position(|a| a.id == id && a.parent == parent).ok_or(RegistryError::NotFound)?;
        Ok((at, agents.remove(at)))
    }

    /// Puts back a record [`Self::take`] took (its terminal did not close), at its old place.
    pub fn restore(&self, at: usize, record: AgentRecord) {
        let mut agents = self.lock();
        let at = at.min(agents.len());
        agents.insert(at, record);
    }

    /// Wakes the waiters after a taken sub-agent's terminal closed.
    pub fn closed(&self) {
        self.changed.notify_waiters();
    }

    /// The sub-agents of `parent`, oldest first.
    pub fn children(&self, parent: &str) -> Vec<AgentRecord> {
        self.lock().iter().filter(|a| a.parent == parent).cloned().collect()
    }

    /// The sub-agent `id` when it belongs to `parent`.
    pub fn owned(&self, parent: &str, id: &str) -> Result<AgentRecord, RegistryError> {
        self.lock().iter().find(|a| a.id == id && a.parent == parent).cloned().ok_or(RegistryError::NotFound)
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
    /// finishes or is closed, or `timeout` passes; returns at once when none was unfinished. `ids` `None`
    /// watches all of them. Result: `(finished, unfinished)`.
    pub async fn wait(
        &self,
        parent: &str,
        ids: Option<&[String]>,
        timeout: Duration,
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
            if pending.iter().any(|id| !unfinished.iter().any(|a| &a.id == id)) {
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
        let records = ids.iter().filter_map(|id| agents.iter().find(|a| &a.id == id && a.parent == parent).cloned());
        records.partition(AgentRecord::finished)
    }
}
