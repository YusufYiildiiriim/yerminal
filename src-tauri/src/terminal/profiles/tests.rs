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

