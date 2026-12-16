use super::fake::FakeHost;
use crate::design::{find_root, index_file, normalize, project_key, resolve_project, rounds_file};

#[test]
fn a_subfolder_resolves_to_the_git_root() {
    let host = FakeHost::new();
    let root = host.project("app");
    let sub = root.join("src").join("deep");
    std::fs::create_dir_all(&sub).unwrap();
    assert_eq!(find_root(&sub), root);
    assert_eq!(project_key(&sub), project_key(&root));
    let project = resolve_project(sub.to_str().unwrap()).unwrap();
    assert_eq!(project.root, root);
    assert_eq!(project.key, project_key(&root));
}

#[test]
fn without_git_the_path_itself_is_the_project() {
    let host = FakeHost::new();
    let plain = host.data().join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    // The temp folder may sit under a repository on some machines; only check the key rule.
    let key = project_key(&plain);
    assert_eq!(key.len(), 16);
    assert!(key.bytes().all(|b| b.is_ascii_hexdigit()));
}

#[test]
fn different_projects_get_different_keys() {
    let host = FakeHost::new();
    assert_ne!(project_key(host.project("one")), project_key(host.project("two")));
}

#[cfg(windows)]
#[test]
fn case_and_separators_do_not_change_the_key() {
    let host = FakeHost::new();
    let root = host.project("MixedCase");
    let text = root.to_str().unwrap().to_owned();
    let upper = text.to_uppercase();
    let slashes = text.replace('\\', "/");
    assert_eq!(project_key(&text), project_key(&upper));
    assert_eq!(project_key(&text), project_key(&slashes));
    assert_eq!(project_key(&text), project_key(format!("{text}\\")));
    assert_eq!(normalize(std::path::Path::new(r"C:\Dev\App\")), "c:/dev/app");
}

#[test]
fn relative_and_empty_projects_are_refused() {
    assert!(resolve_project("").is_err());
    assert!(resolve_project("src/app").is_err());
    assert!(resolve_project("bad\npath").is_err());
}

#[test]
fn files_live_under_the_key() {
    let dir = std::path::Path::new("data");
    assert_eq!(rounds_file(dir, "abc"), dir.join("design").join("abc").join("rounds.json"));
    assert_eq!(index_file(dir, "abc"), dir.join("ui-index").join("abc.json"));
}
