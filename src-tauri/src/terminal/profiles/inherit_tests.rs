//! Inheritance from the bundled profiles.

use std::fs;

use super::{details_from, load_agent_profiles_from, parse_user_profiles, AgentProfile, AgentProfileDetail};
use crate::agents::permission::{Level, AUTO_AS_EDITS_NOTE};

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
fn bundled_profiles_offer_auto_and_say_when_it_runs_as_edits() {
    let details = details_from(&load(""), "p");
    let detail = |id: &str| -> &AgentProfileDetail { details.iter().find(|d| d.id == id).unwrap() };
    for (id, flags) in [
        ("claude", vec!["--permission-mode", "auto"]),
        ("codex", vec!["--approve-for-me"]),
        ("antigravity", vec!["--mode", "auto"]),
    ] {
        assert_eq!(detail(id).permission_args.auto, flags, "{id}");
        assert!(detail(id).supported.contains(&Level::Auto), "{id}");
        let note = detail(id).level_notes.clone().unwrap().auto.unwrap();
        assert_ne!(note, AUTO_AS_EDITS_NOTE, "{id}");
    }
    let opencode = detail("opencode");
    assert_eq!(opencode.permission_args.auto, opencode.permission_args.edits);
    assert_eq!(opencode.level_notes.clone().unwrap().auto.as_deref(), Some(AUTO_AS_EDITS_NOTE));
    assert!(!detail("kimi").supported.contains(&Level::Auto));
    assert_eq!(detail("kimi").level_notes, None);
}

#[test]
fn files_written_before_auto_still_parse_and_take_it_from_the_bundled_profile() {
    let old = "permission_args = { edits = [\"--mine\"], full = [\"--all\"] }\n\
               level_notes = { edits = \"e\", full = \"f\" }\nmax_permission = \"full\"";
    let user = entry("claude", "claude", old) + &entry("own", "tool", old);
    let (parsed, warnings) = parse_user_profiles(&user);
    assert_eq!((parsed.len(), warnings.len()), (2, 0), "{warnings:?}");
    let profiles = load(&user);
    let claude = find(&profiles, "claude").permission_args.clone().unwrap();
    assert_eq!(claude.edits, Some(vec!["--mine".to_owned()]));
    assert_eq!(claude.auto, Some(vec!["--permission-mode".to_owned(), "auto".to_owned()]));
    // A tool without a bundled profile runs `auto` as its `edits`.
    let own = find(&profiles, "own").permission_args.clone().unwrap();
    assert_eq!(own.auto, None);
    assert_eq!(own.flags(Level::Auto), Some(&vec!["--mine".to_owned()]));
}

#[test]
fn an_own_auto_level_is_kept_with_its_environment() {
    let own = "permission_args = { auto = [\"--mine\"] }\npermission_env = { auto = { A = \"1\" } }";
    let profiles = load(&entry("opencode", "opencode", own));
    let opencode = find(&profiles, "opencode");
    assert_eq!(opencode.permission_args.clone().unwrap().auto, Some(vec!["--mine".to_owned()]));
    assert_eq!(opencode.permission_env.auto["A"], "1");
    assert!(!opencode.permission_env.edits.is_empty());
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
