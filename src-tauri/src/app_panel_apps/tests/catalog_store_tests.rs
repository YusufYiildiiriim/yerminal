use super::*;

#[cfg(windows)]
#[test]
fn an_app_keeps_its_arguments_and_the_page_sees_them_but_no_path() {
    let mut list = Vec::new();
    let app = add(&mut list, "Phone", CHARMAP, " -avd Medium_Phone ", 1).unwrap();
    assert_eq!(app.args, "-avd Medium_Phone");
    assert!(add(&mut list, "B", r"C:\Tools\b.exe", "bad\narg", 2).is_err());
    assert_eq!(list.len(), 1);
    let info = list_all(&list).pop().unwrap();
    assert_eq!(
        (info.args.as_str(), info.exe_name.as_str()),
        ("-avd Medium_Phone", "charmap.exe")
    );
    assert!(!serde_json::to_string(&info).unwrap().contains("System32"));
}

#[test]
fn old_store_entries_without_arguments_load_with_empty_arguments() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(
        &path,
        r#"{"version":1,"apps":[{"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"}]}"#,
    )
    .unwrap();
    let list = load(&path);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].args, "");
}

#[test]
fn bad_or_overlong_stored_arguments_are_dropped_but_the_entry_stays() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    let long = "x".repeat(MAX_ARGS_LEN + 1);
    let body = format!(
        r#"{{"version":1,"apps":[
          {{"id":"custom-1","name":"Good","exe_path":"C:\\Tools\\a.exe","kind":"custom","args":"-avd X"}},
          {{"id":"custom-2","name":"Ctl","exe_path":"C:\\Tools\\b.exe","kind":"custom","args":"a\nb"}},
          {{"id":"custom-3","name":"Long","exe_path":"C:\\Tools\\c.exe","kind":"custom","args":"{long}"}}
        ]}}"#
    );
    std::fs::write(&path, body).unwrap();
    let list = load(&path);
    assert_eq!(
        list.iter().map(|a| a.args.as_str()).collect::<Vec<_>>(),
        ["-avd X", "", ""]
    );
}

#[test]
fn the_catalog_lives_here_with_https_urls() {
    let ids: Vec<_> = BUILTIN_APPS.iter().map(|a| a.id).collect();
    assert_eq!(ids, ["youtube-music", "youtube", "x"]);
    assert!(BUILTIN_APPS
        .iter()
        .all(|a| a.url.starts_with("https://") && !a.title_hint.is_empty()));
    assert_eq!(builtin("x").unwrap().name, "X");
}

#[test]
fn listing_puts_ready_made_apps_first_then_the_saved_ones() {
    let mut list = Vec::new();
    add(&mut list, "Postman", CHARMAP, "", 1).unwrap();
    let infos = list_all(&list);
    assert_eq!(infos.len(), 4);
    assert_eq!(
        (infos[0].id.as_str(), infos[0].kind),
        ("youtube-music", "builtin")
    );
    assert_eq!(
        (infos[3].name.as_str(), infos[3].kind),
        ("Postman", "custom")
    );
}

#[test]
fn resolve_knows_registered_ids_only() {
    let mut list = Vec::new();
    let app = add(&mut list, "A", CHARMAP, "", 1).unwrap();
    assert!(matches!(resolve("x", &list), Ok(Launch::Browser(a)) if a.id == "x"));
    assert!(matches!(resolve(&app.id, &list), Ok(Launch::Custom(a)) if a.exe_path == CHARMAP));
    assert!(resolve("C:/Windows/System32/cmd.exe", &list).is_err());
    assert!(resolve("custom-unknown", &list).is_err());
}

#[test]
fn the_store_round_trips_and_a_missing_file_is_empty() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    assert!(load(&path).is_empty());
    let mut list = Vec::new();
    add(&mut list, "A", CHARMAP, "", 1).unwrap();
    save(&path, &list).unwrap();
    assert_eq!(load(&path), list);
    assert!(!dir.path().join("app-panel-apps.json.tmp").exists());
}

#[test]
fn a_broken_store_falls_back_to_empty_and_is_kept_aside() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(&path, "{ not json").unwrap();
    assert!(load(&path).is_empty());
    assert!(dir.path().join("app-panel-apps.json.corrupt").exists());
}

#[test]
fn tampered_entries_are_dropped_on_load() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STORE_FILE);
    std::fs::write(
        &path,
        r#"{"version":1,"apps":[
          {"id":"custom-1","name":"Ok","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"},
          {"id":"custom-2","name":"Unc","exe_path":"\\\\evil\\share\\x.exe","kind":"custom"},
          {"id":"custom-3","name":"Rel","exe_path":"x.exe","kind":"custom"},
          {"id":"x","name":"Shadow","exe_path":"C:\\Tools\\x.exe","kind":"custom"},
          {"id":"custom-1","name":"Dup","exe_path":"C:\\Tools\\dup.exe","kind":"custom"}
        ]}"#,
    )
    .unwrap();
    let list = load(&path);
    assert_eq!(
        list.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(),
        ["Ok"]
    );
}

// #74: the window mode and the free rectangle live in the same store file, per app id.
