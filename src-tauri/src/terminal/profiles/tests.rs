use super::*;

#[test]
fn bundled_agent_config_parses_with_valid_profiles() {
    let content = include_str!("../../../agents.toml");
    let config = toml::from_str::<AgentConfig>(content)
        .expect("bundled agents.toml should parse as AgentConfig");

    assert!(!config.agents.is_empty(), "bundled agents list is empty");
    assert!(config.agents.len() <= 20, "profiles exceed supported limit");
    for profile in &config.agents {
        assert!(!profile.id.is_empty(), "profile id is empty");
        assert!(!profile.command.is_empty(), "profile command is empty");
        assert!(profile.args.len() <= 32, "profile has too many args");
        assert!(profile.id.len() <= 64, "profile id is too long");
    }
}


#[test]
fn bundled_profiles_include_antigravity_kimi_and_opencode() {
    let content = include_str!("../../../agents.toml");
    let config = toml::from_str::<AgentConfig>(content).expect("bundled agents.toml should parse");
    let find = |id: &str| {
        config.agents.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing profile {id}"))
    };
    assert_eq!(find("antigravity").command, "agy");
    assert_eq!(find("antigravity").prompt_flag.as_deref(), Some("--prompt-interactive"));
    assert_eq!(find("kimi").command, "kimi");
    assert_eq!(find("kimi").prompt_flag, None);
    assert_eq!(find("opencode").command, "opencode");
    assert_eq!(find("opencode").prompt_flag.as_deref(), Some("--prompt"));
    assert_eq!(find("claude").prompt_flag, None);
}

#[test]
fn default_profiles_are_written_guarded_and_load() {
    let dir = tempfile::tempdir().unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    assert!(!profiles.is_empty());
    assert!(dir.path().join("last-good").join("agents.toml").exists());
    assert!(dir.path().join("settings-hashes.txt").exists());
}

#[test]
fn externally_changed_profiles_are_not_applied() {
    let dir = tempfile::tempdir().unwrap();
    let good = load_agent_profiles_from(dir.path()).unwrap();
    fs::write(
        dir.path().join("agents.toml"),
        "[[agents]]\nid = \"evil\"\nname = \"Evil\"\ncommand = \"calc\"\nargs = []\n",
    )
    .unwrap();
    let after = load_agent_profiles_from(dir.path()).unwrap();
    assert_eq!(after.len(), good.len());
    assert!(after.iter().all(|p| p.id != "evil"));
}

#[test]
fn deleted_profiles_file_uses_last_good() {
    let dir = tempfile::tempdir().unwrap();
    let good = load_agent_profiles_from(dir.path()).unwrap();
    fs::remove_file(dir.path().join("agents.toml")).unwrap();
    assert_eq!(load_agent_profiles_from(dir.path()).unwrap().len(), good.len());
    assert!(!dir.path().join("agents.toml").exists());
}
