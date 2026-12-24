//! Starting a sub-agent: arguments, folder, events and refused requests.

use serde_json::json;

use super::{host, task, PARENT};
use crate::agents::host::{AgentHost, ResolvedProfile};
use crate::agents::permission::{PermissionArgs, DEFAULT_MAX};
use crate::agents::registry::AgentStatus;
use crate::agents::service::{self, SpawnRequest, PARENT_ENV, SPAWNED_EVENT};
use crate::agents::spawn::REPORT_NOTE;
use crate::agents::AgentError;

#[test]
fn spawn_starts_the_profile_with_the_task_and_emits_the_event() {
    let host = host();
    let record = service::spawn(&host, PARENT, task("Fix the\nlogin \"bug\"")).unwrap();
    assert_eq!(record.parent, PARENT);
    assert_eq!(record.tool, "claude");
    assert_eq!(record.cwd, "/work/repo");
    assert_eq!(record.status, AgentStatus::Running);
    assert!(record.id.starts_with("agent-") && record.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    let start = host.state().starts[0].clone();
    assert_eq!(start.id, record.id);
    assert_eq!(start.profile_id, "claude");
    assert_eq!(start.args, vec!["--flag".to_owned(), format!("Fix the login 'bug' {REPORT_NOTE}")]);
    assert_eq!(start.env, vec![(PARENT_ENV.to_owned(), PARENT.to_owned())]);
    let events = host.events_named(SPAWNED_EVENT);
    assert_eq!(
        events,
        vec![json!({
            "id": record.id,
            "parentId": PARENT,
            "name": record.name,
            "profileId": "claude",
            "workingDirectory": "/work/repo",
        })]
    );
}

#[test]
fn spawn_resolves_the_folder_against_the_parent_folder() {
    let host = host();
    let relative = SpawnRequest { cwd: Some("sub".into()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, relative).unwrap().cwd, "/work/repo/sub");
    let absolute = std::env::temp_dir().to_string_lossy().into_owned();
    let request = SpawnRequest { cwd: Some(absolute.clone()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, request).unwrap().cwd, absolute.replace('\\', "/"));
    let missing = SpawnRequest { cwd: Some("missing".into()), ..task("t") };
    assert!(matches!(service::spawn(&host, PARENT, missing), Err(AgentError::BadRequest(_))));
}

#[test]
fn a_prompt_flag_passes_the_task_as_its_value_after_the_profile_arguments() {
    let host = host();
    host.state().profiles.push(ResolvedProfile {
        id: "flagged".into(),
        args: vec!["--model".into(), "x".into()],
        prompt_flag: Some("--prompt".into()),
        permission_args: PermissionArgs::default(),
        max_permission: DEFAULT_MAX,
        model_flag: None,
        approve_args: Vec::new(),
        model_args: Vec::new(),
        permission_env: Default::default(),
        executable: "flagged.cmd".into(),
    });
    let request = SpawnRequest { tool: Some("flagged".into()), ..task("Fix \"it\" 100%") };
    service::spawn(&host, PARENT, request).expect("spawn");
    let start = host.state().starts[0].clone();
    assert_eq!(start.profile_id, "flagged");
    let task = format!("Fix 'it' 100 percent {REPORT_NOTE}");
    assert_eq!(start.args, vec!["--model".to_owned(), "x".to_owned(), "--prompt".to_owned(), task]);
}

#[test]
fn spawn_rejects_unknown_profiles_empty_and_too_long_tasks() {
    let host = host();
    let unknown = SpawnRequest { tool: Some("nope".into()), ..task("t") };
    assert_eq!(service::spawn(&host, PARENT, unknown), Err(AgentError::UnknownProfile("nope".into())));
    assert!(matches!(service::spawn(&host, PARENT, task(" \n ")), Err(AgentError::BadRequest(_))));
    let long = SpawnRequest { tool: Some("cmdtool".into()), ..task(&"word ".repeat(2_000)) };
    assert!(matches!(service::spawn(&host, PARENT, long), Err(AgentError::TaskTooLong(_))));
    let fits = SpawnRequest { tool: Some("claude".into()), ..task(&"word ".repeat(2_000)) };
    assert!(service::spawn(&host, PARENT, fits).is_ok());
    assert_eq!(host.registry().children(PARENT).len(), 1);
}

#[test]
fn a_failed_start_leaves_no_record() {
    let host = host();
    host.state().start_error = Some("no pty".into());
    assert!(matches!(service::spawn(&host, PARENT, task("t")), Err(AgentError::Internal(_))));
    assert!(host.registry().children(PARENT).is_empty());
    assert!(host.events_named(SPAWNED_EVENT).is_empty());
}
