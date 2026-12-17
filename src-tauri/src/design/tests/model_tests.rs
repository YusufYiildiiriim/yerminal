use serde_json::{json, Value};

use super::fake::{comment_item, json_item, target};
use crate::design::model::*;

fn parsed(value: Value) -> Item {
    json_item(value).unwrap_or_else(|e| panic!("should parse: {e}"))
}

fn passes(value: Value) {
    let item = parsed(value);
    validate_item(&item).unwrap_or_else(|e| panic!("should pass: {e}"));
}

fn fails(value: Value) {
    match json_item(value) {
        Err(_) => {}
        Ok(item) => assert!(validate_item(&item).is_err(), "should be refused: {item:?}"),
    }
}

#[test]
fn every_op_has_an_accepted_example() {
    passes(json!({ "el": "E1", "op": "move", "dx": 24, "dy": -3 }));
    passes(json!({ "el": "E1", "op": "resize", "dw": 10, "dh": 0 }));
    passes(json!({ "el": "E1", "op": "color", "prop": "bg", "from": "#3b82f6", "to": "#1e40af" }));
    passes(json!({ "el": "E1", "op": "color", "prop": "border", "to": "#FFFFFF" }));
    passes(json!({ "el": "E1", "op": "text", "from": "Save", "to": "Send" }));
    passes(json!({ "op": "align", "els": ["E1", "E2"], "align": "center_h", "gap": 16 }));
    passes(json!({ "op": "draw", "shape": "arrow", "points": [[0.1, 0.1], [0.5, 0.4]] }));
    passes(json!({ "op": "draw", "shape": "path", "points": [[0, 0], [0.5, 0.5], [1, 1]] }));
    passes(json!({ "op": "comment", "comment": "Make this bigger", "area": { "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.1 } }));
}

#[test]
fn every_op_has_a_refused_example() {
    fails(json!({ "op": "move", "dx": "a", "dy": 0 }));
    fails(json!({ "op": "move", "dx": 1 }));
    fails(json!({ "op": "resize", "dw": 1.5, "dh": 2 }));
    fails(json!({ "op": "color", "prop": "bg", "to": "blue" }));
    fails(json!({ "op": "color", "prop": "bg", "to": "#12345" }));
    fails(json!({ "op": "color", "prop": "bg", "from": "red", "to": "#112233" }));
    fails(json!({ "op": "color", "prop": "shadow", "to": "#112233" }));
    fails(json!({ "op": "text", "from": "a", "to": "x".repeat(2001) }));
    fails(json!({ "op": "align", "els": ["E1"], "align": "left" }));
    fails(json!({ "op": "align", "els": ["E1", "button"], "align": "left" }));
    fails(json!({ "op": "align", "els": ["E1", "E2"], "align": "middle" }));
    fails(json!({ "op": "draw", "shape": "circle", "points": [[0, 0], [1, 1]] }));
    fails(json!({ "op": "draw", "shape": "rect", "points": [[0, 0]] }));
    fails(json!({ "op": "draw", "shape": "rect", "points": [[0, 0], [1.5, 1]] }));
    fails(json!({ "op": "comment" }));
    fails(json!({ "op": "comment", "comment": "   " }));
    fails(json!({ "op": "teleport" }));
    fails(json!({ "dx": 1 }));
}

#[test]
fn a_behavior_item_describes_what_happens_when_and_how_to_see_it() {
    passes(json!({ "op": "behavior", "comment": "The layout jumps for a moment", "trigger": "Home -> Settings", "steps": "Open Home, click Settings", "expected": "No jump" }));
    passes(json!({ "op": "behavior", "comment": "Flashes white" }));
    passes(json!({ "op": "behavior", "comment": "Header flickers", "el": "E3", "area": { "x": 0.0, "y": 0.0, "w": 1.0, "h": 0.1 } }));
    fails(json!({ "op": "behavior" }));
    fails(json!({ "op": "behavior", "comment": "  ", "trigger": "Home -> Settings" }));
    fails(json!({ "op": "behavior", "comment": "Jumps", "steps": "x".repeat(2001) }));
    let item = parsed(json!({ "op": "behavior", "comment": "Jumps", "trigger": "Back" }));
    let back = serde_json::to_value(&item).unwrap();
    assert_eq!(back["op"], "behavior");
    assert_eq!(back["trigger"], "Back");
    assert!(back.get("steps").is_none(), "empty fields are left out: {back}");
}

#[test]
fn a_drawing_holds_at_most_200_points() {
    let points = |n: usize| (0..n).map(|i| json!([i as f64 / 1000.0, 0.5])).collect::<Vec<_>>();
    passes(json!({ "op": "draw", "shape": "path", "points": points(200) }));
    fails(json!({ "op": "draw", "shape": "path", "points": points(201) }));
}

#[test]
fn common_fields_are_checked() {
    fails(json!({ "op": "move", "dx": 1, "dy": 1, "el": "12" }));
    fails(json!({ "op": "move", "dx": 1, "dy": 1, "area": { "x": 0.5, "y": 0.5, "w": 1.2, "h": 0.1 } }));
    fails(json!({ "op": "move", "dx": 1, "dy": 1, "area": { "x": -0.1, "y": 0.5, "w": 0.1, "h": 0.1 } }));
    fails(json!({ "op": "move", "dx": 1, "dy": 1, "label": "x".repeat(2001) }));
    fails(json!({ "op": "move", "dx": 1, "dy": 1, "comment": "x".repeat(2001) }));
    passes(json!({ "op": "move", "dx": 1, "dy": 1, "comment": "x".repeat(2000) }));
}

#[test]
fn items_serialize_with_flat_op_fields_and_the_ref_name() {
    let mut item = parsed(json!({ "id": "i1", "el": "E3", "op": "color", "prop": "fg", "to": "#000000" }));
    item.source_ref = Some("src/a.tsx:4".into());
    item.stale = Some(false);
    let value = serde_json::to_value(&item).unwrap();
    assert_eq!(
        value,
        json!({ "id": "i1", "el": "E3", "status": "open", "ref": "src/a.tsx:4", "stale": false,
                "op": "color", "prop": "fg", "to": "#000000", "from": null })
    );
    assert_eq!(parsed(value), item);
}

#[test]
fn prepare_items_numbers_resets_and_limits() {
    let mut given = comment_item("a");
    given.status = ItemStatus::Done;
    given.source_ref = Some("x:1".into());
    given.stale = Some(true);
    let ready = prepare_items(vec![given, comment_item("b")]).unwrap();
    assert_eq!(ready.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["i1", "i2"]);
    assert_eq!(ready[0].status, ItemStatus::Open);
    assert_eq!((ready[0].source_ref.clone(), ready[0].stale), (None, None));

    assert!(prepare_items(vec![]).is_err(), "an empty round is refused");
    let many = |n| (0..n).map(|i| comment_item(&format!("c{i}"))).collect::<Vec<_>>();
    assert_eq!(prepare_items(many(50)).unwrap().len(), 50);
    assert!(prepare_items(many(51)).is_err());

    let mut a = comment_item("a");
    let mut b = comment_item("b");
    a.id = "same".into();
    b.id = "same".into();
    assert!(prepare_items(vec![a, b]).is_err(), "ids must be unique");
}

#[test]
fn the_target_is_checked() {
    assert!(validate_target(&target()).is_ok());
    let mut t = target();
    t.window.width = 0;
    assert!(validate_target(&t).is_err());
    let mut t = target();
    t.app_id = " ".into();
    assert!(validate_target(&t).is_err());
    let mut web = target();
    web.kind = TargetKind::Web;
    assert!(validate_target(&web).is_err(), "a web target needs a url");
    web.url = Some("https://example.com/app".into());
    assert!(validate_target(&web).is_ok());
    web.url = Some("file:///etc/passwd".into());
    assert!(validate_target(&web).is_err());
}

#[test]
fn images_are_limited_to_256_kb_of_base64() {
    assert!(validate_image(&"A".repeat(MAX_IMAGE_BASE64)).is_ok());
    assert!(validate_image(&"A".repeat(MAX_IMAGE_BASE64 + 1)).is_err());
    assert!(validate_image("not base64!").is_err());
}

#[test]
fn a_part_names_a_window_tab_or_emulator_piece() {
    passes(json!({ "op": "comment", "comment": "Wrong icon", "part": "tab:favicon" }));
    passes(json!({ "op": "comment", "comment": "Too tall", "part": "window:title_bar" }));
    passes(json!({ "op": "comment", "comment": "Blurry", "part": "emulator:screen" }));
    passes(json!({ "op": "comment", "comment": "No part" }));
    fails(json!({ "op": "comment", "comment": "x", "part": "tab:" }));
    fails(json!({ "op": "comment", "comment": "x", "part": "page:title" }));
    fails(json!({ "op": "comment", "comment": "x", "part": "tab:Title" }));
    fails(json!({ "op": "comment", "comment": "x", "part": "tab:a-b" }));
    fails(json!({ "op": "comment", "comment": "x", "part": format!("tab:{}", "a".repeat(33)) }));
    let item = parsed(json!({ "op": "comment", "comment": "x", "part": "tab:title" }));
    assert_eq!(serde_json::to_value(&item).unwrap()["part"], "tab:title");
    let plain = parsed(json!({ "op": "comment", "comment": "x" }));
    assert!(serde_json::to_value(&plain).unwrap().get("part").is_none());
}

#[test]
fn a_redesign_item_needs_a_comment_and_covers_the_whole_screen() {
    passes(json!({ "op": "redesign", "comment": "Make it a two column layout" }));
    fails(json!({ "op": "redesign" }));
    fails(json!({ "op": "redesign", "comment": "  " }));
    fails(json!({ "op": "redesign", "comment": "x", "el": "E1" }));
    fails(json!({ "op": "redesign", "comment": "x", "area": { "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2 } }));
    let item = parsed(json!({ "op": "redesign", "comment": "x" }));
    assert_eq!(serde_json::to_value(&item).unwrap()["op"], "redesign");
}
