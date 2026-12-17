use std::sync::Mutex;

use super::fake::FakeHost;
use crate::design::index::{read_index, StaleReason};
use crate::design::model::Rect01;
use crate::design::project_key;
use crate::design::uia::tree::*;
use crate::design::uia::*;

/// The last scan is process-wide: tests that scan run one at a time.
pub(super) static SCANS: Mutex<()> = Mutex::new(());

const BUTTON: i32 = 50000;
const EDIT: i32 = 50004;
const PANE: i32 = 50033;

/// A tree for tests: node 0 is the window, `kids[i]` are the children of node `i`.
struct FakeTree {
    props: Vec<NodeProps>,
    kids: Vec<Vec<usize>>,
}

impl FakeTree {
    fn new() -> Self {
        Self { props: vec![NodeProps::default()], kids: vec![Vec::new()] }
    }

    fn add(&mut self, parent: usize, control_type: i32, name: &str, id: &str, rect: Option<(i32, i32, i32, i32)>) -> usize {
        let rect = rect.map(|(left, top, right, bottom)| ScreenRect { left, top, right, bottom });
        self.props.push(NodeProps { control_type, name: name.into(), automation_id: id.into(), rect });
        self.kids.push(Vec::new());
        let node = self.props.len() - 1;
        self.kids[parent].push(node);
        node
    }

    fn parent_of(&self, node: usize) -> Option<usize> {
        self.kids.iter().position(|k| k.contains(&node))
    }
}

impl UiTree for FakeTree {
    type Node = usize;

    fn props(&self, node: &usize) -> NodeProps {
        self.props[*node].clone()
    }

    fn first_child(&self, node: &usize) -> Option<usize> {
        self.kids[*node].first().copied()
    }

    fn next_sibling(&self, node: &usize) -> Option<usize> {
        let siblings = &self.kids[self.parent_of(*node)?];
        let at = siblings.iter().position(|n| n == node)?;
        siblings.get(at + 1).copied()
    }
}

fn paths(found: &[Found]) -> Vec<&str> {
    found.iter().map(|f| f.path.as_str()).collect()
}

#[test]
fn paths_use_the_automation_id_then_the_name_and_number_repeats() {
    let mut tree = FakeTree::new();
    let pane = tree.add(0, PANE, "", "", None);
    tree.add(pane, BUTTON, "Save", "saveBtn", None);
    tree.add(pane, BUTTON, "", "", None);
    tree.add(pane, BUTTON, "", "", None);
    tree.add(pane, EDIT, "a/b", "", None);
    tree.add(0, 49999, "Odd", "", None);
    let found = walk(&tree, &0, Limits::default());
    assert_eq!(
        paths(&found),
        ["pane", "pane/button:saveBtn", "pane/button", "pane/button#2", "pane/edit:a|b", "type49999:Odd"]
    );
    assert_eq!(found[1].name, "Save");
    assert_eq!(found[1].role, "button");
    assert_eq!((found[0].depth, found[1].depth), (1, 2));
    assert_eq!(role_name(50032), "window");
    assert_eq!(role_name(50040), "app_bar");
}

#[test]
fn the_walk_stops_at_the_depth_and_element_limits() {
    let mut deep = FakeTree::new();
    let mut parent = 0;
    for _ in 0..20 {
        parent = deep.add(parent, PANE, "", "", None);
    }
    let found = walk(&deep, &0, Limits::default());
    assert_eq!(found.len(), MAX_DEPTH);
    assert_eq!(found.iter().map(|f| f.depth).max(), Some(MAX_DEPTH));

    let mut wide = FakeTree::new();
    for i in 0..(MAX_ELEMENTS + 50) {
        wide.add(0, BUTTON, &format!("b{i}"), "", None);
    }
    assert_eq!(walk(&wide, &0, Limits::default()).len(), MAX_ELEMENTS);
    let small = Limits { max_depth: 1, max_elements: 3, deadline: None };
    assert_eq!(walk(&wide, &0, small).len(), 3);
}

#[test]
fn long_names_are_cut_and_titles_lose_the_unsaved_star() {
    let mut tree = FakeTree::new();
    tree.add(0, BUTTON, &"x".repeat(200), "", None);
    let found = walk(&tree, &0, Limits::default());
    assert_eq!(found[0].name.chars().count(), MAX_NAME_CHARS);
    assert_eq!(screen_of("*Untitled - Notepad"), "Untitled - Notepad");
}

fn rect(left: i32, top: i32, right: i32, bottom: i32) -> ScreenRect {
    ScreenRect { left, top, right, bottom }
}

#[test]
fn boxes_become_fractions_of_the_visible_frame() {
    let frame = rect(100, 200, 500, 400);
    assert_eq!(fraction_of(rect(100, 200, 300, 300), frame), Some(Rect01 { x: 0.0, y: 0.0, w: 0.5, h: 0.5 }));
    // Cut to the frame.
    assert_eq!(fraction_of(rect(400, 300, 900, 900), frame), Some(Rect01 { x: 0.75, y: 0.5, w: 0.25, h: 0.5 }));
    assert_eq!(fraction_of(rect(0, 0, 50, 50), frame), None);
    assert_eq!(fraction_of(rect(100, 200, 100, 300), frame), None);
    assert_eq!(fraction_of(rect(0, 0, 10, 10), rect(5, 5, 5, 5)), None);
    // The clip box is relative to the window and cut to it.
    assert_eq!(visible_frame(rect(10, 20, 410, 320), Some(rect(0, 30, 900, 300))), rect(10, 50, 410, 320));
    assert_eq!(visible_frame(frame, None), frame);
}

struct Spot(Option<Rect01>, usize, &'static str);

impl Placed01 for Spot {
    fn bounds(&self) -> Option<Rect01> {
        self.0
    }
    fn depth(&self) -> usize {
        self.1
    }
}

fn r01(x: f64, y: f64, w: f64, h: f64) -> Option<Rect01> {
    Some(Rect01 { x, y, w, h })
}

#[test]
fn the_deepest_element_under_the_point_wins() {
    let spots = [
        Spot(r01(0.0, 0.0, 1.0, 1.0), 1, "pane"),
        Spot(r01(0.1, 0.1, 0.5, 0.5), 2, "group"),
        Spot(r01(0.2, 0.2, 0.1, 0.1), 3, "button"),
        Spot(r01(0.15, 0.15, 0.3, 0.3), 3, "bigger"),
        Spot(None, 9, "offscreen"),
    ];
    assert_eq!(deepest_at(&spots, 0.25, 0.25).map(|s| s.2), Some("button"));
    assert_eq!(deepest_at(&spots, 0.4, 0.4).map(|s| s.2), Some("bigger"));
    assert_eq!(deepest_at(&spots, 0.55, 0.55).map(|s| s.2), Some("group"));
    assert_eq!(deepest_at(&spots, 0.9, 0.9).map(|s| s.2), Some("pane"));
    assert_eq!(deepest_at(&spots[1..], 0.9, 0.9).map(|s| s.2), None);
}

fn found(path: &str, depth: usize, r: (i32, i32, i32, i32)) -> Found {
    Found { role: "button".into(), name: path.into(), path: path.into(), depth, rect: Some(rect(r.0, r.1, r.2, r.3)) }
}

fn raw(found: Vec<Found>) -> RawScan {
    RawScan { app: "notepad".into(), screen: "Untitled - Notepad".into(), frame: rect(0, 0, 1000, 500), found, chrome: Vec::new() }
}

fn three() -> Vec<Found> {
    vec![found("pane", 1, (0, 0, 1000, 500)), found("pane/a", 2, (0, 0, 500, 250)), found("pane/b", 2, (500, 250, 1000, 500))]
}

#[test]
fn a_shallow_tree_means_no_adapter() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    let project = host.project("app").to_string_lossy().into_owned();
    let out = scan_core(&host, Some(&project), Some(raw(three()[..2].to_vec()))).unwrap();
    assert_eq!((out.adapter, out.count, out.indexed), (ADAPTER_NONE, 0, false));
    assert_eq!(scan_core(&host, Some(&project), None).unwrap().adapter, ADAPTER_NONE);
    assert_eq!(element_at_core(0.1, 0.1), None);
}

#[test]
fn a_scan_fills_the_index_and_answers_points() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    let root = host.project("app");
    let project = root.to_string_lossy().into_owned();
    let out = scan_core(&host, Some(&project), Some(raw(three()))).unwrap();
    assert_eq!((out.adapter, out.count, out.indexed), (ADAPTER_UIA, 3, true));

    let index = read_index(&host.data(), &project_key(&root), &project).unwrap();
    assert_eq!(index.elements["E2"].bounds, Some(Rect01 { x: 0.0, y: 0.0, w: 0.5, h: 0.5 }));
    assert_eq!(index.elements["E1"].key.screen, "Untitled - Notepad");

    let hit = element_at_core(0.25, 0.25).unwrap();
    assert_eq!((hit.id.as_deref(), hit.part.as_deref(), hit.name.as_str()), (Some("E2"), None, "pane/a"));
    assert_eq!(element_at_core(0.75, 0.75).unwrap().id.as_deref(), Some("E3"));
    assert_eq!(element_at_core(f64::NAN, 0.5), None);
    assert_eq!(element_box_core(&host, &project, "E3").unwrap(), Some(Rect01 { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }));
    assert!(element_box_core(&host, &project, "nope").is_err());

    // A later scan that does not see `pane/b` keeps its id and marks it missing.
    let mut again = three();
    again.pop();
    again.push(found("pane/c", 2, (0, 250, 100, 300)));
    scan_core(&host, Some(&project), Some(raw(again))).unwrap();
    let index = read_index(&host.data(), &project_key(&root), &project).unwrap();
    assert_eq!(index.elements["E3"].stale_reason, Some(StaleReason::Missing));
    assert_eq!(index.elements["E4"].key.path, "pane/c");
    assert_eq!(element_at_core(0.05, 0.55).unwrap().id.as_deref(), Some("E4"));
}

#[test]
fn without_a_project_nothing_can_be_picked() {
    let _one = SCANS.lock().unwrap_or_else(|p| p.into_inner());
    let host = FakeHost::new();
    let out = scan_core(&host, None, Some(raw(three()))).unwrap();
    assert_eq!((out.adapter, out.indexed), (ADAPTER_UIA, false));
    assert_eq!(element_at_core(0.25, 0.25), None);
}
