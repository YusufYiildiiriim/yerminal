//! Checking the programs `design_open` starts, and walking a process tree.

use crate::design::launch::{host_id, tree_of, validate, LaunchSpec, LAUNCHED_PREFIX, MAX_ARGS};
use crate::design::DesignError;

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|a| (*a).to_owned()).collect()
}

#[test]
fn validate_defaults_cwd_to_the_project_and_joins_relative_folders() {
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(root.path().join("ui")).unwrap();
    let spec = validate("  app.exe ", &args(&["a b", "--x"]), None, root.path()).unwrap();
    assert_eq!(spec, LaunchSpec { command: "app.exe".into(), args: args(&["a b", "--x"]), cwd: root.path().to_path_buf() });
    let spec = validate("app.exe", &[], Some("ui"), root.path()).unwrap();
    assert_eq!(spec.cwd, root.path().join("ui"));
    let absolute = root.path().join("ui");
    let spec = validate("app.exe", &[], Some(absolute.to_str().unwrap()), root.path()).unwrap();
    assert_eq!(spec.cwd, absolute);
}

#[test]
fn validate_refuses_bad_input() {
    let root = tempfile::tempdir().unwrap();
    let many: Vec<String> = (0..=MAX_ARGS).map(|i| i.to_string()).collect();
    let cases: Vec<(&str, Vec<String>, Option<&str>)> = vec![
        ("", vec![], None),
        ("x\u{7}.exe", vec![], None),
        ("tool.bat", vec![], None),
        ("C:/x/TOOL.Cmd", vec![], None),
        ("a.exe", many, None),
        ("a.exe", args(&["a\0b"]), None),
        ("a.exe", vec![], Some("nope")),
        ("a.exe", vec![], Some("a\nb")),
    ];
    for (command, list, cwd) in cases {
        let result = validate(command, &list, cwd, root.path());
        assert!(matches!(result, Err(DesignError::BadInput(_))), "{command:?} {cwd:?}: {result:?}");
    }
}

#[test]
fn names_and_ids() {
    let spec = |c: &str| LaunchSpec { command: c.into(), args: vec![], cwd: Default::default() };
    assert_eq!(spec("C:\\apps\\My App.exe").name(), "My App");
    assert_eq!(spec("./bin/tool").name(), "tool");
    assert_eq!(spec(".hidden").name(), ".hidden");
    assert_eq!(host_id(12), format!("{LAUNCHED_PREFIX}12"));
}

#[test]
fn tree_lists_children_before_parents_and_survives_cycles() {
    let parents = [(2, 1), (3, 2), (4, 1), (9, 8), (1, 3)];
    let tree = tree_of(1, &parents);
    assert_eq!(tree.last(), Some(&1));
    assert!(!tree.contains(&9));
    let at = |pid| tree.iter().position(|p| *p == pid).unwrap();
    assert!(at(3) < at(2) && at(2) < at(1) && at(4) < at(1));
    assert_eq!(tree.len(), 4);
}
