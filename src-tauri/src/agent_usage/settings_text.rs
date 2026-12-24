//! Edits the `statusLine` entry in the text of a Claude settings file.
//!
//! The file belongs to the user, so it is never written back from parsed JSON: only the characters
//! of that one entry are added, replaced or cut out. Order, spacing, line endings and number formats
//! of everything else stay as they are, and each edit is checked by parsing the result again.

use serde_json::{json, Map, Value};
use std::ops::Range;

const KEY: &str = "statusLine";

/// The entry yerminal writes for `command`.
pub fn status_line_value(command: &str) -> Value {
    json!({ "type": "command", "command": command })
}

/// The settings in `text`; `None` when it is not a JSON object.
pub fn parse(text: &str) -> Option<Map<String, Value>> {
    match serde_json::from_str(text.strip_prefix('\u{feff}').unwrap_or(text)).ok()? {
        Value::Object(settings) => Some(settings),
        _ => None,
    }
}

struct Member {
    is_status_line: bool,
    start: usize,
    value: Range<usize>,
}

/// Where the top-level entries of a valid JSON object are.
struct Layout {
    open: usize,
    close: usize,
    members: Vec<Member>,
}

fn skip_space(bytes: &[u8], mut at: usize) -> usize {
    while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
        at += 1;
    }
    at
}

/// Index after the string that starts at `at`.
fn skip_string(bytes: &[u8], mut at: usize) -> Option<usize> {
    loop {
        at += 1;
        match bytes.get(at)? {
            b'"' => return Some(at + 1),
            b'\\' => at += 1,
            _ => {}
        }
    }
}

/// Index after the value that starts at `at`.
fn skip_value(bytes: &[u8], mut at: usize) -> Option<usize> {
    let mut depth = 0;
    loop {
        match bytes.get(at)? {
            b'"' => at = skip_string(bytes, at)?,
            b'{' | b'[' => {
                depth += 1;
                at += 1;
            }
            b'}' | b']' => {
                depth -= 1;
                at += 1;
            }
            _ => at += 1,
        }
        let ended = || bytes.get(at).is_none_or(|next| matches!(next, b',' | b'}' | b']') || next.is_ascii_whitespace());
        if depth == 0 && ended() {
            return Some(at);
        }
    }
}

fn layout(text: &str) -> Option<Layout> {
    let bytes = text.as_bytes();
    let open = text.find('{')?;
    let mut members = Vec::new();
    let mut at = skip_space(bytes, open + 1);
    while *bytes.get(at)? != b'}' {
        let start = at;
        let key_end = skip_string(bytes, start)?;
        let key: String = serde_json::from_str(text.get(start..key_end)?).ok()?;
        let colon = skip_space(bytes, key_end);
        let value_start = skip_space(bytes, colon + 1);
        let value_end = skip_value(bytes, value_start)?;
        members.push(Member { is_status_line: key == KEY, start, value: value_start..value_end });
        at = skip_space(bytes, value_end);
        if *bytes.get(at)? == b',' {
            at = skip_space(bytes, at + 1);
        }
    }
    Some(Layout { open, close: at, members })
}

/// `text` with the status line set to `command`, in the style of the file.
pub fn with_status_line(text: &str, command: &str) -> Option<String> {
    let mut expected = parse(text)?;
    expected.insert(KEY.to_owned(), status_line_value(command));
    let Layout { open, close, members } = layout(text)?;

    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let lead = members.first().map_or("\n  ", |first| &text[open + 1..first.start]);
    let quoted = serde_json::to_string(command).ok()?;
    let (lead, colon, value) = match lead.rsplit_once('\n') {
        Some((_, indent)) => (
            format!("{newline}{indent}"),
            ": ",
            format!("{{{newline}{indent}{indent}\"type\": \"command\",{newline}{indent}{indent}\"command\": {quoted}{newline}{indent}}}"),
        ),
        None => (lead.to_owned(), ":", format!("{{\"type\":\"command\",\"command\":{quoted}}}")),
    };
    let (replaced, new) = match (members.iter().find(|member| member.is_status_line), members.last()) {
        (Some(current), _) => (current.value.clone(), value),
        (None, Some(last)) => (last.value.end..last.value.end, format!(",{lead}\"{KEY}\"{colon}{value}")),
        (None, None) => (open + 1..close, format!("{lead}\"{KEY}\"{colon}{value}{newline}")),
    };
    checked(text, replaced, &new, &expected)
}

/// `text` without its status line.
pub fn without_status_line(text: &str) -> Option<String> {
    let mut expected = parse(text)?;
    expected.remove(KEY)?;
    let Layout { open, close, members } = layout(text)?;
    let index = members.iter().position(|member| member.is_status_line)?;
    let cut = match (index.checked_sub(1), members.get(index + 1)) {
        (Some(previous), _) => members[previous].value.end..members[index].value.end,
        (None, Some(next)) => members[index].start..next.start,
        (None, None) => open + 1..close,
    };
    checked(text, cut, "", &expected)
}

/// Applies one edit; `None` when the result is not exactly `expected`.
fn checked(text: &str, range: Range<usize>, new: &str, expected: &Map<String, Value>) -> Option<String> {
    let edited = format!("{}{new}{}", &text[..range.start], &text[range.end..]);
    (parse(&edited)? == *expected).then_some(edited)
}
