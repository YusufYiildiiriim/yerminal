use super::super::status_line::{capture_command, set_enabled, Launch, SETTINGS_FILE};
use super::*;

/// A made-up home with a project below it, so no real settings file is ever read.
struct Setup {
    _dir: tempfile::TempDir,
    home: PathBuf,
    project: PathBuf,
    data: PathBuf,
    exe: PathBuf,
}

impl Setup {
    fn new(enabled: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let project = home.join("code").join("app");
        fs::create_dir_all(&project).unwrap();
        let setup = Self {
            data: dir.path().join("data folder").join("agent-usage"),
            exe: PathBuf::from(if cfg!(windows) { r"C:\Apps\yerminal.exe" } else { "/opt/yerminal" }),
            home,
            project,
            _dir: dir,
        };
        set_enabled(&setup.data, &setup.exe, enabled);
        setup
    }

    fn start_as(&self, command: &str, executable: &str, args: &[&str]) -> Option<[String; 2]> {
        let args: Vec<String> = args.iter().map(|arg| arg.to_string()).collect();
        Launch {
            command,
            executable,
            args: &args,
            cwd: &self.project,
            home: &self.home,
            claude_dir: &self.home.join(".claude"),
            data_dir: &self.data,
            exe: &self.exe,
        }
        .status_line_args()
    }

    fn start(&self, args: &[&str]) -> Option<[String; 2]> {
        self.start_as("claude", "claude.exe", args)
    }

    fn file(&self) -> PathBuf {
        self.data.join(SETTINGS_FILE)
    }
}

fn write(path: PathBuf, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn a_claude_start_gets_the_settings_file() {
    let setup = Setup::new(true);
    let expected = Some(["--settings".to_owned(), setup.file().to_str().unwrap().to_owned()]);
    assert_eq!(setup.start(&["--permission-mode", "plan", "do it"]), expected);
    assert_eq!(setup.start_as("claude", r"C:\npm\claude.cmd", &[]), expected);
    let settings: serde_json::Value = serde_json::from_slice(&fs::read(setup.file()).unwrap()).unwrap();
    assert_eq!(settings.as_object().unwrap().len(), 1);
    assert_eq!(settings["statusLine"]["type"], "command");
    assert!(settings["statusLine"]["command"].as_str().unwrap().contains("--claude-usage-capture"));
    // The user's own settings stay untouched.
    assert!(!setup.home.join(".claude").exists() && !setup.project.join(".claude").exists());
}

#[test]
fn other_programs_and_own_settings_arguments_are_left_alone() {
    let setup = Setup::new(true);
    for other in ["codex", "agy", "claude-wrapper"] {
        assert_eq!(setup.start_as(other, other, &[]), None, "{other}");
    }
    assert_eq!(setup.start(&["--settings", "mine.json"]), None);
    assert_eq!(setup.start(&["--settings={}"]), None);
}

#[test]
fn nothing_is_added_or_written_while_the_setting_is_off() {
    let setup = Setup::new(false);
    assert_eq!(setup.start(&[]), None);
    assert!(!setup.data.exists());

    set_enabled(&setup.data, &setup.exe, true);
    assert!(setup.start(&[]).is_some());
    set_enabled(&setup.data, &setup.exe, false);
    assert_eq!(setup.start(&[]), None);
    assert_eq!(fs::read_dir(&setup.data).unwrap().count(), 0);
}

#[test]
fn a_status_line_of_the_user_or_project_is_kept() {
    let own = r#"{"statusLine":{"type":"command","command":"mine"}}"#;
    let places = ["home/.claude/settings.json", "home/code/app/.claude/settings.json", "home/code/app/.claude/settings.local.json", "home/code/.claude/settings.json"];
    for place in places {
        let setup = Setup::new(true);
        let path = setup.home.parent().unwrap().join(place);
        write(path.clone(), r#"{"model":"opus"}"#);
        assert!(setup.start(&[]).is_some(), "{place}");
        // Broken files count as if they had one.
        for text in [own, "{ broken", ""] {
            write(path.clone(), text);
            assert_eq!(setup.start(&[]), None, "{place}: {text}");
        }
    }
}

#[test]
fn a_command_line_at_the_limit_is_not_made_longer() {
    let setup = Setup::new(true);
    let task = "a".repeat(7_950);
    assert_eq!(setup.start_as("claude", "claude.cmd", &[&task]), None);
    assert!(setup.start_as("claude", "claude.exe", &[&task]).is_some());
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
