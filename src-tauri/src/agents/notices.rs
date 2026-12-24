//! News of sub-agents opened further down the tree. The terminal at the top hears of each one it
//! did not open itself once: in its next `agent_*` reply (`new_descendants`), or as a line typed
//! into it while it waits for input, whichever comes first.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::{json, Value};

use super::host::AgentHost;
use super::registry::{AgentRecord, AgentRegistry};
use super::typed::typed_name;

/// Opened sub-agents their top terminal was not told of yet: terminal -> ids, oldest first.
#[derive(Default)]
pub struct Notices {
    opened: Mutex<HashMap<String, Vec<String>>>,
}

impl Notices {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Vec<String>>> {
        self.opened.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn of(&self, terminal: &str) -> Vec<String> {
        self.lock().get(terminal).cloned().unwrap_or_default()
    }
}

/// Key of the queued line about `id`; the plain id is the key of its report line.
fn line_key(id: &str) -> String {
    format!("{}{id}", crate::terminal::NEWS_KEY)
}

/// The terminal at the top of the tree `id` belongs to (`id` itself when it is no sub-agent).
fn top_of(registry: &AgentRegistry, id: &str) -> String {
    let mut top = id.to_owned();
    while let Some(agent) = registry.find(&top) {
        top = agent.parent;
    }
    top
}

/// Tells the top terminal that `record` was started, unless it started it itself, and wakes its
/// `agent_wait`.
pub fn announce<H: AgentHost>(host: &H, record: &AgentRecord) {
    let registry = host.registry();
    let top = top_of(&registry, &record.parent);
    if top == record.parent || host.is_running(&top).is_none() {
        return;
    }
    let opener = registry.find(&record.parent).map(|agent| typed_name(&agent.name)).unwrap_or_default();
    let line = format!("\"{opener}\" opened sub-agent \"{}\" ({}).", typed_name(&record.name), record.id);
    host.queue_line(&top, &line_key(&record.id), &line);
    registry.notices.lock().entry(top).or_default().push(record.id.clone());
    registry.wake();
}

/// Drops the news of `id`, which was closed below `caller`.
pub fn forget<H: AgentHost>(host: &H, caller: &str, id: &str) {
    let registry = host.registry();
    let top = top_of(&registry, caller);
    host.withdraw_line(&top, &line_key(id));
    let mut news = registry.notices.lock();
    if let Some(opened) = news.get_mut(&top) {
        opened.retain(|other| other != id);
    }
}

/// Whether `terminal` has news it was not told of.
pub fn pending<H: AgentHost>(host: &H, terminal: &str) -> bool {
    let registry = host.registry();
    let opened = registry.notices.of(terminal);
    opened.iter().any(|id| !host.line_typed(terminal, &line_key(id)) && registry.find(id).is_some())
}

/// `reply` to `terminal` with its news as `new_descendants` (no field without news). The news then
/// counts as told: the queued lines are withdrawn.
pub fn attach<H: AgentHost>(host: &H, terminal: &str, mut reply: Value) -> Value {
    let registry = host.registry();
    let opened = registry.notices.lock().remove(terminal).unwrap_or_default();
    let mut news = Vec::new();
    for id in opened {
        // Withdrawn first, so the line cannot be typed after the check.
        host.withdraw_line(terminal, &line_key(&id));
        if host.line_typed(terminal, &line_key(&id)) {
            continue;
        }
        if let Some(agent) = registry.find(&id) {
            news.push(json!({
                "id": agent.id,
                "name": agent.name,
                "tool": agent.tool,
                "parent": agent.parent,
                "depth": registry.depth_of(&id),
            }));
        }
    }
    if !news.is_empty() {
        reply["new_descendants"] = json!(news);
    }
    reply
}
