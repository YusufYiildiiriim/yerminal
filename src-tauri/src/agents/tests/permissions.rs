//! Permission levels: flags, ceiling, folder.

use super::{host, with_level, PARENT};
use crate::agents::host::{AgentHost, ResolvedProfile};
use crate::agents::permission::{Level, NotAllowed, PermissionArgs, DEFAULT_MAX};
use crate::agents::service::{self, SpawnRequest};
use crate::agents::spawn::REPORT_NOTE;
use crate::agents::AgentError;

#[test]
fn a_sub_agent_cannot_give_a_child_a_higher_level_than_its_own() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    host.set_auto("claude", "--auto");
    for own in [Level::Ask, Level::Edits, Level::Auto, Level::Full] {
        let parent = service::spawn(&host, PARENT, with_level(own, "claude", "/work/repo")).unwrap();
        assert_eq!(parent.permission, own);
        host.place(900, &parent.id, "/work/repo");
        for wanted in [Level::Ask, Level::Edits, Level::Auto, Level::Full] {
            let before = host.state().starts.len();
            let reply = service::spawn(&host, &parent.id, with_level(wanted, "claude", "/work/repo"));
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
        permission_args: PermissionArgs { edits: Some(vec!["--mode".into(), "accept".into()]), auto: None, full: None },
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
    let reply = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::Ceiling, _))), "{reply:?}");
    service::spawn(&host, PARENT, with_level(Level::Edits, "claude", "/work/repo")).unwrap();
    assert_eq!(host.state().starts[0].args[1], "--edits");
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Ask);
    let reply = service::spawn(&host, PARENT, with_level(Level::Edits, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::Ceiling, _))), "{reply:?}");
    assert_eq!(host.state().starts.len(), 1);
}

#[test]
fn full_starts_in_the_plain_working_folder() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    let parent = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/repo")).unwrap();
    // Also below a `full` sub-agent.
    let child = service::spawn(&host, &parent.id, with_level(Level::Full, "claude", "/work/repo")).unwrap();
    for (start, record) in host.state().starts.iter().zip([&parent, &child]) {
        assert_eq!(record.permission, Level::Full);
        assert_eq!((start.cwd.as_str(), start.args[1].as_str()), ("/work/repo", "--full"));
    }
}

#[test]
fn without_a_folder_every_level_opens_in_the_folder_of_the_parent() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    let parent = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/other")).unwrap().id;
    for level in [Level::Ask, Level::Edits, Level::Auto, Level::Full] {
        for (caller, folder) in [(PARENT, "/work/repo"), (parent.as_str(), "/work/other")] {
            let request = SpawnRequest { cwd: None, ..with_level(level, "claude", "") };
            assert_eq!(service::spawn(&host, caller, request).unwrap().cwd, folder, "{level:?}");
            assert_eq!(host.state().starts.last().unwrap().cwd, folder, "{level:?}");
        }
    }
}

#[test]
fn auto_uses_its_own_flags_and_stays_below_full() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Auto);
    host.set_auto("claude", "--auto");
    let record = service::spawn(&host, PARENT, with_level(Level::Auto, "claude", "/work/repo")).unwrap();
    assert_eq!(record.permission, Level::Auto);
    assert_eq!(host.state().starts[0].args[1], "--auto");
    let reply = service::spawn(&host, PARENT, with_level(Level::Full, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::Ceiling, _))), "{reply:?}");
}

#[test]
fn auto_without_flags_starts_as_edits_and_passes_on_no_more_than_edits() {
    let host = host();
    host.set_permissions("claude", &["--edits"], &["--full"], Level::Full);
    let record = service::spawn(&host, PARENT, with_level(Level::Auto, "claude", "/work/repo")).unwrap();
    assert_eq!(record.permission, Level::Edits);
    assert_eq!(host.state().starts[0].args[1], "--edits");
    let reply = service::spawn(&host, &record.id, with_level(Level::Auto, "claude", "/work/repo"));
    assert!(matches!(reply, Err(AgentError::PermissionNotAllowed(NotAllowed::AboveParent, _))), "{reply:?}");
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
