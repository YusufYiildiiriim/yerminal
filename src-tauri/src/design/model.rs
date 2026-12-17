//! Rounds and their items. Everything is plain data (snake_case JSON); the checks live here too,
//! so the same rules hold for the page, the stored file and the bridge.

use serde::{Deserialize, Serialize};

use crate::app_panel_apps::clean_url;

/// Most items in one round.
pub const MAX_ITEMS: usize = 50;
/// Longest free text (characters): comment, label, note, texts, titles.
pub const MAX_TEXT_CHARS: usize = 2000;
/// Most points of a drawing.
pub const MAX_POINTS: usize = 200;
/// Longest attached image, as base64 text.
pub const MAX_IMAGE_BASE64: usize = 256 * 1024;
/// Rounds kept in a project file (the oldest are dropped).
pub const MAX_ROUNDS: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RoundStatus {
    Open,
    Resolved,
    Approved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemStatus {
    #[default]
    Open,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    Builtin,
    Custom,
    Web,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowSize {
    pub width: u32,
    pub height: u32,
}

/// What the round is about: an app of the dock (or a web address) and the window it was seen in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Target {
    pub app_id: String,
    pub app_name: String,
    pub title: String,
    pub kind: TargetKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exe_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
    pub window: WindowSize,
}

/// A rectangle as fractions (0..1) of the window.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect01 {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect01 {
    pub fn is_valid(&self) -> bool {
        [self.x, self.y, self.w, self.h].iter().all(|v| (0.0..=1.0).contains(v))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColorProp {
    Fg,
    Bg,
    Border,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlignKind {
    Left,
    Right,
    Top,
    Bottom,
    CenterH,
    CenterV,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Shape {
    Rect,
    Arrow,
    Line,
    Path,
}

/// What a request asks for (`op` in the JSON). Sizes and shifts are pixels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    Move { dx: i32, dy: i32 },
    Resize { dw: i32, dh: i32 },
    Color { prop: ColorProp, #[serde(default)] from: Option<String>, to: String },
    Text { from: String, to: String },
    Align { els: Vec<String>, align: AlignKind, #[serde(default)] gap: Option<u32> },
    Draw { shape: Shape, points: Vec<[f64; 2]> },
    Comment {},
    /// A request to redesign the whole screen: `comment` says what the new design should be.
    /// It has no `el` and no `area`; it is about the screen as a whole, not a part of it.
    Redesign {},
    /// A problem a still frame cannot show (a transition, a flash, a state after an action):
    /// `comment` says what happens, `trigger` when (screen change or action), `steps` how to see
    /// it, `expected` what should happen instead.
    Behavior {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        trigger: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        steps: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        expected: Option<String>,
    },
}

/// One request of a round.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    #[serde(default)]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub el: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<Rect01>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    /// A named part of the frame that has no element in the UI index: `window:<name>`,
    /// `tab:<name>` or `emulator:<name>` (e.g. `tab:title`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    #[serde(default)]
    pub status: ItemStatus,
    /// Source place of `el` (`src/a.tsx:42`); filled from the UI index when a round is read, never stored.
    #[serde(rename = "ref", default, skip_serializing_if = "Option::is_none")]
    pub source_ref: Option<String>,
    /// Whether that source place may have changed; filled together with `ref`, never stored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stale: Option<bool>,
    #[serde(flatten)]
    pub op: Op,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Round {
    pub n: u32,
    pub created_at: String,
    pub status: RoundStatus,
    pub target: Target,
    pub items: Vec<Item>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolved_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_png_base64: Option<String>,
}

/// `E12`: an element id of the UI index.
pub fn is_element_id(text: &str) -> bool {
    text.len() <= 12 && text.strip_prefix('E').is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit()))
}

/// `window:title`, `tab:favicon`, `emulator:cursor`: `^(window|tab|emulator):[a-z_]{1,32}$`.
pub fn is_part(text: &str) -> bool {
    let Some((kind, name)) = text.split_once(':') else { return false };
    matches!(kind, "window" | "tab" | "emulator")
        && (1..=32).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
}

/// `#rrggbb`.
pub fn is_hex_color(text: &str) -> bool {
    text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn check_text(what: &str, text: &str) -> Result<(), String> {
    if text.chars().count() > MAX_TEXT_CHARS {
        return Err(format!("{what} is longer than {MAX_TEXT_CHARS} characters"));
    }
    Ok(())
}

fn check_optional_text(what: &str, text: &Option<String>) -> Result<(), String> {
    text.as_deref().map_or(Ok(()), |t| check_text(what, t))
}

/// Checks the target of a round.
pub fn validate_target(target: &Target) -> Result<(), String> {
    if target.app_id.trim().is_empty() || target.app_id.chars().count() > 200 {
        return Err("target.app_id must be a short, non-empty id".into());
    }
    check_text("target.app_name", &target.app_name)?;
    check_text("target.title", &target.title)?;
    check_optional_text("target.exe_name", &target.exe_name)?;
    check_optional_text("target.screen", &target.screen)?;
    if target.window.width == 0 || target.window.height == 0 {
        return Err("target.window needs a width and a height".into());
    }
    match (&target.url, target.kind) {
        (Some(url), _) => {
            clean_url(url).map_err(|e| format!("target.url: {e}"))?;
        }
        (None, TargetKind::Web) => return Err("A web target needs target.url".into()),
        (None, _) => {}
    }
    Ok(())
}

/// Checks one item (its id may still be empty).
pub fn validate_item(item: &Item) -> Result<(), String> {
    if let Some(el) = &item.el {
        if !is_element_id(el) {
            return Err(format!("`el` must look like E12, got `{el}`"));
        }
    }
    if let Some(part) = &item.part {
        if !is_part(part) {
            return Err(format!("`part` must look like window:name, tab:name or emulator:name, got `{part}`"));
        }
    }
    if item.area.is_some_and(|a| !a.is_valid()) {
        return Err("`area` fractions must be between 0 and 1".into());
    }
    check_optional_text("`label`", &item.label)?;
    check_optional_text("`comment`", &item.comment)?;
    match &item.op {
        Op::Move { .. } | Op::Resize { .. } => {}
        Op::Color { from, to, .. } => {
            if !is_hex_color(to) || from.as_deref().is_some_and(|f| !is_hex_color(f)) {
                return Err("Colors must be #rrggbb".into());
            }
        }
        Op::Text { from, to } => {
            check_text("`from`", from)?;
            check_text("`to`", to)?;
        }
        Op::Align { els, .. } => {
            if els.len() < 2 || els.len() > MAX_ITEMS || els.iter().any(|e| !is_element_id(e)) {
                return Err("`els` needs 2 or more element ids like E12".into());
            }
        }
        Op::Draw { points, .. } => {
            if points.len() < 2 || points.len() > MAX_POINTS {
                return Err(format!("A drawing needs 2 to {MAX_POINTS} points"));
            }
            if points.iter().flatten().any(|v| !(0.0..=1.0).contains(v)) {
                return Err("Drawing points must be fractions between 0 and 1".into());
            }
        }
        Op::Comment {} => {
            if item.comment.as_deref().map_or(true, |c| c.trim().is_empty()) {
                return Err("A comment item needs a `comment`".into());
            }
        }
        Op::Redesign {} => {
            if item.comment.as_deref().map_or(true, |c| c.trim().is_empty()) {
                return Err("A redesign item needs a `comment` saying what the new design should be".into());
            }
            if item.el.is_some() || item.area.is_some() {
                return Err("A redesign item covers the whole screen: it takes no `el` and no `area`".into());
            }
        }
        Op::Behavior { trigger, steps, expected } => {
            if item.comment.as_deref().map_or(true, |c| c.trim().is_empty()) {
                return Err("A behavior item needs a `comment` saying what happens".into());
            }
            check_optional_text("`trigger`", trigger)?;
            check_optional_text("`steps`", steps)?;
            check_optional_text("`expected`", expected)?;
        }
    }
    Ok(())
}

/// Checks the items of a new round and returns them ready to store: empty ids become `i<position>`,
/// every item starts `open`, and the read-only `ref` and `stale` fields are dropped.
pub fn prepare_items(items: Vec<Item>) -> Result<Vec<Item>, String> {
    if items.is_empty() {
        return Err("A round needs at least one item".into());
    }
    if items.len() > MAX_ITEMS {
        return Err(format!("A round holds at most {MAX_ITEMS} items"));
    }
    let mut ready: Vec<Item> = Vec::with_capacity(items.len());
    for (index, mut item) in items.into_iter().enumerate() {
        if item.id.trim().is_empty() {
            item.id = format!("i{}", index + 1);
        }
        if item.id.chars().count() > 32 || item.id.chars().any(char::is_control) {
            return Err("An item id is at most 32 characters".into());
        }
        if ready.iter().any(|r| r.id == item.id) {
            return Err(format!("Item id `{}` is used twice", item.id));
        }
        validate_item(&item).map_err(|e| format!("Item {}: {e}", item.id))?;
        item.status = ItemStatus::Open;
        item.source_ref = None;
        item.stale = None;
        ready.push(item);
    }
    Ok(ready)
}

/// Checks an attached image (base64 text of a PNG).
pub fn validate_image(image: &str) -> Result<(), String> {
    if image.len() > MAX_IMAGE_BASE64 {
        return Err(format!("The image is larger than {} KB", MAX_IMAGE_BASE64 / 1024));
    }
    if !image.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=')) {
        return Err("The image is not base64".into());
    }
    Ok(())
}
