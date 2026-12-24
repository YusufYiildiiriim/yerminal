use super::super::claude_limits::{capture, parse_status_input, stored_limits, CAPTURE_FLAG, LIMITS_FILE, MAX_INPUT_BYTES};
use super::super::status_line::RECORD_FILE;
use super::*;

const NOW: i64 = 1_790_000_000;
const RESET_5H: i64 = NOW + 3_600;
const RESET_7D: i64 = NOW + 5 * 86_400;

fn window(name: &str, used: f64, resets_at: i64) -> String {
    format!(r#""{name}":{{"used_percentage":{used},"resets_at":{resets_at}}}"#)
}

fn input(windows: &[String]) -> String {
    format!(
        r#"{{"session_id":"SYNTH_SESSION","transcript_path":"C:/SYNTH_PATH/x.jsonl","cwd":"C:/SYNTH_CWD","model":{{"id":"SYNTH_MODEL"}},"user":{{"email":"SYNTH_MAIL"}},"rate_limits":{{{}}}}}"#,
        windows.join(",")
    )
}

fn full(used_5h: f64, used_7d: f64) -> String {
    input(&[window("five_hour", used_5h, RESET_5H), window("seven_day", used_7d, RESET_7D)])
}

/// A data folder with the capture switched on.
fn folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join(RECORD_FILE), r#"{"settings_file":"x","command":"y","on":true}"#).unwrap();
    dir
}

fn stored(dir: &Path) -> serde_json::Value {
    serde_json::from_slice(&fs::read(dir.join(LIMITS_FILE)).unwrap()).unwrap()
}

#[test]
fn parses_both_windows_one_window_or_none() {
    let both = parse_status_input(full(23.5, 41.2).as_bytes(), NOW).unwrap();
    assert_eq!(both.five_hour.unwrap().used_percentage, 23.5);
    assert_eq!(both.five_hour.unwrap().resets_at, RESET_5H);
    assert_eq!(both.seven_day.unwrap().used_percentage, 41.2);

    let one = parse_status_input(input(&[window("seven_day", 5.0, RESET_7D)]).as_bytes(), NOW).unwrap();
    assert!(one.five_hour.is_none() && one.seven_day.is_some());
    // A broken window does not take the other one with it.
    let half = input(&[r#""five_hour":{"used_percentage":"x"}"#.to_owned(), window("seven_day", 5.0, RESET_7D)]);
    assert_eq!(parse_status_input(half.as_bytes(), NOW), Some(one));

    for nothing in [input(&[]).as_str(), r#"{"rate_limits":null}"#, "{}", "[]", "", "{\"rate_limits\":{\"five"] {
        assert_eq!(parse_status_input(nothing.as_bytes(), NOW), None, "{nothing}");
    }
}

#[test]
fn the_file_holds_only_percentages_reset_times_and_the_write_time() {
    let dir = folder();
    capture(dir.path(), full(23.5, 41.0).as_bytes(), NOW).unwrap();
    assert_eq!(
        stored(dir.path()),
        serde_json::json!({
            "five_hour": { "used_percentage": 23.5, "resets_at": RESET_5H },
            "seven_day": { "used_percentage": 41.0, "resets_at": RESET_7D },
            "written_at": NOW,
        })
    );
    let mut names: Vec<_> = fs::read_dir(dir.path()).unwrap().map(|entry| entry.unwrap().file_name()).collect();
    names.sort();
    assert_eq!(names, [LIMITS_FILE, RECORD_FILE], "no temporary file is left");
}

#[test]
fn unusable_input_keeps_the_last_values() {
    let dir = folder();
    capture(dir.path(), full(10.0, 20.0).as_bytes(), NOW).unwrap();
    let before = stored(dir.path());
    let mut huge = full(90.0, 90.0).into_bytes();
    huge.resize(MAX_INPUT_BYTES as usize + 1, b' ');
    for bad in [b"not json".to_vec(), input(&[]).into_bytes(), huge] {
        assert!(capture(dir.path(), bad.as_slice(), NOW + 5).is_none());
        assert_eq!(stored(dir.path()), before);
    }
}

#[test]
fn a_missing_window_or_an_old_reading_does_not_replace_what_is_known() {
    let dir = folder();
    capture(dir.path(), full(30.0, 20.0).as_bytes(), NOW).unwrap();
    // An idle session repeats a lower reading and lacks the weekly window.
    capture(dir.path(), input(&[window("five_hour", 12.0, RESET_5H)]).as_bytes(), NOW + 1).unwrap();
    assert_eq!(stored(dir.path())["five_hour"]["used_percentage"], 30.0);
    assert_eq!(stored(dir.path())["seven_day"]["used_percentage"], 20.0);
    // A window that has already ended does not replace the current one, a new one does.
    capture(dir.path(), input(&[window("five_hour", 99.0, NOW - 10)]).as_bytes(), NOW + 2).unwrap();
    assert_eq!(stored(dir.path())["five_hour"]["used_percentage"], 30.0);
    capture(dir.path(), input(&[window("five_hour", 1.0, RESET_5H + 18_000)]).as_bytes(), NOW + 3).unwrap();
    assert_eq!(stored(dir.path())["five_hour"]["used_percentage"], 1.0);
}

#[test]
fn a_repeated_reading_keeps_the_time_of_the_values() {
    let dir = folder();
    capture(dir.path(), full(30.0, 20.0).as_bytes(), NOW).unwrap();
    capture(dir.path(), full(30.0, 20.0).as_bytes(), NOW + 60).unwrap();
    // Nor does an older, lower reading that changes nothing.
    capture(dir.path(), full(12.0, 20.0).as_bytes(), NOW + 90).unwrap();
    assert_eq!(stored(dir.path())["written_at"], NOW);
    // Unchanged values are still reported, with their real age.
    let limits = stored_limits(&dir.path().join(LIMITS_FILE), (NOW + 90) * 1000).unwrap();
    assert_eq!((limits.primary.unwrap().remaining_percent, limits.observed_at_ms), (Some(70.0), NOW * 1000));

    capture(dir.path(), full(31.0, 20.0).as_bytes(), NOW + 120).unwrap();
    assert_eq!(stored(dir.path())["written_at"], NOW + 120);
}

#[test]
fn nothing_is_stored_while_the_setting_is_off() {
    let dir = tempfile::tempdir().unwrap();
    assert!(capture(dir.path(), full(10.0, 20.0).as_bytes(), NOW).is_none());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    // Nor while the status line still waits to be removed.
    fs::write(dir.path().join(RECORD_FILE), r#"{"settings_file":"x","command":"y","on":false}"#).unwrap();
    assert!(capture(dir.path(), full(10.0, 20.0).as_bytes(), NOW).is_none());
}

#[test]
fn an_ended_window_has_no_percentage_and_leaves_the_other_alone() {
    let dir = folder();
    capture(dir.path(), full(30.0, 20.0).as_bytes(), NOW).unwrap();
    let limits = stored_limits(&dir.path().join(LIMITS_FILE), (RESET_5H + 1) * 1000).unwrap();
    let (primary, secondary) = (limits.primary.unwrap(), limits.secondary.unwrap());
    assert!(primary.ended && primary.remaining_percent.is_none());
    assert_eq!((secondary.window_minutes, secondary.remaining_percent), (10_080, Some(80.0)));
    assert_eq!(limits.observed_at_ms, NOW * 1000);

    fs::write(dir.path().join(LIMITS_FILE), "{ broken").unwrap();
    assert!(stored_limits(&dir.path().join(LIMITS_FILE), NOW * 1000).is_none());
}

#[test]
fn the_snapshot_reports_stored_claude_limits_only_while_enabled() {
    let dir = folder();
    let now = Utc::now();
    let (reset, at) = (now.timestamp() + 3_600, now.timestamp());
    capture(dir.path(), input(&[window("five_hour", 25.0, reset)]).as_bytes(), at).unwrap();
    let roots = UsageRoots::from_home(&dir.path().join("home")).with_data_folder(Some(dir.path().to_owned()));
    let cache = Mutex::new(AgentUsageCache::default());

    let snapshot = snapshot_with(&cache, true, &roots, now).unwrap();
    let claude = &snapshot.agents[1];
    assert!(claude.available && claude.limits_supported);
    let limits = claude.limits.as_ref().unwrap();
    let primary = limits.primary.as_ref().unwrap();
    assert_eq!((primary.window_minutes, primary.remaining_percent), (300, Some(75.0)));
    assert!(limits.secondary.is_none());
    assert!(snapshot_with(&cache, false, &roots, now).unwrap().agents.is_empty());
}

#[test]
fn only_the_capture_flag_with_a_folder_is_taken_as_capture() {
    let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
    assert_eq!(parse_capture_args(&args(&["yerminal", CAPTURE_FLAG, "C:/x y"])), Some(PathBuf::from("C:/x y")));
    assert_eq!(parse_capture_args(&args(&["yerminal", CAPTURE_FLAG])), None);
    assert_eq!(parse_capture_args(&args(&["yerminal"])), None);
    assert_eq!(parse_capture_args(&args(&["yerminal", "x", CAPTURE_FLAG])), None);
}
