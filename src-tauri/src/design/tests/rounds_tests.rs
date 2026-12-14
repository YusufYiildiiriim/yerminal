use super::fake::{comment_item, target, FakeHost};
use crate::design::model::{ItemStatus, RoundStatus, MAX_ROUNDS};
use crate::design::rounds::*;
use crate::design::{read_json, rounds_file, DesignError};

const KEY: &str = "0123456789abcdef";

fn submit(host: &FakeHost) -> u32 {
    submit_round(&host.data(), KEY, target(), vec![comment_item("a"), comment_item("b")], None).unwrap().n
}

#[test]
fn numbers_count_up_from_one() {
    let host = FakeHost::new();
    assert_eq!((submit(&host), submit(&host), submit(&host)), (1, 2, 3));
    let rounds = list_rounds(&host.data(), KEY).unwrap();
    assert_eq!(rounds.iter().map(|r| r.n).collect::<Vec<_>>(), [1, 2, 3]);
    assert!(rounds.iter().all(|r| r.status == RoundStatus::Open && r.note.is_none()));
    assert!(rounds[0].created_at.ends_with('Z') && rounds[0].created_at.contains('T'));
    assert_eq!(rounds[0].items[0].id, "i1");
}

#[test]
fn only_the_last_50_rounds_are_kept_and_numbers_are_not_reused() {
    let host = FakeHost::new();
    for _ in 0..(MAX_ROUNDS + 5) {
        submit(&host);
    }
    let rounds = list_rounds(&host.data(), KEY).unwrap();
    assert_eq!(rounds.len(), MAX_ROUNDS);
    assert_eq!((rounds[0].n, rounds[MAX_ROUNDS - 1].n), (6, 55));
    assert_eq!(submit(&host), 56);
    assert!(matches!(get_round(&host.data(), KEY, Some(1)), Err(DesignError::NotFound(_))));
}

#[test]
fn projects_have_their_own_rounds() {
    let host = FakeHost::new();
    submit(&host);
    submit_round(&host.data(), "ffffffffffffffff", target(), vec![comment_item("x")], None).unwrap();
    assert_eq!(list_rounds(&host.data(), KEY).unwrap().len(), 1);
    assert_eq!(list_rounds(&host.data(), "ffffffffffffffff").unwrap()[0].n, 1);
}

#[test]
fn a_bad_round_is_refused_and_nothing_is_stored() {
    let host = FakeHost::new();
    assert!(matches!(submit_round(&host.data(), KEY, target(), vec![], None), Err(DesignError::BadInput(_))));
    let too_big = Some("A".repeat(300 * 1024));
    assert!(matches!(
        submit_round(&host.data(), KEY, target(), vec![comment_item("a")], too_big),
        Err(DesignError::BadInput(_))
    ));
    assert!(list_rounds(&host.data(), KEY).unwrap().is_empty());
}

#[test]
fn the_image_is_kept_when_given() {
    let host = FakeHost::new();
    let round = submit_round(&host.data(), KEY, target(), vec![comment_item("a")], Some("QUJD".into())).unwrap();
    assert_eq!(get_round(&host.data(), KEY, Some(round.n)).unwrap().image_png_base64.as_deref(), Some("QUJD"));
    assert_eq!(submit(&host), 2);
    assert!(get_round(&host.data(), KEY, Some(2)).unwrap().image_png_base64.is_none());
}

#[test]
fn get_round_without_n_gives_the_newest_open_round() {
    let host = FakeHost::new();
    assert!(matches!(get_round(&host.data(), KEY, None), Err(DesignError::NotFound(_))));
    submit(&host);
    submit(&host);
    assert_eq!(get_round(&host.data(), KEY, None).unwrap().n, 2);
    resolve_round(&host.data(), KEY, 2, "done", None).unwrap();
    assert_eq!(get_round(&host.data(), KEY, None).unwrap().n, 1);
    assert_eq!(open_numbers(&host.data(), KEY).unwrap(), [1]);
}

#[test]
fn resolving_marks_items_and_updates_the_note() {
    let host = FakeHost::new();
    submit(&host);
    let part = resolve_round(&host.data(), KEY, 1, "first", Some(&["i2".to_owned()])).unwrap();
    assert_eq!((part.status, part.done.clone()), (RoundStatus::Open, vec!["i2".to_owned()]));
    let all = resolve_round(&host.data(), KEY, 1, "second", None).unwrap();
    assert_eq!((all.status, all.done), (RoundStatus::Resolved, vec!["i1".to_owned(), "i2".to_owned()]));
    let again = resolve_round(&host.data(), KEY, 1, "third", None).unwrap();
    assert_eq!(again.status, RoundStatus::Resolved);
    let round = get_round(&host.data(), KEY, Some(1)).unwrap();
    assert_eq!(round.note.as_deref(), Some("third"));
    assert!(round.resolved_at.is_some());
    assert!(round.items.iter().all(|i| i.status == ItemStatus::Done));
}

#[test]
fn resolve_errors() {
    let host = FakeHost::new();
    assert!(matches!(resolve_round(&host.data(), KEY, 9, "x", None), Err(DesignError::NotFound(_))));
    submit(&host);
    assert!(matches!(resolve_round(&host.data(), KEY, 1, "x", Some(&["nope".to_owned()])), Err(DesignError::BadInput(_))));
    assert!(matches!(resolve_round(&host.data(), KEY, 1, &"x".repeat(2001), None), Err(DesignError::BadInput(_))));
    approve_round(&host.data(), KEY, 1).unwrap();
    assert!(matches!(resolve_round(&host.data(), KEY, 1, "x", None), Err(DesignError::BadInput(_))));
}

#[test]
fn approving_sets_the_status() {
    let host = FakeHost::new();
    submit(&host);
    assert_eq!(approve_round(&host.data(), KEY, 1).unwrap().status, RoundStatus::Approved);
    assert_eq!(approve_round(&host.data(), KEY, 1).unwrap().status, RoundStatus::Approved);
    assert!(matches!(approve_round(&host.data(), KEY, 7), Err(DesignError::NotFound(_))));
    assert!(open_numbers(&host.data(), KEY).unwrap().is_empty());
}

#[test]
fn a_broken_file_is_kept_aside_and_the_store_starts_over() {
    let host = FakeHost::new();
    submit(&host);
    let path = rounds_file(&host.data(), KEY);
    std::fs::write(&path, b"{ not json").unwrap();
    assert!(list_rounds(&host.data(), KEY).unwrap().is_empty());
    assert_eq!(std::fs::read(path.with_extension("json.corrupt")).unwrap(), b"{ not json");
    assert_eq!(submit(&host), 1);
    // A second broken file replaces the first copy instead of failing.
    std::fs::write(&path, b"again").unwrap();
    assert!(list_rounds(&host.data(), KEY).unwrap().is_empty());
    assert_eq!(std::fs::read(path.with_extension("json.corrupt")).unwrap(), b"again");
}

#[test]
fn writing_leaves_no_temporary_file() {
    let host = FakeHost::new();
    submit(&host);
    let path = rounds_file(&host.data(), KEY);
    assert!(path.is_file() && !path.with_extension("json.tmp").exists());
    assert!(read_json::<serde_json::Value>(&path).unwrap().is_some());
}
