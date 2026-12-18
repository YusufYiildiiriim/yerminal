//! The command line of a sub-agent: the task becomes the first prompt, one positional argument
//! after the profile's own arguments, followed by a note that asks the agent to report back.
//!
//! On Windows an npm shim (`claude.cmd`) runs through `cmd.exe`, which expands `%VAR%` even inside
//! quotes and treats `& | < > ^ ( )` as operators outside quotes. The task is therefore made one
//! line, its double quotes become single quotes (so the quoting of the argument stays balanced and
//! every metacharacter stays inside it) and, for batch files, `%` is spelled out. The note always
//! holds spaces, so the argument is always quoted.

/// Most UTF-16 units of the whole command line when the program is a batch file (`cmd.exe`).
pub const BATCH_LINE_LIMIT: usize = 8_000;
/// Most UTF-16 units of the whole command line for any other program.
pub const PROGRAM_LINE_LIMIT: usize = 30_000;
/// Appended to every task.
pub const REPORT_NOTE: &str =
    "(When you are done, call the agent_report tool with status done, blocked or failed and a short summary.)";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskError {
    /// Nothing is left of the task after cleaning.
    Empty,
    /// The command line would be `length` long; `limit` is the most allowed.
    TooLong { length: usize, limit: usize },
}

/// Whether `executable` is run through `cmd.exe` (`.cmd` or `.bat`).
pub fn is_batch(executable: &str) -> bool {
    let lower = executable.to_ascii_lowercase();
    lower.ends_with(".cmd") || lower.ends_with(".bat")
}

/// The task as one safe argument: control characters and line breaks become single spaces,
/// `"` becomes `'`, and for a batch file `%` becomes ` percent`. The note is appended.
pub fn task_argument(task: &str, batch: bool) -> Result<String, TaskError> {
    let cleaned: String = task
        .chars()
        .map(|c| match c {
            '"' => '\'',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let cleaned = if batch { cleaned.replace('%', " percent ") } else { cleaned };
    let words: Vec<&str> = cleaned.split_whitespace().collect();
    if words.is_empty() {
        return Err(TaskError::Empty);
    }
    Ok(format!("{} {REPORT_NOTE}", words.join(" ")))
}

/// Length of the command line Windows builds for `executable` and `args` (UTF-16 units), counted
/// generously: every part quoted, every `"` and `\` escaped, and the `cmd.exe /c` wrapper.
pub fn command_line_length(executable: &str, args: &[String]) -> usize {
    let quoted = |s: &str| {
        let units = s.encode_utf16().count();
        let escapes = s.chars().filter(|c| matches!(c, '"' | '\\')).count();
        units + escapes + 3
    };
    let wrapper = if is_batch(executable) { 32 } else { 0 };
    quoted(executable) + args.iter().map(|a| quoted(a)).sum::<usize>() + wrapper
}

/// The arguments to append to the profile's for `task`: the task argument, checked against the
/// command-line limit of `executable` together with `profile_args`.
pub fn task_args(executable: &str, profile_args: &[String], task: &str) -> Result<Vec<String>, TaskError> {
    let batch = is_batch(executable);
    let argument = task_argument(task, batch)?;
    let mut all = profile_args.to_vec();
    all.push(argument);
    let length = command_line_length(executable, &all);
    let limit = if batch { BATCH_LINE_LIMIT } else { PROGRAM_LINE_LIMIT };
    if length > limit {
        return Err(TaskError::TooLong { length, limit });
    }
    Ok(all.split_off(profile_args.len()))
}

/// A display name: given one cleaned to a single line, or the first words of the task. At most
/// 48 characters.
pub fn display_name(name: Option<&str>, task: &str) -> String {
    const MAX: usize = 48;
    let one_line = |s: &str| s.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let given = name.map(one_line).filter(|n| !n.is_empty());
    let base = given.unwrap_or_else(|| one_line(task));
    let base = if base.is_empty() { "Sub-agent".to_owned() } else { base };
    if base.chars().count() <= MAX {
        return base;
    }
    let cut: String = base.chars().take(MAX - 3).collect();
    format!("{}...", cut.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_task_becomes_one_line_with_the_note() {
        let arg = task_argument("fix the\r\nbuild\tnow", false).unwrap();
        assert_eq!(arg, format!("fix the build now {REPORT_NOTE}"));
        assert!(!arg.contains('\n') && !arg.contains('\r'));
    }

    #[test]
    fn double_quotes_become_single_quotes() {
        let arg = task_argument(r#"say "hi" & echo "x""#, false).unwrap();
        assert!(!arg.contains('"'), "{arg}");
        assert!(arg.starts_with("say 'hi' & echo 'x'"));
    }

    #[test]
    fn percent_is_spelled_out_only_for_batch_files() {
        let batch = task_argument("print %PATH% at 100%", true).unwrap();
        assert!(!batch.contains('%'), "{batch}");
        assert!(batch.starts_with("print percent PATH percent at 100 percent"));
        let program = task_argument("print %PATH%", false).unwrap();
        assert!(program.starts_with("print %PATH%"));
    }

    #[test]
    fn metacharacters_stay_inside_one_quoted_argument() {
        let arg = task_argument("a & b | c > d ^ (e) <f>", true).unwrap();
        // One argument with spaces: always quoted, and no quote inside can end the quoting early.
        assert!(arg.contains(' ') && !arg.contains('"'));
    }

    #[test]
    fn a_blank_task_is_refused() {
        assert_eq!(task_argument(" \r\n\t ", false), Err(TaskError::Empty));
        assert_eq!(task_argument("\u{7}\u{1b}", true), Err(TaskError::Empty));
    }

    #[test]
    fn batch_files_are_recognised() {
        assert!(is_batch(r"C:\npm\claude.CMD"));
        assert!(is_batch("run.bat"));
        assert!(!is_batch("/usr/bin/claude"));
        assert!(!is_batch(r"C:\bin\codex.exe"));
    }

    #[test]
    fn the_task_is_appended_after_the_profile_arguments() {
        let args = task_args("claude.exe", &["--model".into(), "x".into()], "do it").unwrap();
        assert_eq!(args, vec![format!("do it {REPORT_NOTE}")]);
    }

    #[test]
    fn the_limit_depends_on_the_program_kind() {
        let task = "a".repeat(9_000);
        match task_args("claude.cmd", &[], &task) {
            Err(TaskError::TooLong { limit, .. }) => assert_eq!(limit, BATCH_LINE_LIMIT),
            other => panic!("{other:?}"),
        }
        assert!(task_args("claude.exe", &[], &task).is_ok());
        let huge = "a".repeat(31_000);
        assert!(matches!(task_args("claude.exe", &[], &huge), Err(TaskError::TooLong { limit: PROGRAM_LINE_LIMIT, .. })));
    }

    #[test]
    fn length_counts_utf16_units_and_escapes() {
        assert_eq!(command_line_length("a", &[]), 4);
        assert_eq!(command_line_length("a", &["b\"c".into()]), 4 + 3 + 1 + 3);
        assert_eq!(command_line_length("a.cmd", &[]), 8 + 32);
    }

    #[test]
    fn a_prompt_flag_task_keeps_quotes_and_percent_safe_in_a_batch_shim() {
        let flags = vec!["--prompt".to_owned()];
        let args = task_args(r"C:\npm\opencode.cmd", &flags, r#"print "100%" & run %PATH%"#).unwrap();
        assert_eq!(args, vec![format!("print '100 percent ' & run percent PATH percent {REPORT_NOTE}")]);
        assert!(!args[0].contains('"') && !args[0].contains('%'), "{args:?}");
    }

    #[test]
    fn names_are_one_short_line() {
        assert_eq!(display_name(Some("  Build\nfixer "), "x"), "Build fixer");
        assert_eq!(display_name(None, "Fix the\nlogin page"), "Fix the login page");
        assert_eq!(display_name(Some(" "), ""), "Sub-agent");
        let long = display_name(None, &"word ".repeat(40));
        assert!(long.chars().count() <= 48 && long.ends_with("..."), "{long}");
    }
}
