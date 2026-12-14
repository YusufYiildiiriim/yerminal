use super::*;

const FREE: FreeRect = FreeRect {
    x: 20,
    y: 30,
    width: 300,
    height: 400,
};

#[test]
fn a_free_window_preference_round_trips_with_the_app_list() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    let mut store = Store::default();
    let app = add(&mut store.apps, "Phone", CHARMAP, "", 1).unwrap();
    set_free_rect(&mut store.windows, "x", Some(FREE));
    set_free_rect(
        &mut store.windows,
        &app.id,
        Some(FreeRect {
            x: 0,
            y: 0,
            width: 411,
            height: 914,
        }),
    );
    save_store(&path, &store).unwrap();
    let back = load_store(&path);
    assert_eq!(back, store);
    assert_eq!(free_rect(&back.windows, "x"), Some(FREE));
    let text = std::fs::read_to_string(&path).unwrap();
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        json["windows"]["x"],
        serde_json::json!({ "mode": "free", "rect": { "x": 20, "y": 30, "width": 300, "height": 400 } })
    );
}

#[test]
fn an_app_without_a_stored_preference_starts_locked() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(&path, r#"{"version":1,"apps":[]}"#).unwrap();
    let store = load_store(&path);
    assert!(store.windows.is_empty());
    assert_eq!(free_rect(&store.windows, "x"), None);
    assert_eq!(
        free_rect(&load_store(&dir.path().join("missing.json")).windows, "x"),
        None
    );
}

#[test]
fn locking_an_app_again_drops_its_preference() {
    let mut windows = Default::default();
    set_free_rect(&mut windows, "x", Some(FREE));
    set_free_rect(&mut windows, "x", None);
    assert!(windows.is_empty());
}

#[test]
fn saving_the_app_list_keeps_the_window_preferences() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    let mut store = Store::default();
    set_free_rect(&mut store.windows, "youtube", Some(FREE));
    save_store(&path, &store).unwrap();
    let mut list = load(&path);
    add(&mut list, "A", CHARMAP, "", 1).unwrap();
    save(&path, &list).unwrap();
    let back = load_store(&path);
    assert_eq!(back.apps, list);
    assert_eq!(free_rect(&back.windows, "youtube"), Some(FREE));
}

#[test]
fn stored_preferences_for_unknown_apps_or_with_bad_rectangles_are_dropped() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(
        &path,
        r#"{"version":1,"apps":[{"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"}],
          "windows":{
            "x":{"mode":"free","rect":{"x":20,"y":30,"width":300,"height":400}},
            "custom-1":{"mode":"free","rect":{"x":0,"y":0,"width":411,"height":914}},
            "custom-9":{"mode":"free","rect":{"x":0,"y":0,"width":10,"height":10}},
            "C:/Windows/System32/cmd.exe":{"mode":"free","rect":{"x":0,"y":0,"width":10,"height":10}},
            "youtube":{"mode":"free","rect":{"x":0,"y":0,"width":0,"height":10}},
            "youtube-music":{"mode":"free","rect":{"x":0,"y":0,"width":99999,"height":10}}
          }}"#,
    )
    .unwrap();
    let store = load_store(&path);
    assert_eq!(
        store.windows.keys().map(String::as_str).collect::<Vec<_>>(),
        ["custom-1", "x"]
    );
}

#[test]
fn a_locked_or_rectangle_less_entry_counts_as_locked() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(
        &path,
        r#"{"version":1,"apps":[],"windows":{"x":{"mode":"locked"},"youtube":{"mode":"free"}}}"#,
    )
    .unwrap();
    let store = load_store(&path);
    assert_eq!(free_rect(&store.windows, "x"), None);
    assert_eq!(free_rect(&store.windows, "youtube"), None);
}

#[test]
fn a_write_stores_the_current_mode_so_a_stale_rectangle_never_revives_a_locked_app() {
    // The follow loop saw "x" moved while it was free; the user locked it before the write.
    // The write asks for the mode right now (under the store lock), not for the old rectangle.
    let mut windows = WindowPrefs::new();
    let ids = ["x".to_owned()];
    assert!(!refresh_window_modes(&mut windows, &ids, |_| Some(None)));
    assert_eq!(free_rect(&windows, "x"), None);
    // Still free: the current rectangle is stored.
    assert!(refresh_window_modes(&mut windows, &ids, |_| Some(Some(
        FREE
    ))));
    assert_eq!(free_rect(&windows, "x"), Some(FREE));
    // A tab that is no longer open keeps what was stored.
    assert!(!refresh_window_modes(&mut windows, &ids, |_| None));
    assert_eq!(free_rect(&windows, "x"), Some(FREE));
    // Locked now: the entry goes.
    assert!(refresh_window_modes(&mut windows, &ids, |_| Some(None)));
    assert!(windows.is_empty());
}

#[test]
fn a_picked_path_is_held_once_and_consumed_by_register() {
    let mut pending = Pending::default();
    assert!(pending.take().is_none());
    pending.set(CHARMAP.to_owned());
    pending.set(r"C:\Tools\b.exe".to_owned());
    assert_eq!(pending.take().as_deref(), Some(r"C:\Tools\b.exe"));
    assert!(pending.take().is_none());
}


#[test]
fn guarded_store_keeps_last_good_until_external_change_is_accepted() {
    use crate::settings_guard::{accept, check, CheckResult};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    let mut store = Store::default();
    add(&mut store.apps, "Phone", CHARMAP, "", 1).unwrap();
    save_store(&path, &store).unwrap();
    // an own save never opens a question
    assert_eq!(check(dir.path(), STORE_FILE), CheckResult::Match);
    std::fs::write(&path, br#"{"version":1,"apps":[],"windows":{}}"#).unwrap();
    assert_eq!(load_store(&path), store);
    accept(dir.path(), STORE_FILE).unwrap();
    assert!(load_store(&path).apps.is_empty());
}
