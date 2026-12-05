use super::*;

struct Fixture {
    _dir: tempfile::TempDir,
    roots: UsageRoots,
    now: DateTime<Utc>,
    /// Every synthetic log line written, used to prove the privacy test is not vacuous.
    raw: String,
}

fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path();
    let now = Utc::now();
    let mut raw = String::new();
    let codex_file = home.join(".codex/sessions/2026/11/20/rollout-1.jsonl");
    let codex_lines = [
        codex_session_meta(),
        codex_line(now - Duration::days(2), 1000),
        codex_line(now, 1200),
        codex_rate_line(now, 20.0),
        codex_line(now, 1500),
    ];
    for line in &codex_lines {
        append(&codex_file, &format!("{line}\n"));
        raw.push_str(line);
    }
    let claude_file = home.join(".claude/projects/project-x/session.jsonl");
    let claude_lines = [
        claude_user_line(now),
        claude_line(now, "SYNTH_MSG_1", "opus", 10, 5),
        claude_line(now, "SYNTH_MSG_1", "opus", 10, 5),
        claude_line(now - Duration::days(2), "SYNTH_MSG_2", "sonnet", 1, 1),
        claude_line(now - Duration::days(8), "SYNTH_MSG_3", "haiku", 50, 49),
    ];
    for line in &claude_lines {
        append(&claude_file, &format!("{line}\n"));
        raw.push_str(line);
    }
    let roots = UsageRoots::from_home(home);
    Fixture { _dir: dir, roots, now, raw }
}

#[test]
fn disabled_snapshot_never_opens_a_log_file() {
    let fixture = fixture();
    let cache = Mutex::new(AgentUsageCache::default());
    let snapshot = snapshot_with(&cache, false, &fixture.roots, fixture.now).unwrap();
    assert_eq!(snapshot.status, "disabled");
    assert!(snapshot.agents.is_empty());
    assert_eq!(cache.lock().unwrap().opens, 0);
}

#[test]
fn enabled_snapshot_summarises_codex_and_claude_within_the_week_window() {
    let fixture = fixture();
    let cache = Mutex::new(AgentUsageCache::default());
    let snapshot = snapshot_with(&cache, true, &fixture.roots, fixture.now).unwrap();
    assert_eq!(snapshot.status, "ok");
    assert!(cache.lock().unwrap().opens > 0);

    let ids: Vec<&str> = snapshot.agents.iter().map(|agent| agent.id.as_str()).collect();
    assert_eq!(ids, vec!["codex", "claude", "agy", "custom"]);
    let codex = &snapshot.agents[0];
    assert!(codex.available && codex.limits_supported);
    // Deltas: 1000 two days ago, then 200 and 300 today (cumulative 1000 -> 1200 -> 1500).
    assert_eq!(codex.today.total, 500);
    assert_eq!(codex.week.total, 1500);
    let limits = codex.limits.as_ref().expect("codex limits");
    assert_eq!(limits.primary.as_ref().unwrap().remaining_percent, Some(80.0));
    assert!(!limits.primary.as_ref().unwrap().ended);
    assert_eq!(limits.primary.as_ref().unwrap().window_minutes, 300);
    assert!(limits.secondary.is_none());

    let claude = &snapshot.agents[1];
    assert!(claude.available && !claude.limits_supported && claude.limits.is_none());
    assert_eq!(claude.today.total, 15);
    assert_eq!(claude.week.total, 17);
    assert_eq!(
        claude.models,
        vec![
            ModelUsage { model: "opus".into(), total: 15 },
            ModelUsage { model: "sonnet".into(), total: 2 },
        ]
    );
    assert!(!snapshot.agents[2].supported && !snapshot.agents[3].supported);
}

#[test]
fn snapshot_json_carries_no_paths_ids_or_message_content() {
    let fixture = fixture();
    // The fixture really contains the sentinel values (cwd, session id, message id, text).
    for sentinel in ["SYNTH_CWD_MARKER", "SYNTH_CODEX_SESSION", "SYNTH_CLAUDE_SESSION", "SYNTH_MSG_1", "SYNTH_TEXT_MARKER"] {
        assert!(fixture.raw.contains(sentinel), "fixture lacks {sentinel}");
    }
    let cache = Mutex::new(AgentUsageCache::default());
    let snapshot = snapshot_with(&cache, true, &fixture.roots, fixture.now).unwrap();
    let json = serde_json::to_string(&snapshot).unwrap();
    let dir_name = fixture._dir.path().file_name().unwrap().to_str().unwrap().to_owned();
    for forbidden in ["SYNTH_", "C:/", "cwd", ".jsonl", "rollout-", "session", dir_name.as_str()] {
        assert!(!json.contains(forbidden), "snapshot leaked {forbidden}");
    }
}

#[test]
fn candidate_listing_keeps_the_newest_files_when_capped() {
    let dir = tempfile::tempdir().unwrap();
    let base = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    // Alphabetical order (what read_dir tends to return) lists the oldest files first.
    for index in 0..5u64 {
        let path = dir.path().join(format!("rollout-{index}.jsonl"));
        append(&path, "{}\n");
        let file = OpenOptions::new().write(true).open(&path).unwrap();
        file.set_modified(base + std::time::Duration::from_secs(index * 60)).unwrap();
    }
    let mut out = Vec::new();
    collect_jsonl(dir.path(), is_codex_name, i64::MIN, 0, &mut out, 2).unwrap();
    let mut names: Vec<String> = out
        .iter()
        .map(|candidate| candidate.path.file_name().unwrap().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, vec!["rollout-3.jsonl", "rollout-4.jsonl"]);
}

#[test]
fn expired_rate_window_is_flagged_and_has_no_percentage() {
    let dir = tempfile::tempdir().unwrap();
    let now = Utc::now();
    let ended_at = (now - Duration::minutes(1)).timestamp();
    append(
        &dir.path().join(".codex/sessions/rollout-x.jsonl"),
        &format!("{}\n", codex_rate_line_resetting(now, 20.0, ended_at)),
    );
    let cache = Mutex::new(AgentUsageCache::default());
    let snapshot = snapshot_with(&cache, true, &UsageRoots::from_home(dir.path()), now).unwrap();
    let primary = snapshot.agents[0].limits.as_ref().unwrap().primary.clone().unwrap();
    assert!(primary.ended);
    assert_eq!(primary.remaining_percent, None);
}
