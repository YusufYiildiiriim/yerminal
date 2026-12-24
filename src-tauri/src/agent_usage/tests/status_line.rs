use super::super::claude_limits::{capture, LIMITS_FILE};
use super::super::settings_text::{status_line_value, with_status_line, without_status_line};
use super::super::status_line::{apply, capture_command, is_on, settings_path, StatusLineState, RECORD_FILE};
use super::*;

const FILLED: &str = "{\n  \"zeta\": 1.50,\n  \"model\": \"opus\",\n  \"env\": { \"B\": \"}\\\"{\", \"A\": [1, 2] },\n  \"alpha\": 12345678901234567890\n}\n";
const OWN: &str = r#"{"statusLine":{"type":"command","command":"mine"}}"#;

/// A made-up home, so no real settings file is ever read or written.
struct Setup {
    dir: tempfile::TempDir,
    exe: PathBuf,
}

impl Setup {
    fn new() -> Self {
        let exe = PathBuf::from(if cfg!(windows) { r"C:\Apps\yerminal.exe" } else { "/opt/yerminal" });
        Self { dir: tempfile::tempdir().unwrap(), exe }
    }

    fn with(text: &str) -> Self {
        let setup = Self::new();
        setup.write(text);
        setup
    }

    fn data(&self) -> PathBuf {
        self.dir.path().join("data").join("agent-usage")
    }

    fn file(&self) -> PathBuf {
        self.dir.path().join("home").join(".claude").join("settings.json")
    }

    fn write(&self, text: &str) {
        fs::create_dir_all(self.file().parent().unwrap()).unwrap();
        fs::write(self.file(), text).unwrap();
    }

    fn text(&self) -> String {
        fs::read_to_string(self.file()).unwrap()
    }

    fn command(&self) -> String {
        let settings: serde_json::Value = serde_json::from_str(&self.text()).unwrap();
        assert_eq!(settings["statusLine"]["type"], "command");
        settings["statusLine"]["command"].as_str().unwrap().to_owned()
    }

    fn apply(&self, on: bool) -> Result<StatusLineState, String> {
        apply(&self.data(), &self.file(), &self.exe, on)
    }

    /// Names in the Claude folder: a temporary file must never stay behind.
    fn claude_files(&self) -> Vec<String> {
        let entries = fs::read_dir(self.file().parent().unwrap()).unwrap();
        entries.map(|entry| entry.unwrap().file_name().into_string().unwrap()).collect()
    }
}

#[test]
fn without_permission_no_file_is_changed_or_made() {
    let setup = Setup::new();
    assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
    assert_eq!(fs::read_dir(setup.dir.path()).unwrap().count(), 0);

    // Not even a file with a status line that looks like yerminal's.
    let like_ours = r#"{"statusLine":{"type":"command","command":"y --claude-usage-capture d"}}"#;
    for text in [FILLED, OWN, like_ours, "{ broken", ""] {
        let setup = Setup::with(text);
        let modified = fs::metadata(setup.file()).unwrap().modified().unwrap();
        assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
        assert_eq!(setup.text(), text);
        assert_eq!(fs::metadata(setup.file()).unwrap().modified().unwrap(), modified);
        assert!(!setup.data().exists() && !is_on(&setup.data()));
    }
}

#[test]
fn the_status_line_is_added_and_taken_out_without_touching_the_rest() {
    let crlf = FILLED.replace('\n', "\r\n");
    let bom = format!("\u{feff}{FILLED}");
    for text in [FILLED, &crlf, &bom, r#"{"b":1,"a":2}"#, "{\n\t\"a\": {}\n}", "{}"] {
        let setup = Setup::with(text);
        assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
        let added = setup.text();
        // Everything up to the end of the last entry is still there, character for character.
        assert!(added.starts_with(text.trim_end().trim_end_matches('}').trim_end()), "{added}");
        assert_eq!(added.contains("\r\n"), text.contains("\r\n"));
        assert_eq!(added.replace("\r\n", "").contains('\n'), !text.contains("\r\n") && added.contains('\n'));
        assert!(is_on(&setup.data()));
        // A second start changes nothing.
        assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
        assert_eq!(setup.text(), added);

        assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
        assert_eq!(setup.text(), text);
        assert_eq!(setup.claude_files(), ["settings.json"]);
        assert_eq!(fs::read_dir(setup.data()).unwrap().count(), 0);
    }
}

#[test]
fn a_missing_settings_file_is_created() {
    let setup = Setup::new();
    assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
    assert!(setup.command().contains("--claude-usage-capture"));
    assert_eq!(setup.claude_files(), ["settings.json"]);
    assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
    assert_eq!(setup.text(), "{}\n");
}

#[test]
fn a_status_line_of_the_user_is_never_replaced_or_removed() {
    let setup = Setup::with(OWN);
    assert_eq!(setup.apply(true), Ok(StatusLineState::Own));
    assert!(!is_on(&setup.data()));
    assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
    assert_eq!(setup.text(), OWN);

    // The user replaced yerminal's entry later.
    for on in [true, false] {
        let setup = Setup::with(FILLED);
        setup.apply(true).unwrap();
        setup.write(OWN);
        assert_eq!(setup.apply(on), Ok(if on { StatusLineState::Own } else { StatusLineState::Off }));
        assert_eq!(setup.text(), OWN);
        assert!(!is_on(&setup.data()));
    }
}

#[test]
fn an_entry_the_user_changed_or_took_out_is_left_that_way() {
    let setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    let padded = setup.text().replace("\"type\": \"command\",", "\"type\": \"command\", \"padding\": 1,");
    setup.write(&padded);
    // It still calls yerminal, so the limits keep coming.
    assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
    assert!(is_on(&setup.data()));
    assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
    assert_eq!(setup.text(), padded);
    assert!(!is_on(&setup.data()));

    let setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    setup.write(FILLED);
    assert_eq!(setup.apply(true), Ok(StatusLineState::Removed));
    assert_eq!(setup.text(), FILLED);
    // Turning it off and on again is a new request.
    setup.apply(false).unwrap();
    assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
    assert_ne!(setup.text(), FILLED);
}

#[test]
fn a_file_that_cannot_be_read_as_settings_is_not_touched() {
    for text in ["{ broken", "", "[]", "{\"a\":1,}", "// note\n{}"] {
        let setup = Setup::with(text);
        assert!(setup.apply(true).unwrap_err().contains("not valid JSON"), "{text}");
        assert_eq!(setup.text(), text);
        assert!(!is_on(&setup.data()));
    }
    let setup = Setup::new();
    fs::create_dir_all(setup.file()).unwrap();
    assert!(setup.apply(true).unwrap_err().contains("could not read"));

    // Broken while the status line was on: nothing is captured, and the removal is made up for later.
    let setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    let added = setup.text();
    setup.write(&added[..added.len() - 4]);
    assert!(setup.apply(false).is_err());
    assert!(!is_on(&setup.data()));
    setup.write(&added);
    assert_eq!(setup.apply(false), Ok(StatusLineState::Off));
    assert_eq!(setup.text(), FILLED);
}

#[test]
fn a_new_program_path_updates_only_the_own_entry() {
    let mut setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    let old = setup.command();
    setup.exe = PathBuf::from(if cfg!(windows) { r"D:\New\yerminal.exe" } else { "/new/yerminal" });
    assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
    assert_ne!(setup.command(), old);
    assert!(setup.command().contains(if cfg!(windows) { "D:/New/" } else { "/new/" }));
    // The new entry is the one that gets removed.
    setup.apply(false).unwrap();
    assert_eq!(setup.text(), FILLED);

    setup.exe = PathBuf::from("other");
    setup.write(OWN);
    assert_eq!(setup.apply(true), Ok(StatusLineState::Own));
    assert_eq!(setup.text(), OWN);
}

#[test]
fn a_moved_claude_folder_leaves_no_entry_behind() {
    let setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    let moved = setup.dir.path().join("elsewhere").join("settings.json");
    assert_eq!(apply(&setup.data(), &moved, &setup.exe, true), Ok(StatusLineState::Active));
    assert_eq!(setup.text(), FILLED);
    assert!(fs::read_to_string(&moved).unwrap().contains("--claude-usage-capture"));
}

#[test]
fn a_linked_settings_file_stays_a_link() {
    let setup = Setup::new();
    let target = setup.dir.path().join("dotfiles.json");
    fs::write(&target, FILLED).unwrap();
    fs::create_dir_all(setup.file().parent().unwrap()).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, setup.file()).unwrap();
    // Windows allows links only to some accounts.
    #[cfg(windows)]
    if std::os::windows::fs::symlink_file(&target, setup.file()).is_err() {
        return;
    }
    assert_eq!(setup.apply(true), Ok(StatusLineState::Active));
    assert!(fs::symlink_metadata(setup.file()).unwrap().is_symlink());
    assert!(fs::read_to_string(&target).unwrap().contains("statusLine"));
    setup.apply(false).unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), FILLED);
    // A link to nothing is not taken for a missing file.
    fs::remove_file(&target).unwrap();
    assert!(setup.apply(true).is_err());
    assert!(!target.exists());
}

#[test]
fn turning_it_off_drops_the_stored_limits() {
    let setup = Setup::with(FILLED);
    setup.apply(true).unwrap();
    let input = r#"{"rate_limits":{"five_hour":{"used_percentage":5,"resets_at":1790000000}}}"#;
    assert!(capture(&setup.data(), input.as_bytes(), 1_780_000_000).is_some());
    let mut names: Vec<_> = fs::read_dir(setup.data()).unwrap().map(|entry| entry.unwrap().file_name()).collect();
    names.sort();
    assert_eq!(names, [LIMITS_FILE, RECORD_FILE]);
    setup.apply(false).unwrap();
    assert_eq!(fs::read_dir(setup.data()).unwrap().count(), 0);
}

#[test]
fn the_entry_is_found_wherever_it_is() {
    let first = "{ \"statusLine\" : {\"command\":\"x\"} , \"a\":1 }";
    assert_eq!(without_status_line(first).unwrap(), "{ \"a\":1 }");
    assert_eq!(without_status_line("{\"a\":[{\"statusLine\":2}],\"status\\u004cine\":null,\"b\":2}").unwrap(), "{\"a\":[{\"statusLine\":2}],\"b\":2}");
    // An entry that is only nested is not the status line.
    assert_eq!(without_status_line("{\"a\":{\"statusLine\":2}}"), None);
    // Two entries cannot be edited safely.
    assert_eq!(without_status_line("{\"statusLine\":1,\"statusLine\":2}"), None);

    let changed = with_status_line(first, "new \"q\"").unwrap();
    let settings: serde_json::Value = serde_json::from_str(&changed).unwrap();
    assert_eq!(settings["statusLine"], status_line_value("new \"q\""));
    assert!(changed.ends_with(" , \"a\":1 }"));
}

#[test]
fn the_settings_folder_follows_claude() {
    let home = std::env::temp_dir();
    let default = home.join(".claude").join("settings.json");
    assert_eq!(settings_path(None, &home), Ok(default.clone()));
    assert_eq!(settings_path(Some("".into()), &home), Ok(default));
    let other = home.join("other");
    assert_eq!(settings_path(Some(other.clone().into()), &home), Ok(other.join("settings.json")));
    assert!(settings_path(Some("relative".into()), &home).is_err());
}

#[test]
fn the_command_is_quoted_for_the_shells_claude_uses() {
    assert_eq!(
        capture_command(r"C:\Apps\yerminal.exe", r"C:\Data\dev.x\agent-usage", true).unwrap(),
        "C:/Apps/yerminal.exe --claude-usage-capture C:/Data/dev.x/agent-usage"
    );
    // Any path with a space goes through PowerShell: Git Bash and PowerShell read the line alike.
    assert_eq!(
        capture_command(r"C:\Program Files (x86)\y\yerminal.exe", r"C:\Data", true).unwrap(),
        "powershell.exe -NoProfile -Command \"& 'C:/Program Files (x86)/y/yerminal.exe' --claude-usage-capture 'C:/Data'\""
    );
    assert!(capture_command(r"C:\Apps\y.exe", r"C:\Data of X", true).unwrap().starts_with("powershell.exe "));
    for unsafe_path in [r"C:\a$b\y.exe", r"C:\a`b\y.exe", r"C:\a'b\y.exe", "C:\\a\u{2019}b\\y.exe", r"C:\%A%\y.exe"] {
        assert_eq!(capture_command(unsafe_path, r"C:\Data", true), None, "{unsafe_path}");
    }
    assert_eq!(
        capture_command("/opt/my app/yerminal", "/home/o'x/data", false).unwrap(),
        r"'/opt/my app/yerminal' --claude-usage-capture '/home/o'\''x/data'"
    );
}
