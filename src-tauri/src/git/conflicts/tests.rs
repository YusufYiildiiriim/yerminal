use super::*;
use crate::git::test_support::{add_file, conflicting_branches, find_change, parent_count};
use crate::git::commit::commit_staged;
use crate::git::merge::{merge_branch, merge_message};
use crate::git::repository::repository_info;
use crate::git::status::status;
use std::fs;

#[test]
fn conflicting_merge_stops_in_the_merge_state_and_lists_the_conflicts() {
    let (dir, root, _base) = conflicting_branches();
    let outcome = merge_branch(&root, "other").expect("merge");
    assert_eq!(outcome.result, "conflicts");
    assert_eq!(outcome.conflicts, vec!["a.txt".to_owned()]);
    assert_ne!(repository_info(&root).unwrap().state, "clean");
    let changes = status(&root).unwrap();
    let conflicted = find_change(&changes, "a.txt");
    assert_eq!(conflicted.kind, "conflicted");
    assert!(!conflicted.staged && !conflicted.unstaged);
    let content = fs::read_to_string(dir.path().join("a.txt")).unwrap();
    assert!(content.contains("<<<<<<<") && content.contains(">>>>>>>"), "{content}");
    assert!(merge_message(&root).unwrap().contains("other"));
    assert!(commit_staged(&root, "too early").unwrap_err().contains("conflicts"));
}

#[test]
fn resolving_with_ours_then_committing_concludes_the_merge() {
    let (dir, root, _base) = conflicting_branches();
    merge_branch(&root, "other").unwrap();
    resolve_conflict(&root, "a.txt", "ours").expect("take ours");
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "from base\n");
    assert!(status(&root).unwrap().iter().all(|change| change.kind != "conflicted"), "conflict marker is gone once resolved");
    assert_eq!(repository_info(&root).unwrap().state, "merge in progress");

    commit_staged(&root, "Merge branch 'other'").expect("merge commit");
    assert_eq!(parent_count(&root), 2);
    assert_eq!(repository_info(&root).unwrap().state, "clean");
    assert!(status(&root).unwrap().is_empty());
}

#[test]
fn resolving_with_theirs_takes_the_other_side() {
    let (dir, root, _base) = conflicting_branches();
    merge_branch(&root, "other").unwrap();
    resolve_conflict(&root, "a.txt", "theirs").expect("take theirs");
    assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "from other\n");
}

#[test]
fn marking_a_file_resolved_refuses_while_conflict_markers_remain() {
    let (dir, root, _base) = conflicting_branches();
    merge_branch(&root, "other").unwrap();
    assert!(resolve_conflict(&root, "a.txt", "merged").unwrap_err().contains("markers"));
    add_file(dir.path(), "a.txt", "hand merged\n");
    resolve_conflict(&root, "a.txt", "merged").expect("accept edited file");
    commit_staged(&root, "Merge branch 'other'").expect("merge commit");
    assert_eq!(parent_count(&root), 2);
    assert!(resolve_conflict(&root, "a.txt", "ours").unwrap_err().contains("no merge conflict"));
}
