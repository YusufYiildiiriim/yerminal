//! The title and icon of a web page shown in the design area, for its tab strip. Only a page on this
//! machine (http on localhost, 127.0.0.1 or ::1) is fetched; any other page gets its host name and
//! the conventional `/favicon.ico` without a request.

use std::time::Duration;

use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const FETCH_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PageMeta {
    pub title: Option<String>,
    pub favicon: Option<String>,
}

/// `(host, port, origin)` of an http URL; the host without brackets. None for anything else.
fn split_origin(url: &str) -> Option<(String, u16, String, String)> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default_port = match scheme.as_str() {
        "http" => 80,
        "https" => 443,
        _ => return None,
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        let (host, after) = inner.split_once(']')?;
        (host, after.strip_prefix(':').and_then(|p| p.parse().ok()))
    } else if let Some((host, port)) = authority.rsplit_once(':') {
        (host, Some(port.parse().ok()?))
    } else {
        (authority, None)
    };
    if host.is_empty() {
        return None;
    }
    let origin_host = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    let origin = match port {
        Some(p) if p != default_port => format!("{scheme}://{origin_host}:{p}"),
        _ => format!("{scheme}://{origin_host}"),
    };
    let path = if tail.starts_with('/') { tail.split(['?', '#']).next().unwrap_or("/") } else { "/" };
    Some((host.to_ascii_lowercase(), port.unwrap_or(default_port), origin, path.to_string()))
}

pub fn is_local_http(url: &str) -> bool {
    url.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://"))
        && split_origin(url).is_some_and(|(host, ..)| matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1"))
}

/// The answer for a page that is not fetched (or could not be): its host name and `/favicon.ico`.
pub fn fallback(url: &str) -> PageMeta {
    match split_origin(url) {
        Some((host, _, origin, _)) => PageMeta { title: Some(host), favicon: Some(format!("{origin}/favicon.ico")) },
        None => PageMeta { title: None, favicon: None },
    }
}

fn decode_entities(text: &str) -> String {
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")
}

/// The text of the first `<title>` element, whitespace collapsed.
pub fn parse_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let text = decode_entities(html[start..end].split_whitespace().collect::<Vec<_>>().join(" ").as_str());
    (!text.is_empty()).then(|| text.chars().take(200).collect())
}

/// The value of an attribute inside one tag's text.
fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(found) = lower[from..].find(name) {
        let at = from + found;
        from = at + name.len();
        let before_ok = at > 0 && lower.as_bytes()[at - 1].is_ascii_whitespace();
        let rest = tag[at + name.len()..].trim_start();
        let Some(value) = rest.strip_prefix('=').filter(|_| before_ok) else { continue };
        let value = value.trim_start();
        return match value.chars().next()? {
            q @ ('"' | '\'') => value[1..].split(q).next().map(str::to_string),
            _ => value.split(|c: char| c.is_ascii_whitespace() || c == '>').next().map(str::to_string),
        };
    }
    None
}

/// The `href` of the first `<link rel="icon">` (also `shortcut icon`), as written.
pub fn parse_icon(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(found) = lower[from..].find("<link") {
        let start = from + found;
        let end = start + lower[start..].find('>')?;
        from = end;
        let tag = &html[start..end];
        let is_icon = attribute(tag, "rel").is_some_and(|rel| rel.to_ascii_lowercase().split_whitespace().any(|w| w == "icon"));
        if is_icon {
            if let Some(href) = attribute(tag, "href").filter(|h| !h.trim().is_empty()) {
                return Some(href.trim().to_string());
            }
        }
    }
    None
}

/// Resolves an icon `href` against the page URL (`origin` and page `path`).
pub fn resolve(origin: &str, path: &str, href: &str) -> Option<String> {
    let lower = href.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Some(href.to_string());
    }
    if lower.starts_with("data:image/") {
        return Some(href.to_string());
    }
    if lower.contains(':') && !lower.starts_with("//") {
        return None;
    }
    let scheme = origin.split_once("://")?.0;
    if let Some(rest) = href.strip_prefix("//") {
        return Some(format!("{scheme}://{rest}"));
    }
    if href.starts_with('/') {
        return Some(format!("{origin}{href}"));
    }
    let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);
    Some(format!("{origin}{dir}/{href}"))
}

/// Builds the answer from the page text read from a local page.
pub fn meta_from_html(url: &str, html: &str) -> PageMeta {
    let base = fallback(url);
    let (origin, path) = split_origin(url).map(|(_, _, origin, path)| (origin, path)).unwrap_or_default();
    let favicon = parse_icon(html).and_then(|href| resolve(&origin, &path, &href)).or(base.favicon);
    PageMeta { title: parse_title(html).or(base.title), favicon }
}

async fn fetch_page(host: &str, port: u16, path: &str) -> Option<String> {
    let target = if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") };
    let mut stream = TcpStream::connect(target).await.ok()?;
    let host_header = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    let request = format!("GET {path} HTTP/1.0\r\nHost: {host_header}:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes()).await.ok()?;
    let mut data = Vec::with_capacity(MAX_BYTES);
    let mut buffer = [0u8; 8192];
    while data.len() < MAX_BYTES {
        match stream.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(n) => data.extend_from_slice(&buffer[..n.min(MAX_BYTES - data.len())]),
        }
    }
    let text = String::from_utf8_lossy(&data).into_owned();
    let (head, body) = text.split_once("\r\n\r\n")?;
    head.lines().next()?.contains(" 200").then(|| body.to_string())
}

/// Title and icon of a design target page.
#[tauri::command]
pub async fn design_page_meta(url: String) -> PageMeta {
    if !is_local_http(&url) {
        return fallback(&url);
    }
    let Some((host, port, _, path)) = split_origin(&url) else { return fallback(&url) };
    match tokio::time::timeout(FETCH_TIMEOUT, fetch_page(&host, port, &path)).await {
        Ok(Some(html)) => meta_from_html(&url, &html),
        _ => fallback(&url),
    }
}
