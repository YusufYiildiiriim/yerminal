use crate::design::page_meta::*;

#[test]
fn only_local_http_pages_are_fetched() {
    let html = r#"<html><head><title> My  App </title><link rel="icon" href="/static/i.png"></head></html>"#;
    let meta = meta_from_html("http://localhost:3000/app/index.html", html);
    assert_eq!(meta.title.as_deref(), Some("My App"));
    assert_eq!(meta.favicon.as_deref(), Some("http://localhost:3000/static/i.png"));
}

#[test]
fn other_pages_get_the_host_and_the_conventional_icon() {
    let meta = fallback("https://example.com/docs?q=1");
    assert_eq!(meta.title.as_deref(), Some("example.com"));
    assert_eq!(meta.favicon.as_deref(), Some("https://example.com/favicon.ico"));
    let meta = fallback("http://intranet:8080/x");
    assert_eq!(meta.title.as_deref(), Some("intranet"));
    assert_eq!(meta.favicon.as_deref(), Some("http://intranet:8080/favicon.ico"));
    let meta = fallback("http://[::1]:5173/");
    assert_eq!(meta.title.as_deref(), Some("::1"));
    assert_eq!(meta.favicon.as_deref(), Some("http://[::1]:5173/favicon.ico"));
    assert_eq!(fallback("not a url"), PageMeta { title: None, favicon: None });
}

#[test]
fn a_page_without_title_or_icon_falls_back() {
    let meta = meta_from_html("http://127.0.0.1:5173/", "<html><body>hi</body></html>");
    assert_eq!(meta.title.as_deref(), Some("127.0.0.1"));
    assert_eq!(meta.favicon.as_deref(), Some("http://127.0.0.1:5173/favicon.ico"));
}

#[test]
fn title_and_icon_parsing() {
    assert_eq!(parse_title("<TITLE lang=en>A &amp; B</TITLE>").as_deref(), Some("A & B"));
    assert_eq!(parse_title("<title>   </title>"), None);
    assert_eq!(parse_title("<p>none</p>"), None);
    assert_eq!(parse_icon(r#"<link rel="stylesheet" href="a.css"><link href='f.svg' rel='shortcut icon'>"#).as_deref(), Some("f.svg"));
    assert_eq!(parse_icon(r#"<link rel="apple-touch-icon" href="a.png">"#), None);
    assert_eq!(parse_icon("<link rel=icon href=/x.ico>").as_deref(), Some("/x.ico"));
}

#[test]
fn icon_links_resolve_against_the_page() {
    let o = "http://localhost:3000";
    assert_eq!(resolve(o, "/a/b.html", "i.png").as_deref(), Some("http://localhost:3000/a/i.png"));
    assert_eq!(resolve(o, "/a/b.html", "/i.png").as_deref(), Some("http://localhost:3000/i.png"));
    assert_eq!(resolve(o, "/", "//cdn.x/i.png").as_deref(), Some("http://cdn.x/i.png"));
    assert_eq!(resolve(o, "/", "https://x/i.png").as_deref(), Some("https://x/i.png"));
    assert_eq!(resolve(o, "/", "javascript:alert(1)"), None);
}

#[test]
fn only_http_on_this_machine_counts_as_local() {
    assert!(is_local_http("http://localhost:3000/"));
    assert!(is_local_http("http://127.0.0.1/x"));
    assert!(is_local_http("http://[::1]:8080/"));
    assert!(!is_local_http("https://localhost/"));
    assert!(!is_local_http("http://example.com/"));
    assert!(!is_local_http("http://localhost.evil.com/"));
    assert!(!is_local_http("http://user@evil.com:80/"));
}
