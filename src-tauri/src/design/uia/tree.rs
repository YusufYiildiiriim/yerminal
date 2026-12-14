//! The platform-free part of reading a window's element tree: walking it within the limits,
//! naming each element by a stable path, and turning screen boxes into fractions of the window.
//! The UI Automation reader (`win.rs`) only answers the [`UiTree`] questions; tests use a fake tree.

use std::collections::HashMap;
use std::time::Instant;

use crate::design::index::ElementKey;
use crate::design::model::Rect01;

/// Deepest level read below the window (the window itself is level 0).
pub const MAX_DEPTH: usize = 12;
/// Most elements read from one window.
pub const MAX_ELEMENTS: usize = 2000;
/// A tree with fewer elements than this is treated as "no tree" (a Chromium window without
/// accessibility turned on answers with one or two panes).
pub const MIN_ELEMENTS: usize = 3;
/// Longest name or automation id kept in a key (characters).
pub const MAX_NAME_CHARS: usize = 80;

/// A box in screen pixels (right and bottom exclusive).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScreenRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl ScreenRect {
    pub fn width(&self) -> i32 {
        self.right - self.left
    }

    pub fn height(&self) -> i32 {
        self.bottom - self.top
    }
}

/// What the tree tells about one element.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct NodeProps {
    /// UI Automation control type id (50000 = button ...).
    pub control_type: i32,
    pub name: String,
    pub automation_id: String,
    pub rect: Option<ScreenRect>,
}

/// An element tree, walked the way a UI Automation tree walker walks it.
pub trait UiTree {
    type Node;
    fn props(&self, node: &Self::Node) -> NodeProps;
    fn first_child(&self, node: &Self::Node) -> Option<Self::Node>;
    fn next_sibling(&self, node: &Self::Node) -> Option<Self::Node>;
}

/// One element read from the tree.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub role: String,
    pub name: String,
    /// Segments from the window down to this element (`pane/button:Save`).
    pub path: String,
    /// 1 for a child of the window.
    pub depth: usize,
    pub rect: Option<ScreenRect>,
}

/// How far a walk may go.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    pub max_depth: usize,
    pub max_elements: usize,
    pub deadline: Option<Instant>,
}

impl Default for Limits {
    fn default() -> Self {
        Self { max_depth: MAX_DEPTH, max_elements: MAX_ELEMENTS, deadline: None }
    }
}

/// Reads the elements below `root`, depth first, until a limit is reached.
pub fn walk<T: UiTree>(tree: &T, root: &T::Node, limits: Limits) -> Vec<Found> {
    let mut out = Vec::new();
    visit(tree, root, "", 0, limits, &mut out);
    out
}

fn visit<T: UiTree>(tree: &T, node: &T::Node, path: &str, depth: usize, limits: Limits, out: &mut Vec<Found>) {
    if depth >= limits.max_depth {
        return;
    }
    let mut used: HashMap<String, usize> = HashMap::new();
    let mut child = tree.first_child(node);
    while let Some(current) = child {
        if out.len() >= limits.max_elements || limits.deadline.is_some_and(|d| Instant::now() >= d) {
            return;
        }
        let props = tree.props(&current);
        let base = segment(&props);
        let n = used.entry(base.clone()).or_insert(0);
        *n += 1;
        let own = if *n > 1 { format!("{base}#{n}") } else { base };
        let full = if path.is_empty() { own } else { format!("{path}/{own}") };
        out.push(Found {
            role: role_name(props.control_type),
            name: short(&props.name),
            path: full.clone(),
            depth: depth + 1,
            rect: props.rect,
        });
        visit(tree, &current, &full, depth + 1, limits, out);
        child = tree.next_sibling(&current);
    }
}

fn short(text: &str) -> String {
    text.trim().chars().filter(|c| !c.is_control()).take(MAX_NAME_CHARS).collect()
}

/// One path segment: the role, then the automation id (or else the name) when there is one.
/// `/` inside a name is replaced so the path stays readable as segments.
pub fn segment(props: &NodeProps) -> String {
    let role = role_name(props.control_type);
    let id = short(&props.automation_id);
    let label = if id.is_empty() { short(&props.name) } else { id };
    if label.is_empty() {
        role
    } else {
        format!("{role}:{}", label.replace('/', "|"))
    }
}

const ROLES: [&str; 41] = [
    "button", "calendar", "check_box", "combo_box", "edit", "hyperlink", "image", "list_item", "list", "menu",
    "menu_bar", "menu_item", "progress_bar", "radio_button", "scroll_bar", "slider", "spinner", "status_bar", "tab",
    "tab_item", "text", "tool_bar", "tool_tip", "tree", "tree_item", "custom", "group", "thumb", "data_grid",
    "data_item", "document", "split_button", "window", "pane", "header", "header_item", "table", "title_bar",
    "separator", "semantic_zoom", "app_bar",
];

/// The UI Automation control type id as a short name (`50000` -> `button`).
pub fn role_name(control_type: i32) -> String {
    usize::try_from(control_type - 50000)
        .ok()
        .and_then(|i| ROLES.get(i))
        .map_or_else(|| format!("type{control_type}"), |r| (*r).to_owned())
}

/// The part of a window the user sees: `outer` (screen pixels) cut to `clip` (its clip box,
/// relative to the window); the whole window when it has no clip box.
pub fn visible_frame(outer: ScreenRect, clip: Option<ScreenRect>) -> ScreenRect {
    let Some(clip) = clip else { return outer };
    ScreenRect {
        left: outer.left + clip.left.max(0),
        top: outer.top + clip.top.max(0),
        right: outer.left + clip.right.min(outer.width()),
        bottom: outer.top + clip.bottom.min(outer.height()),
    }
}

/// `rect` as fractions of `frame` (the part of the window the user sees), cut to the frame.
/// `None` when nothing of it is inside the frame.
pub fn fraction_of(rect: ScreenRect, frame: ScreenRect) -> Option<Rect01> {
    let (fw, fh) = (f64::from(frame.width()), f64::from(frame.height()));
    if fw <= 0.0 || fh <= 0.0 {
        return None;
    }
    let left = rect.left.max(frame.left);
    let top = rect.top.max(frame.top);
    let right = rect.right.min(frame.right);
    let bottom = rect.bottom.min(frame.bottom);
    if right <= left || bottom <= top {
        return None;
    }
    let x = f64::from(left - frame.left) / fw;
    let y = f64::from(top - frame.top) / fh;
    Some(Rect01 { x, y, w: f64::from(right - left) / fw, h: f64::from(bottom - top) / fh })
}

/// The key of a found element in screen `screen` of app `app`.
pub fn key_of(app: &str, screen: &str, found: &Found) -> ElementKey {
    ElementKey {
        app: app.to_owned(),
        screen: screen.to_owned(),
        role: found.role.clone(),
        name: found.name.clone(),
        path: found.path.clone(),
    }
}

/// The screen part of a key: the window title, without the unsaved-changes star some apps add.
pub fn screen_of(title: &str) -> String {
    short(title.trim().trim_start_matches('*').trim_start())
}

/// Something with a box and a depth (the scanned elements; tests use plain tuples).
pub trait Placed01 {
    fn bounds(&self) -> Option<Rect01>;
    fn depth(&self) -> usize;
}

/// The deepest element whose box holds point (`x`, `y`); between equally deep ones the smaller
/// box, then the later one (drawn on top).
pub fn deepest_at<E: Placed01>(elements: &[E], x: f64, y: f64) -> Option<&E> {
    let mut best: Option<(&E, usize, f64)> = None;
    for element in elements {
        let Some(b) = element.bounds() else { continue };
        if x < b.x || y < b.y || x > b.x + b.w || y > b.y + b.h {
            continue;
        }
        let (depth, area) = (element.depth(), b.w * b.h);
        let better = match best {
            None => true,
            Some((_, d, a)) => depth > d || (depth == d && area <= a),
        };
        if better {
            best = Some((element, depth, area));
        }
    }
    best.map(|(e, _, _)| e)
}
