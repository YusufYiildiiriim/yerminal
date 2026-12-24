use super::*;
use crate::agents::permission::{Level, DEFAULT_MAX};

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

#[test]
fn invalid_entries_are_skipped_with_warnings_and_the_rest_loads() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"good\"\nname = \"Good\"\ncommand = \"good\"\n\n\
                [[agents]]\nid = \"bad\"\nname = \"Bad\"\n\n\
                [[agents]]\nid = \"\"\nname = \"Empty\"\ncommand = \"x\"\n\n\
                [[agents]]\nid = \"good2\"\nname = \"Good 2\"\ncommand = \"good2\"\n";
    let (parsed, warnings) = parse_user_profiles(user);
    assert_eq!(parsed.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["good", "good2"]);
    assert_eq!(warnings.len(), 2);
    assert!(warnings[0].contains("#1") && warnings[0].contains("bad"), "{}", warnings[0]);
    assert!(warnings[1].contains("#2"), "{}", warnings[1]);
    std::fs::write(dir.path().join("agents.toml"), user).unwrap();
    let ids: Vec<String> =
        load_agent_profiles_from(dir.path()).unwrap().into_iter().map(|p| p.id).collect();
    assert!(ids.contains(&"good".to_owned()) && ids.contains(&"good2".to_owned()));
    assert!(ids.contains(&"claude".to_owned()), "built-ins stay available");
}

#[test]
fn name_with_parentheses_is_accepted() {
    let user = "[[agents]]\nid = \"gem\"\nname = \"Gemini 4 Neon (High)\"\ncommand = \"agy\"\n";
    let (parsed, warnings) = parse_user_profiles(user);
    assert!(warnings.is_empty(), "{warnings:?}");
    assert_eq!(parsed[0].name, "Gemini 4 Neon (High)");
}

#[test]
fn syntax_error_keeps_built_ins_and_reports() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("agents.toml"), "[[agents]\nid = ").unwrap();
    let (parsed, warnings) = parse_user_profiles("[[agents]\nid = ");
    assert!(parsed.is_empty());
    assert!(warnings[0].contains("could not be parsed"));
    let ids: Vec<String> =
        load_agent_profiles_from(dir.path()).unwrap().into_iter().map(|p| p.id).collect();
    assert!(ids.contains(&"claude".to_owned()));
}

#[test]
fn many_valid_profiles_beyond_twenty_all_load() {
    let user: String = (0..30)
        .map(|i| format!("[[agents]]\nid = \"p{i}\"\nname = \"P ({i})\"\ncommand = \"c\"\n\n"))
        .collect();
    let (parsed, warnings) = parse_user_profiles(&user);
    assert_eq!(parsed.len(), 30);
    assert!(warnings.is_empty());
}

fn bundled() -> Vec<AgentProfile> {
    toml::from_str::<AgentConfig>(include_str!("../../../agents.toml")).expect("bundled agents.toml").agents
}

#[test]
fn bundled_profiles_map_each_permission_level_to_their_flags() {
    use crate::agents::permission::{args_for, Level, PermissionError};
    let strings = |flags: &[&str]| -> Result<Vec<String>, PermissionError> {
        Ok(flags.iter().map(|flag| (*flag).to_owned()).collect())
    };
    let unsupported = Err(PermissionError::Unsupported);
    let expected = [
        ("claude", strings(&["--permission-mode", "acceptEdits"]), strings(&["--permission-mode", "bypassPermissions"])),
        ("antigravity", strings(&["--mode", "accept-edits"]), strings(&["--dangerously-skip-permissions"])),
        ("codex", strings(&["--ask-for-approval", "on-request", "--sandbox", "workspace-write"]), strings(&["--dangerously-bypass-approvals-and-sandbox"])),
        ("opencode", strings(&["--standalone"]), strings(&["--standalone"])),
        ("kimi", unsupported.clone(), unsupported.clone()),
    ];
    let profiles = bundled();
    for (id, edits, full) in expected {
        let profile = profiles.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing {id}"));
        let args = profile.permission_args.clone().unwrap_or_default();
        assert_eq!(args_for(Level::Ask, &args, Level::Full, || true), Ok(vec![]), "{id} ask");
        assert_eq!(args_for(Level::Edits, &args, Level::Full, || true), edits, "{id} edits");
        assert_eq!(args_for(Level::Full, &args, Level::Full, || true), full, "{id} full");
        assert_eq!(profile.max_permission, None, "{id}: bundled profiles keep the default ceiling");
    }
}

#[test]
fn a_user_profile_without_permission_args_inherits_them_but_not_the_ceiling() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"claude\"\nname = \"Claude\"\ncommand = \"claude\"\nmax_permission = \"full\"\n\n\
                [[agents]]\nid = \"agy\"\nname = \"My agy\"\ncommand = \"agy\"\n\n\
                [[agents]]\nid = \"codex\"\nname = \"Codex\"\ncommand = \"codex\"\n\
                permission_args = { edits = [\"--mine\"] }\n\n\
                [[agents]]\nid = \"mine\"\nname = \"Mine\"\ncommand = \"mine\"\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    let find = |id: &str| profiles.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing {id}"));
    let bundled = bundled();
    let bundled_of = |id: &str| bundled.iter().find(|p| p.id == id).unwrap().permission_args.clone();
    assert_eq!(find("claude").permission_args, bundled_of("claude"));
    assert_eq!(find("claude").max_permission, Some(crate::agents::permission::Level::Full));
    // The alias `agy` inherits from the bundled `antigravity` profile.
    assert_eq!(find("agy").permission_args, bundled_of("antigravity"));
    assert_eq!(find("agy").max_permission, None);
    // Own `permission_args` are kept as they are.
    let codex = find("codex").permission_args.clone().unwrap();
    assert_eq!(codex.edits, Some(vec!["--mine".to_owned()]));
    assert_eq!(codex.full, bundled_of("codex").unwrap().full);
    assert_eq!(find("mine").permission_args, None);
}

#[test]
fn a_user_profile_with_a_bad_max_permission_is_skipped_with_a_warning() {
    let user = "[[agents]]\nid = \"bad\"\nname = \"Bad\"\ncommand = \"x\"\nmax_permission = \"root\"\n\n\
                [[agents]]\nid = \"good\"\nname = \"Good\"\ncommand = \"x\"\nmax_permission = \"ask\"\n";
    let (parsed, warnings) = parse_user_profiles(user);
    assert_eq!(parsed.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["good"]);
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("bad"), "{}", warnings[0]);
}

fn detail<'a>(details: &'a [AgentProfileDetail], id: &str) -> &'a AgentProfileDetail {
    details.iter().find(|d| d.id == id).unwrap_or_else(|| panic!("missing {id}"))
}

#[test]
fn details_of_bundled_profiles_report_flags_and_capabilities() {
    let details = details_from(&bundled(), "cfg/agents.toml");
    let claude = detail(&details, "claude");
    assert_eq!(claude.permission_args.edits, ["--permission-mode", "acceptEdits"]);
    assert_eq!(claude.permission_args.full, ["--permission-mode", "bypassPermissions"]);
    assert_eq!(claude.supported, [Level::Ask, Level::Edits, Level::Full]);
    assert!(claude.can_main && claude.can_sub);
    assert_eq!(claude.max_permission, DEFAULT_MAX);
    assert_eq!(claude.config_path, "cfg/agents.toml");
    let codex = detail(&details, "codex");
    assert_eq!(codex.permission_args.edits, ["--ask-for-approval", "on-request", "--sandbox", "workspace-write"]);
    assert_eq!(codex.permission_args.full, ["--dangerously-bypass-approvals-and-sandbox"]);
    assert_eq!(codex.supported, [Level::Ask, Level::Edits, Level::Full]);
    assert!(codex.can_sub);
    let kimi = detail(&details, "kimi");
    assert_eq!(kimi.supported, [Level::Ask]);
    assert!(kimi.can_main && !kimi.can_sub);
    assert!(details.iter().all(|d| d.max_permission == DEFAULT_MAX));
}

#[test]
fn details_reflect_a_user_max_permission_and_skip_broken_profiles() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"claude\"\nname = \"Claude\"\ncommand = \"claude\"\nmax_permission = \"full\"\n\n\
                [[agents]]\nid = \"broken\"\nname = \"Broken\"\ncommand = \"\"\n\n\
                [[agents]]\nid = \"agy\"\nname = \"My agy\"\ncommand = \"agy\"\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    let details = details_from(&profiles, "p");
    assert_eq!(detail(&details, "claude").max_permission, Level::Full);
    assert!(details.iter().all(|d| d.id != "broken"));
    assert!(details.iter().any(|d| d.id == "mine" || d.id == "codex"));
    // The alias profile inherits the Antigravity flags.
    let agy = detail(&details, "agy");
    assert_eq!(agy.permission_args.edits, ["--mode", "accept-edits"]);
    assert_eq!(agy.permission_args.full, ["--dangerously-skip-permissions"]);
    assert!(agy.can_sub);
    assert_eq!(agy.max_permission, DEFAULT_MAX);
}

#[test]
fn details_include_models_and_flag() {
    let details = details_from(&bundled(), "cfg/agents.toml");
    let claude = detail(&details, "claude");
    assert_eq!(claude.models[..4], ["opus", "sonnet", "haiku", "fable"]);
    assert_eq!(claude.model_flag.as_deref(), Some("--model"));
    let notes = claude.level_notes.clone().expect("claude has level notes");
    assert_eq!(notes.edits.as_deref(), Some("file edits auto-approved, shell commands still ask"));
    assert_eq!(notes.full.as_deref(), Some("all prompts skipped"));
    assert_eq!(notes.ask, None);
    let kimi = detail(&details, "kimi");
    assert!(kimi.models.is_empty());
    assert_eq!(kimi.model_flag, None);
    assert_eq!(kimi.level_notes, None);
    // The help panel receives camelCase keys.
    let json = serde_json::to_value(claude).expect("detail serializes");
    assert_eq!(json["modelFlag"], "--model");
    assert_eq!(json["models"], serde_json::json!(claude.models));
    assert_eq!(json["levelNotes"]["full"], "all prompts skipped");
}

#[test]
fn invalid_models_skip_profile() {
    let too_many: Vec<String> = (0..129).map(|i| format!("\"m{i}\"")).collect();
    let user = format!(
        "[[agents]]\nid = \"many\"\nname = \"Many\"\ncommand = \"x\"\nmodels = [{}]\n\n\
         [[agents]]\nid = \"empty\"\nname = \"Empty\"\ncommand = \"x\"\nmodels = [\"\"]\n\n\
         [[agents]]\nid = \"spaced\"\nname = \"Spaced\"\ncommand = \"x\"\nmodels = [\"gpt 4\"]\n\n\
         [[agents]]\nid = \"long\"\nname = \"Long\"\ncommand = \"x\"\nmodels = [\"{}\"]\n\n\
         [[agents]]\nid = \"flag\"\nname = \"Flag\"\ncommand = \"x\"\nmodel_flag = \"\"\n\n\
         [[agents]]\nid = \"good\"\nname = \"Good\"\ncommand = \"x\"\nmodels = [\"a-1\"]\nmodel_flag = \"--model\"\n",
        too_many.join(", "),
        "m".repeat(65),
    );
    let (parsed, warnings) = parse_user_profiles(&user);
    assert_eq!(parsed.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["good"]);
    assert_eq!(warnings.len(), 5, "{warnings:?}");
    assert!(warnings[0].contains("many") && warnings[0].contains("models"), "{}", warnings[0]);
    assert!(warnings[1].contains("empty"), "{}", warnings[1]);
    assert!(warnings[2].contains("spaced"), "{}", warnings[2]);
    assert!(warnings[3].contains("long"), "{}", warnings[3]);
    assert!(warnings[4].contains("flag") && warnings[4].contains("model_flag"), "{}", warnings[4]);
}

#[test]
fn user_models_override_builtin() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"claude\"\nname = \"Claude\"\ncommand = \"claude\"\nmodels = [\"mine\"]\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    let claude = profiles.iter().find(|p| p.id == "claude").unwrap();
    // The user's own list wins; the missing flag and notes still come from the bundled profile.
    assert_eq!(claude.models, ["mine"]);
    assert_eq!(claude.model_flag.as_deref(), Some("--model"));
    assert_eq!(claude.level_notes, bundled().into_iter().find(|p| p.id == "claude").unwrap().level_notes);
}

#[test]
fn inherits_models_when_empty() {
    let dir = tempfile::tempdir().unwrap();
    let user = "[[agents]]\nid = \"claude\"\nname = \"Claude\"\ncommand = \"claude\"\n\n\
                [[agents]]\nid = \"agy\"\nname = \"My agy\"\ncommand = \"agy\"\nmodels = []\n";
    fs::write(dir.path().join("agents.toml"), user).unwrap();
    let profiles = load_agent_profiles_from(dir.path()).unwrap();
    let find = |id: &str| profiles.iter().find(|p| p.id == id).unwrap_or_else(|| panic!("missing {id}"));
    let bundled = bundled();
    let bundled_of = |id: &str| bundled.iter().find(|p| p.id == id).unwrap().clone();
    // A user profile without `models` takes the bundled list, flag and notes.
    assert_eq!(find("claude").models, bundled_of("claude").models);
    assert_eq!(find("claude").model_flag, bundled_of("claude").model_flag);
    assert_eq!(find("claude").level_notes, bundled_of("claude").level_notes);
    // The alias `agy` follows `antigravity`, for models too.
    assert_eq!(find("agy").models, bundled_of("antigravity").models);
    assert_eq!(find("agy").level_notes, bundled_of("antigravity").level_notes);
    assert_eq!(find("agy").model_flag, bundled_of("antigravity").model_flag);
}

#[test]
fn limits_come_from_the_limits_table() {
    let (limits, warnings) = parse_limits("[limits]\nmax_depth = 2\nmax_live_per_parent = 3\nmax_live_total = 5\nmax_ended_per_parent = 7\nclose_cascade = false\n");
    assert_eq!(
        limits,
        crate::agents::registry::Limits {
            max_depth: 2,
            max_live_per_parent: 3,
            max_live_total: 5,
            max_ended_per_parent: 7,
            close_cascade: false
        }
    );
    assert!(warnings.is_empty());
}

#[test]
fn invalid_limits_fall_back_to_the_defaults() {
    let defaults = crate::agents::registry::Limits::default();
    assert_eq!(parse_limits("").0, defaults);
    assert_eq!(parse_limits("not toml [").0, defaults);
    let (limits, warnings) = parse_limits(
        "[limits]\nmax_depth = 0\nmax_live_per_parent = -3\nmax_live_total = \"many\"\nmax_ended_per_parent = 9\nclose_cascade = 1\n",
    );
    assert_eq!(limits, crate::agents::registry::Limits { max_ended_per_parent: 9, ..defaults });
    assert_eq!(warnings.len(), 4);
}

#[test]
fn the_bundled_file_has_the_default_limits() {
    assert_eq!(parse_limits(include_str!("../../../agents.toml")), (crate::agents::registry::Limits::default(), vec![]));
}

#[test]
fn approve_args_parse_default_to_empty_and_are_bounded() {
    let many = vec!["\"a\""; 33].join(", ");
    let user = format!(
        "[[agents]]\nid = \"with\"\nname = \"W\"\ncommand = \"x\"\napprove_args = [\"--allow\", \"tool\"]\n\n\
         [[agents]]\nid = \"without\"\nname = \"N\"\ncommand = \"x\"\n\n\
         [[agents]]\nid = \"over\"\nname = \"O\"\ncommand = \"x\"\napprove_args = [{many}]\n"
    );
    let (parsed, warnings) = parse_user_profiles(&user);
    assert_eq!(parsed.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["with", "without"]);
    assert_eq!(parsed[0].approve_args, ["--allow", "tool"]);
    assert!(parsed[1].approve_args.is_empty());
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("approve_args"), "{}", warnings[0]);
}
