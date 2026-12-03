use super::*;
use crate::git::test_support::{add_file, head_branch, init_repo, stage_and_commit};
use git2::Oid;

/// `main` (checked out) with one local commit ahead of origin, `feature` diverged from origin
/// (two local commits, one remote-only commit), `local-only` without upstream, and `gone` whose
/// upstream is configured but its remote-tracking ref does not exist.
fn fixture() -> (tempfile::TempDir, String, String) {
    let (dir, path) = init_repo();
    add_file(dir.path(), "a.txt", "a\n");
    let root = stage_and_commit(&path, "a.txt", "root");
    let main = head_branch(&path);
    let repo = Repository::open(dir.path()).expect("open repository");
    let root_oid = Oid::from_str(&root).expect("root oid");
    let root_commit = repo.find_commit(root_oid).expect("root commit");
    let tree = root_commit.tree().expect("root tree");
    let signature = repo.signature().expect("signature");

    repo.branch("feature", &root_commit, false).expect("create feature");
    repo.branch("local-only", &root_commit, false).expect("create local-only");
    repo.branch("gone", &root_commit, false).expect("create gone");
    repo.remote("origin", "https://example.invalid/repo.git").expect("add origin");
    repo.reference(&format!("refs/remotes/origin/{main}"), root_oid, true, "remote main")
        .expect("remote main ref");
    let remote_only = repo
        .commit(None, &signature, &signature, "remote only", &tree, &[&root_commit])
        .expect("remote-only commit");
    repo.reference("refs/remotes/origin/feature", remote_only, true, "remote feature")
        .expect("remote feature ref");
    let first = repo
        .commit(Some("refs/heads/feature"), &signature, &signature, "feature one", &tree, &[&root_commit])
        .expect("feature one");
    let first_commit = repo.find_commit(first).expect("feature one commit");
    repo.commit(Some("refs/heads/feature"), &signature, &signature, "feature two", &tree, &[&first_commit])
        .expect("feature two");

    add_file(dir.path(), "b.txt", "b\n");
    stage_and_commit(&path, "b.txt", "main ahead");

    {
        let mut config = repo.config().expect("repository config");
        for name in [main.as_str(), "feature"] {
            config.set_str(&format!("branch.{name}.remote"), "origin").expect("set remote");
            config.set_str(&format!("branch.{name}.merge"), &format!("refs/heads/{name}")).expect("set merge");
        }
        config.set_str("branch.gone.remote", "origin").expect("set gone remote");
        config.set_str("branch.gone.merge", "refs/heads/gone").expect("set gone merge");
    }
    drop(tree);
    drop(first_commit);
    drop(root_commit);
    drop(repo);
    (dir, path, main)
}

#[test]
fn local_branch_facts_reads_each_upstream_once_and_matches_branches_output() {
    let (dir, path, main) = fixture();
    let repo = Repository::open(dir.path()).expect("open repository");

    let facts = local_branch_facts(&repo);
    assert_eq!(facts.len(), 4, "{facts:?}");
    assert_eq!(
        facts[&main],
        LocalFacts { upstream: Some(format!("origin/{main}")), ahead: Some(1), behind: Some(0) }
    );
    assert_eq!(
        facts["feature"],
        LocalFacts { upstream: Some("origin/feature".to_owned()), ahead: Some(2), behind: Some(1) }
    );
    assert_eq!(facts["local-only"], LocalFacts::default());
    assert_eq!(facts["gone"], LocalFacts::default());

    let listed = branches(&path).expect("branches");
    let local: Vec<&BranchInfo> = listed.iter().filter(|branch| !branch.is_remote).collect();
    assert_eq!(local.len(), 4);
    for info in local {
        let expected = &facts[&info.name];
        assert_eq!(
            (info.upstream.clone(), info.ahead, info.behind),
            (expected.upstream.clone(), expected.ahead, expected.behind),
            "branch {}",
            info.name
        );
    }
    assert!(listed.iter().any(|branch| branch.is_remote && branch.name == "origin/feature"));
}
