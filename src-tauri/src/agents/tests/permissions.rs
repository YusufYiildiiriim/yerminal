//! Permission levels: flags, ceiling, isolated folders.

use super::{host, with_level, PARENT};
use crate::agents::host::{AgentHost, ResolvedProfile};
use crate::agents::permission::{Level, NotAllowed, PermissionArgs, DEFAULT_MAX};
use crate::agents::service;
use crate::agents::spawn::REPORT_NOTE;
use crate::agents::AgentError;

#[test]
fn a_sub_agent_cannot_give_a_child_a_higher_level_than_its_own() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    for own in [Level::Ask, Level::Edits, Level::Full] {
        let parent = service::spawn(&host, PARENT, with_level(own, "claude", "/work/.temp/a")).unwrap();
        assert_eq!(parent.permission, own);
        host.place(900, &parent.id, "/work/.temp/a");
        for wanted in [Level::Ask, Level::Edits, Level::Full] {
            let before = host.state().starts.len();
            let reply = service::spawn(&host, &parent.id, with_level(wanted, "claude", "/work/.temp/b"));
            if wanted <= own {
                assert_eq!(reply.unwrap().permission, wanted);
            } else {
                assert!(
                    matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::AboveParent, _))),
                    "{own:?} -> {wanted:?}: {reply:?}"
                );
                assert_eq!(host.state().starts.len(), before);
            }
        }
    }
}

#[test]
fn a_full_child_of_a_full_parent_still_needs_an_isolated_folder() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    let full = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/.temp/a")).unwrap().id;
    host.place(900, &full, "/work/.temp/a");
    let outside = service::spawn(&host, &full, with_level(Level::Full, "claude", "/work/repo"));
    assert!(matches!(outside, Err(AgentError::PermissionNotAllowed(NotAllowed::NotIsolated, _))), "{outside:?}");
}

#[test]
fn ask_adds_no_permission_flags() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    service::spawn(&host, PARENT, with_level(Level::Ask, "claude", "/work/repo")).unwrap();
    assert_eq!(host.state().starts[0].args, vec!["--flag".to_owned(), format!("t {REPORT_NOTE}")]);
}

#[test]
fn permission_flags_go_before_the_prompt_flag_and_the_task() {
    let host = host();
    host.state().profiles.push(ResolvedProfile {
        id: "flagged".into(),
        args: vec!["--own".into()],
        prompt_flag: Some("--prompt".into()),
        permission_args: PermissionArgs { edits: Some(vec!["--mode".into(), "accept".into()]), full: None },
        max_permission: DEFAULT_MAX,
        model_flag: None,
        approve_args: Vec::new(),
        model_args: Vec::new(),
        permission_env: Default::default(),
        executable: "flagged.exe".into(),
    });
    service::spawn(&host, PARENT, with_level(Level::Edits, "flagged", "/work/repo")).unwrap();
    assert_eq!(
        host.state().starts[0].args,
        vec!["--own".to_owned(), "--mode".to_owned(), "accept".to_owned(), "--prompt".to_owned(), format!("t {REPORT_NOTE}")]
    );
}

#[test]
fn an_unsupported_level_is_refused_and_starts_nothing() {
    let host = host();
    host.set_permissions("claude", &[], &["--full"], Level::Full);
    let reply = service::spawn(&host, PARENT, with_level(Level::Edits, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionUnsupported(_))), "{reply:?}");
    assert!(host.state().starts.is_empty());
    assert!(host.registry().children(PARENT).is_empty());
}

#[test]
fn a_level_above_a_written_ceiling_is_refused_and_the_default_ceiling_is_full() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Edits);
    assert_eq!(DEFAULT_MAX, Level::Full);
    let reply = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/.temp/wt"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::Ceiling, _))), "{reply:?}");
    service::spawn(&host, PARENT, with_level(Level::Edits, "claude", "/work/repo")).unwrap();
    assert_eq!(host.state().starts[0].args[1], "--edits");
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Ask);
    let reply = service::spawn(&host, PARENT, with_level(Level::Edits, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::Ceiling, _))), "{reply:?}");
    assert_eq!(host.state().starts.len(), 1);
}

#[test]
fn full_needs_an_isolated_folder() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    let reply = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::NotIsolated, _))), "{reply:?}");
    assert!(host.state().starts.is_empty());
    // A folder under `.temp` passes.
    service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/repo/.temp/task")).unwrap();
    // A folder the host reports as a linked worktree passes.
    host.state().isolated.insert("/work/linked".into());
    service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/linked")).unwrap();
    let starts = host.state().starts.clone();
    assert_eq!(starts.len(), 2);
    assert!(starts.iter().all(|start| start.args[1] == "--full"));
}

#[test]
fn permission_flags_count_toward_the_command_line_length() {
    let host = host();
    let long = "x".repeat(7_990);
    host.set_permissions("cmdtool", &[long.as_str()], &[], Level::Edits);
    assert!(service::spawn(&host, PARENT, with_level(Level::Ask, "cmdtool", "/work/repo")).is_ok());
    let reply = service::spawn(&host, PARENT, with_level(Level::Edits, "cmdtool", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::TaskTooLong(_))), "{reply:?}");
}
