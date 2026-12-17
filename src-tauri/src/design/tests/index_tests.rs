use super::fake::{write_file, FakeHost};
use crate::design::index::*;
use crate::design::model::{Item, Op};
use crate::design::{index_file, DesignError};
use crate::design::stale::{check_refs, line_hash, parse_ref};

const KEY: &str = "0123456789abcdef";

fn key(name: &str) -> ElementKey {
    ElementKey { app: "notepad".into(), screen: "main".into(), role: "button".into(), name: name.into(), path: format!("0/{name}") }
}

fn index_with(names: &[&str]) -> (UiIndex, Vec<String>) {
    let mut index = UiIndex::new("proj");
    let ids = names.iter().map(|n| index.ensure_element(&key(n))).collect();
    (index, ids)
}

#[test]
fn a_whole_scan_gets_the_ids_one_by_one_lookups_would_give() {
    let (mut one_by_one, _) = index_with(&["save", "open"]);
    let mut batch = one_by_one.clone();
    let scan = [key("open"), key("new"), key("save"), key("new"), key("close")];
    let expected: Vec<String> = scan.iter().map(|k| one_by_one.ensure_element(k)).collect();
    assert_eq!(batch.ensure_elements(&scan), expected);
    assert_eq!(expected, ["E2", "E3", "E1", "E3", "E4"]);
    assert_eq!(batch.next_id, one_by_one.next_id);
    assert_eq!(batch.elements.keys().collect::<Vec<_>>(), one_by_one.elements.keys().collect::<Vec<_>>());
}

#[test]
fn the_same_key_gives_the_same_id() {
    let mut index = UiIndex::new("proj");
    let a = index.ensure_element(&key("save"));
    let b = index.ensure_element(&key("open"));
    assert_eq!((a.as_str(), b.as_str()), ("E1", "E2"));
    assert_eq!(index.ensure_element(&key("save")), "E1");
    assert_eq!(index.elements.len(), 2);
    let mut other_screen = key("save");
    other_screen.screen = "settings".into();
    assert_eq!(index.ensure_element(&other_screen), "E3");
}

#[test]
fn ids_survive_a_save_and_never_repeat() {
    let host = FakeHost::new();
    let ids = upsert_keys(&host.data(), KEY, "proj", &[key("a"), key("b")]).unwrap();
    assert_eq!(ids, ["E1", "E2"]);
    let again = upsert_keys(&host.data(), KEY, "proj", &[key("b"), key("c")]).unwrap();
    assert_eq!(again, ["E2", "E3"]);
    let stored = read_index(&host.data(), KEY, "proj").unwrap();
    assert_eq!((stored.version, stored.project.as_str(), stored.next_id), (1, "proj", 4));
    assert!(index_file(&host.data(), KEY).is_file());
}

#[test]
fn a_rescan_marks_the_rest_of_the_screen_missing() {
    let mut index = UiIndex::new("proj");
    for n in ["a", "b", "c"] {
        index.ensure_element(&key(n));
    }
    let mut elsewhere = key("x");
    elsewhere.screen = "settings".into();
    index.ensure_element(&elsewhere);
    index.mark_screen_seen("notepad", "main", &[key("a"), key("c")]);
    assert!(!index.elements["E1"].stale && !index.elements["E3"].stale);
    assert!(index.elements["E2"].stale);
    assert_eq!(index.elements["E2"].stale_reason, Some(StaleReason::Missing));
    assert!(!index.elements["E4"].stale, "other screens are left alone");
    index.mark_screen_seen("notepad", "main", &[key("a"), key("b"), key("c")]);
    assert!(!index.elements["E2"].stale && index.elements["E2"].stale_reason.is_none(), "seen again: fresh");
}

#[test]
fn link_stores_the_line_hash_and_clears_stale() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "line one\n  <button>Save</button>  \nline three\n");
    let (mut index, ids) = index_with(&["save"]);
    index.mark_screen_seen("notepad", "main", &[]);
    assert!(index.elements[&ids[0]].stale);
    let stored = index.link(&root, &ids[0], "src\\a.tsx:2").unwrap();
    assert_eq!(stored, "src/a.tsx:2");
    let element = &index.elements[&ids[0]];
    assert_eq!(element.reference.as_deref(), Some("src/a.tsx:2"));
    assert_eq!(element.ref_hash.as_deref(), Some(line_hash("<button>Save</button>").as_str()));
    assert_eq!(element.ref_source, RefSource::Agent);
    assert!(!element.stale && element.stale_reason.is_none());
}

#[test]
fn link_refuses_bad_refs_and_unknown_elements() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "one\ntwo\n");
    let (mut index, ids) = index_with(&["save"]);
    for bad in ["src/a.tsx", "src/a.tsx:0", "src/a.tsx:x", "../a.tsx:1", "src/../../a.tsx:1", "/etc/passwd:1", "C:/x/a.tsx:1", "C:\\x\\a.tsx:1", ":3", "src/a.tsx:-1"] {
        assert!(matches!(index.link(&root, &ids[0], bad), Err(DesignError::BadInput(_))), "{bad}");
    }
    assert!(matches!(index.link(&root, &ids[0], "src/a.tsx:3"), Err(DesignError::BadInput(_))), "no such line");
    assert!(matches!(index.link(&root, &ids[0], "src/none.tsx:1"), Err(DesignError::BadInput(_))), "no such file");
    assert!(matches!(index.link(&root, "E99", "src/a.tsx:1"), Err(DesignError::NotFound(_))));
    assert!(index.elements[&ids[0]].reference.is_none(), "nothing was linked");
    assert_eq!(parse_ref("a/b.rs:12").unwrap(), ("a/b.rs".to_owned(), 12));
}

#[test]
fn a_changed_line_makes_the_link_moved_and_restoring_it_clears_that() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "one\n<b>Save</b>\nthree\n");
    let (mut index, ids) = index_with(&["save"]);
    index.link(&root, &ids[0], "src/a.tsx:2").unwrap();
    assert!(!check_refs(&root, &mut index), "nothing changed yet");

    write_file(&root, "src/a.tsx", "one\n<b>Send</b>\nthree\n");
    assert!(check_refs(&root, &mut index));
    let element = &index.elements[&ids[0]];
    assert!(element.stale);
    assert_eq!(element.stale_reason, Some(StaleReason::Moved));
    assert!(!check_refs(&root, &mut index), "already marked");

    write_file(&root, "src/a.tsx", "one\n   <b>Save</b>\nthree\n");
    assert!(check_refs(&root, &mut index));
    assert!(!index.elements[&ids[0]].stale, "the trimmed line matches again");
}

#[test]
fn a_missing_file_a_missing_line_and_a_big_file() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "one\ntwo\n");
    write_file(&root, "src/b.tsx", "uno\n");
    let (mut index, ids) = index_with(&["a", "b"]);
    index.link(&root, &ids[0], "src/a.tsx:2").unwrap();
    index.link(&root, &ids[1], "src/b.tsx:1").unwrap();
    write_file(&root, "src/a.tsx", "one\n");
    std::fs::remove_file(root.join("src/b.tsx")).unwrap();
    assert!(check_refs(&root, &mut index));
    assert_eq!(index.elements[&ids[0]].stale_reason, Some(StaleReason::Moved));
    assert_eq!(index.elements[&ids[1]].stale_reason, Some(StaleReason::Moved));

    // Files above 2 MB are not read: the link keeps its state.
    write_file(&root, "src/big.tsx", &format!("keep\n{}", "x".repeat(2 * 1024 * 1024)));
    let (mut index, ids) = index_with(&["big"]);
    index.link(&root, &ids[0], "src/big.tsx:1").unwrap_err();
    let element = index.elements.get_mut(&ids[0]).unwrap();
    element.reference = Some("src/big.tsx:1".into());
    element.ref_hash = Some(line_hash("different"));
    assert!(!check_refs(&root, &mut index));
    assert!(!index.elements[&ids[0]].stale);
}

#[test]
fn elements_without_a_link_are_left_alone_by_the_check() {
    let host = FakeHost::new();
    let (mut index, ids) = index_with(&["a"]);
    assert!(!check_refs(&host.project("app"), &mut index));
    assert!(!index.elements[&ids[0]].stale);
}

#[test]
fn annotate_fills_ref_and_stale_of_items() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "one\n");
    let (mut index, ids) = index_with(&["a"]);
    index.link(&root, &ids[0], "src/a.tsx:1").unwrap();
    let mut with_el = super::fake::item(Op::Comment {});
    with_el.el = Some(ids[0].clone());
    let mut unknown = super::fake::item(Op::Comment {});
    unknown.el = Some("E77".into());
    let mut without = super::fake::item(Op::Comment {});
    without.el = None;
    let mut items: Vec<Item> = vec![with_el, unknown, without];
    index.annotate(&mut items);
    assert_eq!((items[0].source_ref.as_deref(), items[0].stale), (Some("src/a.tsx:1"), Some(false)));
    assert_eq!((items[1].source_ref.clone(), items[1].stale), (None, None));
    assert_eq!((items[2].source_ref.clone(), items[2].stale), (None, None));
}

#[test]
fn the_stored_index_is_refreshed_and_a_broken_file_starts_over() {
    let host = FakeHost::new();
    let root = host.project("app");
    write_file(&root, "src/a.tsx", "one\n");
    let ids = upsert_keys(&host.data(), KEY, &root.to_string_lossy(), &[key("a")]).unwrap();
    link_element(&host.data(), KEY, &root, &ids[0], "src/a.tsx:1").unwrap();
    write_file(&root, "src/a.tsx", "changed\n");
    let index = refresh_refs(&host.data(), KEY, &root).unwrap();
    assert!(index.elements[&ids[0]].stale);
    assert!(read_index(&host.data(), KEY, "p").unwrap().elements[&ids[0]].stale, "saved");

    let path = index_file(&host.data(), KEY);
    std::fs::write(&path, b"nope").unwrap();
    assert!(read_index(&host.data(), KEY, "p").unwrap().elements.is_empty());
    assert!(path.with_extension("json.corrupt").is_file());
}
