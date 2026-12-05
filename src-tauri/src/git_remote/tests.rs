use super::*;
use std::fs;

const T: Duration = Duration::from_secs(60);

fn git(dir: &Path, args: &[&str]) -> String {
    let mut full = vec!["-c", "user.name=Yerminal Test", "-c", "user.email=test@yerminal.local", "-c", "core.autocrlf=false"];
    full.extend_from_slice(args);
    run_git(dir, &full, T).unwrap_or_else(|error| panic!("git {args:?} failed: {error}"))
}

/// A bare "remote", one clone that has pushed `main`, and a second clone of the same remote.
fn remote_with_two_clones() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
    let root = tempfile::tempdir().expect("temp dir");
    let remote = root.path().join("remote.git");
    let first = root.path().join("first");
    let second = root.path().join("second");
    fs::create_dir_all(&remote).unwrap();
    fs::create_dir_all(&first).unwrap();
    git(&remote, &["init", "--bare", "-b", "main"]);
    git(&first, &["init", "-b", "main"]);
    // `pull` runs plain `git`, which needs a committer identity for the merge commit (CI runners have none).
    git(&first, &["config", "user.name", "Yerminal Test"]);
    git(&first, &["config", "user.email", "test@yerminal.local"]);
    fs::write(first.join("a.txt"), "one\n").unwrap();
    git(&first, &["add", "."]);
    git(&first, &["commit", "-m", "first"]);
    git(&first, &["remote", "add", "origin", remote.to_str().unwrap()]);
    (root, first, second)
}

#[test]
fn publishing_sets_the_upstream_and_pushes() {
    let (_root, first, _) = remote_with_two_clones();
    let path = first.to_string_lossy().into_owned();
    let before = remote_state(&path).unwrap();
    assert_eq!(before.branch.as_deref(), Some("main"));
    assert!(before.upstream.is_none());
    assert!(before.has_remote);

    push(&path).expect("publish branch");
    let after = remote_state(&path).unwrap();
    assert_eq!(after.upstream.as_deref(), Some("origin/main"));
    assert_eq!((after.ahead, after.behind), (0, 0));
}

#[test]
fn fetch_reports_behind_and_pull_fast_forwards() {
    let (root, first, second) = remote_with_two_clones();
    let first_path = first.to_string_lossy().into_owned();
    push(&first_path).unwrap();
    let remote = root.path().join("remote.git");
    git(root.path(), &["clone", remote.to_str().unwrap(), second.to_str().unwrap()]);
    fs::write(second.join("b.txt"), "two\n").unwrap();
    git(&second, &["add", "."]);
    git(&second, &["commit", "-m", "second"]);
    git(&second, &["push"]);

    fetch(&first_path).expect("fetch");
    let state = remote_state(&first_path).unwrap();
    assert_eq!((state.ahead, state.behind), (0, 1));

    pull(&first_path).expect("pull");
    assert!(first.join("b.txt").exists());
    let state = remote_state(&first_path).unwrap();
    assert_eq!((state.ahead, state.behind), (0, 0));
}

#[test]
fn push_sends_local_commits_and_pull_requires_an_upstream() {
    let (_root, first, _) = remote_with_two_clones();
    let path = first.to_string_lossy().into_owned();
    let error = pull(&path).unwrap_err();
    assert!(error.contains("no upstream"), "{error}");
    push(&path).unwrap();

    fs::write(first.join("c.txt"), "three\n").unwrap();
    git(&first, &["add", "."]);
    git(&first, &["commit", "-m", "third"]);
    assert_eq!(remote_state(&path).unwrap().ahead, 1);
    push(&path).expect("push");
    assert_eq!(remote_state(&path).unwrap().ahead, 0);
}

#[test]
fn pull_with_diverged_conflicting_history_stops_in_a_merge_state() {
    let (root, first, second) = remote_with_two_clones();
    let first_path = first.to_string_lossy().into_owned();
    push(&first_path).unwrap();
    let remote = root.path().join("remote.git");
    git(root.path(), &["clone", remote.to_str().unwrap(), second.to_str().unwrap()]);
    fs::write(second.join("a.txt"), "remote change\n").unwrap();
    git(&second, &["commit", "-am", "remote edit"]);
    git(&second, &["push"]);
    fs::write(first.join("a.txt"), "local change\n").unwrap();
    git(&first, &["commit", "-am", "local edit"]);

    let message = pull(&first_path).expect("pull reports conflicts instead of failing");
    assert!(message.contains("merge conflicts"), "{message}");
    assert_eq!(open_repository(&first_path).unwrap().state(), RepositoryState::Merge);
}

#[test]
fn fetch_without_a_remote_is_a_clear_error() {
    let dir = tempfile::tempdir().unwrap();
    git(dir.path(), &["init", "-b", "main"]);
    let error = fetch(&dir.path().to_string_lossy()).unwrap_err();
    assert!(error.contains("no remote"), "{error}");
}

/// A local repository with one commit on `main` and no remote.
fn repo_without_remote() -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("temp dir");
    git(dir.path(), &["init", "-b", "main"]);
    fs::write(dir.path().join("a.txt"), "one\n").unwrap();
    git(dir.path(), &["add", "."]);
    git(dir.path(), &["commit", "-m", "first"]);
    dir
}

#[test]
fn publishing_without_a_remote_adds_it_and_sets_the_upstream() {
    let dir = repo_without_remote();
    let remote_root = tempfile::tempdir().unwrap();
    let remote = remote_root.path().join("remote.git");
    fs::create_dir_all(&remote).unwrap();
    git(&remote, &["init", "--bare", "-b", "main"]);
    let path = dir.path().to_string_lossy().into_owned();
    assert!(!remote_state(&path).unwrap().has_remote);

    publish_new_remote(&path, "origin", remote.to_str().unwrap()).expect("publish");
    let state = remote_state(&path).unwrap();
    assert!(state.has_remote);
    assert_eq!(state.upstream.as_deref(), Some("origin/main"));
    assert_eq!((state.ahead, state.behind), (0, 0));
}

#[test]
fn publishing_rejects_urls_that_are_not_https_ssh_or_scp_style_and_adds_nothing() {
    let dir = repo_without_remote();
    let path = dir.path().to_string_lossy().into_owned();
    let rejected = [
        "",
        "   ",
        "not a url",
        "ftp://example.com/repo.git",
        "https://",
        "https://example.com/with space.git",
        "--upload-pack=touch x",
        "-oProxyCommand=calc",
        "ssh://-oProxyCommand=calc/repo.git",
        "git@-host:repo.git",
    ];
    for url in rejected {
        let error = add_remote_and_publish(&path, "origin", url).unwrap_err();
        assert!(!error.is_empty(), "{url:?} must be rejected");
    }
    assert!(!remote_state(&path).unwrap().has_remote);
}

#[test]
fn remote_urls_in_https_ssh_and_scp_form_are_accepted() {
    for url in [
        "https://github.com/owner/repo.git",
        "https://gitlab.example.com:8443/group/sub/repo",
        "ssh://git@github.com/owner/repo.git",
        "ssh://git@example.com:2222/owner/repo.git",
        "git@github.com:owner/repo.git",
    ] {
        assert!(validate_remote_url(url).is_ok(), "{url} must be accepted");
    }
}

#[test]
fn publishing_rejects_a_remote_name_that_is_not_a_plain_name() {
    let dir = repo_without_remote();
    let path = dir.path().to_string_lossy().into_owned();
    for name in ["", "-x", "--all", "a b", "origin/x", "a..b"] {
        let error = add_remote_and_publish(&path, name, "https://github.com/owner/repo.git").unwrap_err();
        assert!(!error.is_empty(), "{name:?} must be rejected");
    }
    assert!(!remote_state(&path).unwrap().has_remote);
}

#[test]
fn publishing_on_a_detached_head_is_rejected_before_adding_a_remote() {
    let dir = repo_without_remote();
    let path = dir.path().to_string_lossy().into_owned();
    git(dir.path(), &["checkout", "--detach"]);
    let error = add_remote_and_publish(&path, "origin", "https://github.com/owner/repo.git").unwrap_err();
    assert!(error.contains("Check out a branch"), "{error}");
    assert!(!remote_state(&path).unwrap().has_remote);
}

#[test]
fn a_failed_push_keeps_the_remote_that_was_added() {
    let dir = repo_without_remote();
    let path = dir.path().to_string_lossy().into_owned();
    // Port 1 refuses connections at once, so the push fails without network access.
    let error = add_remote_and_publish(&path, "origin", "https://127.0.0.1:1/none.git").unwrap_err();
    assert!(error.contains("was added"), "{error}");
    let state = remote_state(&path).unwrap();
    assert!(state.has_remote, "the remote stays configured for the next Publish");
    assert!(state.upstream.is_none());
}

/// Records every `gh` call. `repo create` behaves like `gh repo create --remote origin`: it adds `origin` and nothing else.
fn fake_gh_creating<'a>(local: &'a Path, remote_url: &'a str, calls: &'a std::cell::RefCell<Vec<Vec<String>>>) -> impl Fn(&[&str]) -> Result<String, String> + 'a {
    move |args: &[&str]| {
        calls.borrow_mut().push(args.iter().map(|arg| arg.to_string()).collect());
        if args.first() == Some(&"repo") {
            git(local, &["remote", "add", "origin", remote_url]);
            Ok(String::new())
        } else {
            Err(format!("unexpected gh call {args:?}"))
        }
    }
}

#[test]
fn github_repo_names_must_be_plain_names() {
    for ok in ["yerminal", "my-repo", "my.repo_2"] {
        assert!(validate_repo_name(ok).is_ok(), "{ok} must be accepted");
    }
    for bad in ["", "  ", "a b", "owner/repo", "-x", ".", "..", "naïve", "x\ty"] {
        assert!(validate_repo_name(bad).is_err(), "{bad:?} must be rejected");
    }
}

#[test]
fn creating_a_private_github_repo_runs_gh_with_argv_then_publishes_to_origin() {
    let (root, local, _) = remote_with_two_clones();
    let bare = root.path().join("remote.git");
    let bare_url = bare.to_str().unwrap().to_owned();
    // The local clone has no remote of its own here: the fake gh adds `origin` the way gh does.
    git(&local, &["remote", "remove", "origin"]);
    let path = local.to_string_lossy().into_owned();
    let calls = std::cell::RefCell::new(Vec::new());
    let gh = fake_gh_creating(&local, &bare_url, &calls);

    create_github_repo_with(&path, "my-repo", false, &gh).expect("create and publish");

    let calls = calls.borrow();
    assert_eq!(calls.len(), 1, "gh is called once: {calls:?}");
    let call = &calls[0];
    assert_eq!(&call[..3], ["repo", "create", "my-repo"]);
    assert_eq!(call[3], "--private");
    assert_eq!(call[4], "--source");
    assert!(Path::new(&call[5]).canonicalize().unwrap() == local.canonicalize().unwrap());
    assert_eq!(&call[6..], ["--remote", "origin"]);
    let state = remote_state(&path).unwrap();
    assert_eq!(state.upstream.as_deref(), Some("origin/main"));
}

#[test]
fn creating_a_public_github_repo_passes_public() {
    let (root, local, _) = remote_with_two_clones();
    let bare_url = root.path().join("remote.git").to_str().unwrap().to_owned();
    git(&local, &["remote", "remove", "origin"]);
    let path = local.to_string_lossy().into_owned();
    let calls = std::cell::RefCell::new(Vec::new());
    let gh = fake_gh_creating(&local, &bare_url, &calls);
    create_github_repo_with(&path, "my-repo", true, &gh).expect("create public");
    assert_eq!(calls.borrow()[0][3], "--public");
}

#[test]
fn a_gh_failure_is_reported_and_nothing_is_published() {
    let (_root, local, _) = remote_with_two_clones();
    git(&local, &["remote", "remove", "origin"]);
    let path = local.to_string_lossy().into_owned();
    let gh = |_: &[&str]| -> Result<String, String> { Err("Name already exists on this account".to_owned()) };
    let error = create_github_repo_with(&path, "my-repo", false, &gh).unwrap_err();
    assert!(error.contains("already exists"), "{error}");
    assert!(!remote_state(&path).unwrap().has_remote);
}

#[test]
fn a_push_failure_after_creating_the_repo_says_what_succeeded() {
    let (_root, local, _) = remote_with_two_clones();
    git(&local, &["remote", "remove", "origin"]);
    let path = local.to_string_lossy().into_owned();
    let calls = std::cell::RefCell::new(Vec::new());
    // Port 1 refuses connections at once, so the push fails without network access.
    let gh = fake_gh_creating(&local, "https://127.0.0.1:1/none.git", &calls);
    let error = create_github_repo_with(&path, "my-repo", false, &gh).unwrap_err();
    assert!(error.contains("created on GitHub"), "{error}");
    assert!(error.contains("publishing failed"), "{error}");
    let state = remote_state(&path).unwrap();
    assert!(state.has_remote, "origin stays configured so the next Publish can retry");
    assert!(state.upstream.is_none());
}

#[test]
fn creating_a_github_repo_is_refused_before_gh_runs_when_a_remote_exists_or_the_name_is_bad() {
    let (_root, first, _) = remote_with_two_clones();
    let path = first.to_string_lossy().into_owned();
    let never = |_: &[&str]| -> Result<String, String> { panic!("gh must not run") };
    let error = create_github_repo_with(&path, "my-repo", false, &never).unwrap_err();
    assert!(error.contains("already has a remote"), "{error}");

    let dir = repo_without_remote();
    let path = dir.path().to_string_lossy().into_owned();
    let error = create_github_repo_with(&path, "-x", false, &never).unwrap_err();
    assert!(!error.is_empty());
    git(dir.path(), &["checkout", "--detach"]);
    let error = create_github_repo_with(&path, "my-repo", false, &never).unwrap_err();
    assert!(error.contains("Check out a branch"), "{error}");
}

#[test]
fn github_status_reports_a_missing_cli_a_signed_out_user_and_the_login() {
    let missing = |_: &[&str]| -> Result<String, String> { Err(GH_NOT_INSTALLED.to_owned()) };
    let status = github_status_with(&missing);
    assert!(!status.installed && !status.logged_in && status.login.is_none());

    let signed_out = |_: &[&str]| -> Result<String, String> { Err("You are not logged into any GitHub hosts".to_owned()) };
    let status = github_status_with(&signed_out);
    assert!(status.installed && !status.logged_in && status.login.is_none());

    let signed_in = |args: &[&str]| -> Result<String, String> {
        Ok(if args.contains(&"api") { "octocat\n".to_owned() } else { String::new() })
    };
    let status = github_status_with(&signed_in);
    assert!(status.installed && status.logged_in);
    assert_eq!(status.login.as_deref(), Some("octocat"));
}
