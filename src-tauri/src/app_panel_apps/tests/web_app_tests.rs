use super::*;

#[test]
fn url_must_be_http_or_https_with_a_host() {
    assert_eq!(
        clean_url("  https://example.com/a?b=1 ").unwrap(),
        "https://example.com/a?b=1"
    );
    assert!(clean_url("http://localhost:3000").is_ok());
    for bad in [
        "",
        "example.com",
        "ftp://example.com",
        "file:///C:/x",
        "javascript:alert(1)",
        "https://",
        "https:///path",
        "https://exa mple.com",
        "https://example.com/\na",
        "https://exa\u{0}mple.com",
    ] {
        assert!(clean_url(bad).is_err(), "{bad:?} must be refused");
    }
}

#[test]
fn url_length_is_limited() {
    let long = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN));
    assert!(clean_url(&long).is_err());
    let fits = format!("https://e.com/{}", "a".repeat(MAX_URL_LEN - 14));
    assert_eq!(fits.len(), MAX_URL_LEN);
    assert!(clean_url(&fits).is_ok());
}

#[test]
fn add_web_stores_a_web_entry() {
    let mut list = Vec::new();
    let app = add_web(&mut list, " Docs ", "https://docs.rs", 5).unwrap();
    assert_eq!(app.kind, "web");
    assert_eq!(app.name, "Docs");
    assert_eq!(app.url, "https://docs.rs");
    assert!(app.exe_path.is_empty() && app.args.is_empty());
    assert!(app.id.starts_with("custom-"));
    assert_eq!(list, vec![app.clone()]);
    assert_eq!(list_all(&list).last().unwrap().kind, "web");
    assert!(add_web(&mut list, "", "https://x.org", 6).is_err());
    assert!(add_web(&mut list, "X", "ftp://x.org", 6).is_err());
}

#[test]
fn the_same_url_is_not_added_twice() {
    let mut list = Vec::new();
    add_web(&mut list, "A", "https://docs.rs", 1).unwrap();
    assert!(add_web(&mut list, "B", "HTTPS://DOCS.RS/", 2).is_err());
    assert_eq!(list.len(), 1);
    add_web(&mut list, "C", "https://docs.rs/serde", 3).unwrap();
    assert_eq!(list.len(), 2);
}

#[test]
fn sanitize_drops_broken_web_entries() {
    let web = |id: &str, url: &str, exe: &str| CustomApp {
        id: id.to_owned(),
        name: "W".to_owned(),
        exe_path: exe.to_owned(),
        kind: "web".to_owned(),
        args: "ignored".to_owned(),
        url: url.to_owned(),
    };
    let kept = sanitize(vec![
        web("custom-1", "https://ok.com", ""),
        web("custom-2", "javascript:alert(1)", ""),
        web("custom-3", "https://ok.com/", ""),
        web("custom-4", "https://other.com", CHARMAP),
        web("other-5", "https://fresh.com", ""),
        web("custom-1", "https://dup-id.com", ""),
    ]);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].id, "custom-1");
    assert!(kept[0].args.is_empty());
}

#[test]
fn old_json_loads_unchanged_and_web_round_trips() {
    let dir = std::env::temp_dir().join(format!("yerminal-web-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join(STORE_FILE);
    std::fs::write(
        &file,
        r#"{"version":1,"apps":[{"id":"custom-a","name":"Old","exe_path":"C:\\Windows\\System32\\charmap.exe","kind":"custom"}]}"#,
    )
    .unwrap();
    let mut apps = load(&file);
    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].exe_path, CHARMAP);
    assert!(apps[0].url.is_empty());
    add_web(&mut apps, "Docs", "https://docs.rs", 9).unwrap();
    save(&file, &apps).unwrap();
    assert_eq!(load(&file), apps);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn resolve_opens_a_web_entry_like_a_ready_made_site() {
    let mut list = Vec::new();
    let app = add_web(&mut list, "My Docs", "https://docs.rs", 1).unwrap();
    match resolve(&app.id, &list) {
        Ok(Launch::Browser(t)) => {
            assert_eq!(t.url, "https://docs.rs");
            assert_eq!(t.title_hint, "My Docs");
            assert_eq!(t.id, app.id);
        }
        other => panic!("unexpected {other:?}"),
    }
}
