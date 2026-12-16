use serde_json::json;

use super::fake::{comment_item, target, FakeHost};
use crate::design::commands::*;
use crate::design::index::ElementKey;
use crate::design::model::RoundStatus;
use crate::design::notify::notify_round;
use crate::design::project_key;
use crate::design::session::{self, Session};

fn project(host: &FakeHost, name: &str) -> String {
    host.project(name).to_string_lossy().into_owned()
}

#[test]
fn submit_saves_a_round_notifies_and_tells_the_page() {
    let host = FakeHost::new();
    let project = project(&host, "app");
    let out = submit_round_core(&host, &project, target(), vec![comment_item("a")], false, Some("QUJD".into())).unwrap();
    assert_eq!(out.round.n, 1);
    assert!(out.round.image_png_base64.is_none(), "no image unless asked for");
    assert_eq!(out.notify.reason, "no_session");
    assert!(!out.notify.notified);
    assert_eq!(rounds_core(&host, &project).unwrap().len(), 1);
    let events = host.events_named(ROUND_CHANGED_EVENT);
    assert_eq!(events.len(), 1);
    assert_eq!((events[0]["n"].clone(), events[0]["status"].clone()), (json!(1), json!("open")));

    let with_image = submit_round_core(&host, &project, target(), vec![comment_item("a")], true, Some("QUJD".into())).unwrap();
    assert_eq!(with_image.round.n, 2);
    assert_eq!(with_image.round.image_png_base64.as_deref(), Some("QUJD"));
}

#[test]
fn submit_with_a_session_reports_the_notify_draft() {
    let host = FakeHost::new();
    let project = project(&host, "with-session");
    session::set(Session {
        project_key: project_key(&project),
        root: project.clone(),
        client: "test".into(),
        caller_pid: None,
        terminal_id: None,
        target: None,
    });
    let out = submit_round_core(&host, &project, target(), vec![comment_item("a")], false, None).unwrap();
    assert_eq!((out.notify.notified, out.notify.reason), (false, "no_session"));
    let current = session::current_for(&project_key(&project)).unwrap();
    assert_eq!(notify_round(&host, &current, 1).reason, "no_session");
}

#[test]
fn a_bad_submission_is_an_error_string() {
    let host = FakeHost::new();
    let project = project(&host, "bad");
    assert!(submit_round_core(&host, &project, target(), vec![], false, None).is_err());
    assert!(submit_round_core(&host, "relative/path", target(), vec![comment_item("a")], false, None).is_err());
    assert!(rounds_core(&host, &project).unwrap().is_empty());
}

#[test]
fn approving_changes_the_status_and_tells_the_page() {
    let host = FakeHost::new();
    let project = project(&host, "approve");
    submit_round_core(&host, &project, target(), vec![comment_item("a")], false, None).unwrap();
    assert_eq!(approve_core(&host, &project, 1).unwrap().status, RoundStatus::Approved);
    assert!(approve_core(&host, &project, 9).is_err());
    assert_eq!(host.events_named(ROUND_CHANGED_EVENT).last().unwrap()["status"], "approved");
}

#[test]
fn upsert_returns_stable_ids() {
    let host = FakeHost::new();
    let project = project(&host, "upsert");
    let key = |name: &str| ElementKey {
        app: "notepad".into(),
        screen: "main".into(),
        role: "button".into(),
        name: name.into(),
        path: name.into(),
    };
    assert_eq!(upsert_core(&host, &project, &[key("a"), key("b")]).unwrap(), ["E1", "E2"]);
    assert_eq!(upsert_core(&host, &project, &[key("b")]).unwrap(), ["E2"]);
}
