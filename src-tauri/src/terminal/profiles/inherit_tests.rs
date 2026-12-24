//! Inheritance from the bundled profiles.

use std::fs;

use super::{load_agent_profiles_from, AgentProfile};

fn load(user: &str) -> Vec<AgentProfile> {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    load_agent_profiles_from(dir.path()).unwrap()
}

fn entry(id: &str, command: &str, extra: &str) -> String {
    format!("[[agents]]\nid = \"{id}\"\nname = \"N\"\ncommand = \"{command}\"\n{extra}\n\n")
}

fn find<'a>(profiles: &'a [AgentProfile], id: &str) -> &'a AgentProfile {
    profiles.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing {id}"))
}

#[test]
fn a_profile_matched_by_command_inherits_everything_but_models_and_the_ceiling() {
    let profiles = load(&entry("fast", "agy", "args = [\"--model\", \"X\", \"-i\"]"));
    let fast = find(&profiles, "fast");
    let bundled = find(&profiles, "antigravity");
    assert_eq!(fast.args, ["--model", "X"]);
    assert_eq!(fast.prompt_flag.as_deref(), Some("-i"));
    assert_eq!(fast.permission_args, bundled.permission_args);
    assert_eq!(fast.permission_env, bundled.permission_env);
    assert_eq!(fast.model_flag, bundled.model_flag);
    assert_eq!(fast.level_notes, bundled.level_notes);
    assert_eq!(fast.approve_args, bundled.approve_args);
    assert!(fast.models.is_empty());
    assert_eq!(fast.max_permission, None);
}

#[test]
fn a_trailing_bundled_or_long_prompt_flag_becomes_the_prompt_flag() {
    let user = entry("a", "agy", "args = [\"--prompt-interactive\"]")
        + &entry("o", "opencode", "args = [\"--prompt\"]")
        + &entry("own", "agy", "args = [\"-i\"]\nprompt_flag = \"-p\"")
        + &entry("plain", "agy", "")
        + &entry("other", "tool", "args = [\"-i\"]");
    let profiles = load(&user);
    for (id, flag) in [("a", "--prompt-interactive"), ("o", "--prompt"), ("own", "-p"), ("plain", "--prompt-interactive")] {
        assert_eq!(find(&profiles, id).prompt_flag.as_deref(), Some(flag), "{id}");
        assert!(find(&profiles, id).args.is_empty(), "{id}");
    }
    assert_eq!(find(&profiles, "other").args, ["-i"]);
    assert_eq!(find(&profiles, "other").prompt_flag, None);
}

#[test]
fn written_values_are_kept_level_by_level() {
    let user = entry("opencode", "opencode", "permission_args = { edits = [] }")
        + &entry("env", "opencode", "permission_env = { full = {} }\nmodel_args = []")
        + &entry("claude", "claude", "approve_args = []")
        + &entry("subcommand", "opencode", "args = [\"mini\", \"--model\", \"m\"]");
    let profiles = load(&user);
    let own = find(&profiles, "opencode");
    let args = own.permission_args.clone().unwrap();
    assert_eq!(args.edits, Some(vec![]));
    assert!(args.full.is_some_and(|full| !full.is_empty()));
    assert!(own.permission_env.edits.is_empty());
    assert!(!own.permission_env.full.is_empty());
    assert_eq!(own.model_args, ["mini"]);
    let env = find(&profiles, "env");
    assert!(env.permission_env.full.is_empty());
    assert!(!env.permission_env.edits.is_empty());
    assert!(env.model_args.is_empty());
    assert!(find(&profiles, "claude").approve_args.is_empty());
    assert!(find(&profiles, "subcommand").model_args.is_empty());
}

#[test]
fn bundled_data_loads_whole_and_a_model_list_may_hold_51_entries() {
    let text = include_str!("../../../agents.toml");
    let (parsed, warnings) = super::parse_user_profiles(text);
    assert_eq!((parsed.len(), warnings.len()), (5, 0), "{warnings:?}");
    let bundled = load("");
    let opencode = find(&bundled, "opencode");
    assert_eq!(opencode.model_args, ["mini"]);
    assert!(opencode.models.iter().all(|m| m.starts_with("opencode/") || m.starts_with("opencode-go/")));
    assert_eq!(find(&bundled, "antigravity").approve_args[0], "--settings");

    let models = |count: usize| {
        let names: Vec<String> = (0..count).map(|i| format!("\"made-up-{i}\"")).collect();
        entry("many", "tool", &format!("models = [{}]", names.join(", ")))
    };
    assert_eq!(find(&load(&models(51)), "many").models.len(), 51);
    assert!(load(&models(129)).iter().all(|p| p.id != "many"));
}
