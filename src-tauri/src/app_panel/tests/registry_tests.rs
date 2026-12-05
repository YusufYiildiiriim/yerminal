use super::*;

#[test]
pub(crate) fn registry_activates_the_newest_entry_and_lists_ids() {
    let mut reg = Registry::default();
    reg.add(entry("music", 1));
    reg.add(entry("x", 2));
    assert_eq!(
        reg.state(),
        PanelState {
            apps: vec!["music".into(), "x".into()],
            active: Some("x".into()),
            free: vec![]
        }
    );
    assert!(reg.activate("music"));
    assert_eq!(reg.active_id(), Some("music"));
    assert!(!reg.activate("missing"));
}

#[test]
pub(crate) fn closing_the_active_entry_activates_a_neighbour() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.add(entry("c", 3));
    reg.activate("b");
    let removed = reg.remove("b").unwrap();
    assert_eq!(removed.hwnd, 2);
    assert_eq!(reg.active_id(), Some("a"));
    reg.remove("a");
    assert_eq!(reg.active_id(), Some("c"));
    reg.remove("c");
    assert_eq!(
        reg.state(),
        PanelState {
            apps: vec![],
            active: None,
            free: vec![]
        }
    );
}

#[test]
pub(crate) fn closing_an_inactive_entry_keeps_the_active_one() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.remove("a");
    assert_eq!(reg.active_id(), Some("b"));
}

#[test]
pub(crate) fn drain_returns_every_entry_with_its_saved_geometry_so_all_can_be_released() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    let all = reg.drain();
    assert_eq!(all.iter().map(|e| e.hwnd).collect::<Vec<_>>(), vec![1, 2]);
    assert_eq!(
        all[0].saved,
        Saved {
            x: 10,
            y: 20,
            width: 800,
            height: 600
        }
    );
    assert!(reg.state().apps.is_empty());
}

#[test]
pub(crate) fn prune_drops_entries_whose_window_is_gone() {
    let mut reg = Registry::default();
    reg.add(entry("a", 1));
    reg.add(entry("b", 2));
    reg.prune(|hwnd| hwnd == 1);
    assert_eq!(
        reg.state(),
        PanelState {
            apps: vec!["a".into()],
            active: Some("a".into()),
            free: vec![]
        }
    );
}
