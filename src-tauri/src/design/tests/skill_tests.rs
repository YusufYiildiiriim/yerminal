use super::fake::FakeHost;
use crate::design::skill::*;
use crate::design::DesignError;

const KEY: &str = "0123456789abcdef";

fn text_skill(text: &str) -> Skill {
    Skill { name: "Brand".into(), path: None, text: Some(text.into()) }
}

fn path_skill(path: &std::path::Path) -> Skill {
    Skill { name: "Guide".into(), path: Some(path.to_string_lossy().into_owned()), text: None }
}

#[test]
fn set_get_and_clear_a_text_skill() {
    let host = FakeHost::new();
    assert_eq!(get_skill(&host.data(), KEY).unwrap(), None);
    set_skill(&host.data(), KEY, text_skill("Use 8px spacing.")).unwrap();
    assert_eq!(get_skill(&host.data(), KEY).unwrap(), Some(text_skill("Use 8px spacing.")));
    let loaded = load_skill(&host.data(), KEY).unwrap().unwrap();
    assert_eq!((loaded.name.as_str(), loaded.content.as_str()), ("Brand", "Use 8px spacing."));
    assert!(clear_skill(&host.data(), KEY).unwrap());
    assert!(!clear_skill(&host.data(), KEY).unwrap());
    assert_eq!(load_skill(&host.data(), KEY).unwrap(), None);
}

#[test]
fn setting_again_replaces_the_skill() {
    let host = FakeHost::new();
    set_skill(&host.data(), KEY, text_skill("one")).unwrap();
    set_skill(&host.data(), KEY, text_skill("two")).unwrap();
    assert_eq!(load_skill(&host.data(), KEY).unwrap().unwrap().content, "two");
}

#[test]
fn a_path_skill_is_read_at_get_time() {
    let host = FakeHost::new();
    let file = host.project("p").join("design.md");
    std::fs::write(&file, "first").unwrap();
    set_skill(&host.data(), KEY, path_skill(&file)).unwrap();
    assert_eq!(load_skill(&host.data(), KEY).unwrap().unwrap().content, "first");
    std::fs::write(&file, "second").unwrap();
    assert_eq!(load_skill(&host.data(), KEY).unwrap().unwrap().content, "second");
    std::fs::remove_file(&file).unwrap();
    assert!(matches!(load_skill(&host.data(), KEY), Err(DesignError::NotFound(_))));
}

#[test]
fn text_over_64_kb_is_refused_on_set() {
    let host = FakeHost::new();
    let exact = "a".repeat(MAX_SKILL_BYTES);
    set_skill(&host.data(), KEY, text_skill(&exact)).unwrap();
    let over = "a".repeat(MAX_SKILL_BYTES + 1);
    let error = set_skill(&host.data(), KEY, text_skill(&over)).unwrap_err();
    assert!(matches!(&error, DesignError::BadInput(m) if m.contains("64 KB")), "{error}");
}

#[test]
fn a_file_over_64_kb_is_refused_at_get_time() {
    let host = FakeHost::new();
    let file = host.project("p").join("big.md");
    std::fs::write(&file, "a".repeat(MAX_SKILL_BYTES + 1)).unwrap();
    set_skill(&host.data(), KEY, path_skill(&file)).unwrap();
    let error = load_skill(&host.data(), KEY).unwrap_err();
    assert!(matches!(&error, DesignError::BadInput(m) if m.contains("over 64 KB")), "{error}");
}

#[test]
fn exactly_one_of_path_and_text_and_a_name() {
    let host = FakeHost::new();
    let both = Skill { name: "x".into(), path: Some("C:/a.md".into()), text: Some("t".into()) };
    let neither = Skill { name: "x".into(), path: None, text: None };
    let unnamed = Skill { name: "  ".into(), path: None, text: Some("t".into()) };
    for skill in [both, neither, unnamed, text_skill("  ")] {
        assert!(matches!(set_skill(&host.data(), KEY, skill), Err(DesignError::BadInput(_))));
    }
    assert_eq!(get_skill(&host.data(), KEY).unwrap(), None);
}

#[test]
fn skills_are_per_project() {
    let host = FakeHost::new();
    set_skill(&host.data(), KEY, text_skill("a")).unwrap();
    assert_eq!(get_skill(&host.data(), "fedcba9876543210").unwrap(), None);
}
