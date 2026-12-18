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
fn builtin_profiles_missing_from_the_user_file_are_added_and_user_profiles_kept() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"mine\"\nname = \"Mine\"\ncommand = \"mine\"\nargs = []\n\n\
                [[agents]]\nid = \"opencode\"\nname = \"My OpenCode\"\ncommand = \"myopen\"\nargs = [\"--x\"]\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    let find = |id: &str| profiles.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing {id}"));
    // The user's own profiles are kept as they are, even when a built-in has the same id.
    assert_eq!(find("mine").command, "mine");
    assert_eq!(find("opencode").command, "myopen");
    assert_eq!(find("opencode").args, vec!["--x".to_owned()]);
    assert_eq!(profiles.iter().filter(|p| p.id == "opencode").count(), 1);
    // Built-in profiles the user lacks are added with their bundled values.
    assert_eq!(find("antigravity").command, "agy");
    assert_eq!(find("kimi").command, "kimi");
    assert_eq!(profiles.len(), 6, "mine, opencode (user) plus claude, codex, antigravity, kimi");
    // The file itself is not rewritten.
    assert_eq!(fs::read_to_string(dir.path().join("agents.toml")).unwrap(), user);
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

#[test]
fn spawn_lookup_finds_builtins_missing_from_a_claude_and_codex_only_file() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"claude\"\nname = \"Claude\"\ncommand = \"claude\"\nargs = []\n\n\
                [[agents]]\nid = \"codex\"\nname = \"Codex\"\ncommand = \"codex\"\nargs = []\n\n\
                [[agents]]\nid = \"codex-fast\"\nname = \"Codex fast\"\ncommand = \"codex\"\nargs = [\"-m\", \"x\"]\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let find = |tool: &str| find_agent_profile_in(dir.path(), tool).unwrap();
    // `agy` (the name the MCP server offers) resolves to the bundled Antigravity profile.
    let agy = find("agy").expect("agy resolves");
    assert_eq!((agy.id.as_str(), agy.command.as_str()), ("antigravity", "agy"));
    assert_eq!(find("antigravity").unwrap().command, "agy");
    assert_eq!(find("kimi").unwrap().command, "kimi");
    assert_eq!(find("opencode").unwrap().prompt_flag.as_deref(), Some("--prompt"));
    assert_eq!(find("codex-fast").unwrap().args, vec!["-m".to_owned(), "x".to_owned()]);
    assert!(find("nope").is_none());
    assert_eq!(fs::read_to_string(dir.path().join("agents.toml")).unwrap(), user);
}

#[test]
fn a_user_profile_named_like_an_alias_wins_over_the_alias() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"agy\"\nname = \"My agy\"\ncommand = \"myagy\"\nargs = []\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    assert_eq!(find_agent_profile_in(dir.path(), "agy").unwrap().unwrap().command, "myagy");
}
