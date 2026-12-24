//! Depth of the agent tree and the live sub-agent limits.

use super::{chain, host, spawn, spawn_under, task, PARENT};
use crate::agents::host::AgentHost;
use crate::agents::registry::Limits;
use crate::agents::service;
use crate::agents::AgentError;

#[test]
fn a_sub_agent_can_spawn_down_to_the_default_depth() {
    let host = host();
    let ids = chain(&host, 4);
    let registry = host.registry();
    assert_eq!(ids.iter().map(|id| registry.depth_of(id)).collect::<Vec<_>>(), vec![1, 2, 3, 4]);
    assert_eq!(registry.depth_of(PARENT), 0);
    let too_deep = service::spawn(&host, &ids[3], task("t"));
    match too_deep {
        Err(AgentError::DepthLimit(message)) => assert!(message.contains("4 levels"), "{message}"),
        other => panic!("{other:?}"),
    }
    assert_eq!(host.registry().descendants(PARENT).len(), 4);
}

#[test]
fn depth_three_works_and_depth_five_is_refused() {
    let host = host();
    let ids = chain(&host, 3);
    assert_eq!(host.registry().depth_of(&ids[2]), 3);
    let fourth = spawn_under(&host, &ids[2], "fourth");
    assert!(matches!(service::spawn(&host, &fourth, task("fifth")), Err(AgentError::DepthLimit(_))));
}

#[test]
fn limits_apply_per_parent_and_in_total() {
    let host = host();
    host.state().limits = Limits { max_live_per_parent: 2, max_live_total: 3, ..Limits::default() };
    let first = spawn_under(&host, PARENT, "a");
    spawn_under(&host, PARENT, "b");
    assert!(matches!(service::spawn(&host, PARENT, task("c")), Err(AgentError::LimitReached(_))));
    spawn_under(&host, &first, "d");
    let total = service::spawn(&host, &first, task("e"));
    assert!(matches!(total, Err(AgentError::LimitReached(ref m)) if m.contains('3')), "{total:?}");
    host.state().limits = Limits { max_depth: 1, ..Limits::default() };
    assert!(matches!(service::spawn(&host, &first, task("e")), Err(AgentError::DepthLimit(_))));
}

#[test]
fn a_parent_runs_at_most_sixteen_sub_agents() {
    let host = host();
    let ids: Vec<String> = (0..Limits::default().max_live_per_parent).map(|i| spawn(&host, &format!("task {i}"))).collect();
    assert!(matches!(service::spawn(&host, PARENT, task("one more")), Err(AgentError::LimitReached(_))));
    host.place(200, "term-other", "/other");
    assert!(service::spawn(&host, "term-other", task("t")).is_ok());
    host.registry().observe(&ids[0], false, false, None);
    assert!(service::spawn(&host, PARENT, task("one more")).is_ok());
}
