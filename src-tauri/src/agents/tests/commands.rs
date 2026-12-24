//! The whole command line of a sub-agent, and how it survives a real Windows start.

use super::{host, with_level, PARENT};
use crate::agents::host::ResolvedProfile;
use crate::agents::permission::{Level, PermissionArgs, PermissionEnv};
use crate::agents::service::{self, SpawnRequest, PARENT_ENV};
use crate::agents::spawn::REPORT_NOTE;
use crate::agents::{command, AgentError};

fn strings(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

fn full_profile(executable: &str) -> ResolvedProfile {
    ResolvedProfile {
        id: "all".into(),
        args: strings(&["--own"]),
        model_args: strings(&["mini"]),
        prompt_flag: Some("--prompt".into()),
        permission_args: PermissionArgs {
            edits: Some(strings(&["--edits"])),
            auto: None,
            full: Some(strings(&["--full"])),
        },
        max_permission: Level::Full,
        model_flag: Some("--model".into()),
        permission_env: PermissionEnv {
            edits: [("AGENT_CONFIG".to_owned(), r#"{"edit":"allow"}"#.to_owned())].into(),
            auto: [("AGENT_CONFIG".to_owned(), r#"{"auto":"allow"}"#.to_owned())].into(),
            full: [("AGENT_CONFIG".to_owned(), r#"{"*":"allow"}"#.to_owned())].into(),
        },
        approve_args: strings(&["--allow", r#"{"allow":["mcp(yerminal-agents/agent_list)"]}"#]),
        executable: executable.into(),
    }
}

#[test]
fn the_parts_follow_the_documented_order() {
    let profile = full_profile("all.exe");
    let approve = r#"{"allow":["mcp(yerminal-agents/agent_list)"]}"#;
    let task = format!("t {REPORT_NOTE}");
    let with_model = command::arguments(&profile, Some("a/b"), strings(&["--full"]), "t").unwrap();
    assert_eq!(
        with_model,
        strings(&["mini", "--own", "--model", "a/b", "--allow", approve, "--full", "--prompt", &task])
    );
    // Without a model neither its flag nor the model arguments appear.
    let without = command::arguments(&profile, None, Vec::new(), "t").unwrap();
    assert_eq!(without, strings(&["--own", "--allow", approve, "--prompt", &task]));
}

#[test]
fn a_model_is_passed_on_even_when_it_is_not_listed() {
    let host = host();
    host.state().profiles.push(full_profile("all.exe"));
    let request = SpawnRequest { model: Some("vendor/new-1.5:x@y_z".into()), ..with_level(Level::Ask, "all", "/work/repo") };
    service::spawn(&host, PARENT, request).unwrap();
    assert_eq!(host.state().starts[0].args[..4], strings(&["mini", "--own", "--model", "vendor/new-1.5:x@y_z"]));
}

#[test]
fn the_environment_follows_the_level_that_auto_gets() {
    let mut profile = full_profile("all.exe");
    let value = |profile: &ResolvedProfile| command::permission_env(profile, Level::Auto)[0].1.clone();
    assert_eq!(value(&profile), r#"{"edit":"allow"}"#);
    profile.permission_args.auto = Some(strings(&["--auto"]));
    assert_eq!(value(&profile), r#"{"auto":"allow"}"#);
}

#[test]
fn a_malformed_model_is_refused_and_starts_nothing() {
    let host = host();
    host.state().profiles.push(full_profile("all.exe"));
    let long = "m".repeat(65);
    for model in ["", "-x", "--model", "a b", "a\"b", "a&b", "a%b", "\u{e7}", "a\nb", long.as_str()] {
        let request = SpawnRequest { model: Some(model.into()), ..with_level(Level::Ask, "all", "/work/repo") };
        let reply = service::spawn(&host, PARENT, request);
        assert!(matches!(reply, Err(AgentError::BadRequest(_))), "{model:?}: {reply:?}");
    }
    assert!(host.state().starts.is_empty());
    assert!(command::check_model(&full_profile("all.exe"), &"m".repeat(64)).is_ok());
}

#[test]
fn a_profile_that_cannot_take_a_model_says_why() {
    let mut profile = full_profile("all.exe");
    let refused = |profile: &ResolvedProfile, part: &str| match command::check_model(profile, "x") {
        Err(AgentError::BadRequest(message)) => assert!(message.contains(part), "{message}"),
        other => panic!("{:?}: {other:?}", profile.args),
    };
    for args in [&["--model", "a"][..], &["--model=a"], &["-m", "a"], &["-m=a"], &["--use-model=a"]] {
        profile.args = strings(args);
        profile.model_flag = Some("--use-model".into());
        refused(&profile, "already fixes its model");
    }
    profile.args = strings(&["--mode", "x", "--models"]);
    assert!(command::check_model(&profile, "x").is_ok());
    profile.model_flag = None;
    refused(&profile, "no `model_flag`");
}

#[test]
fn approve_arguments_go_to_every_level_and_the_environment_follows_the_level() {
    let host = host();
    host.state().profiles.push(full_profile("all.exe"));
    let expected = [(Level::Ask, None), (Level::Edits, Some(r#"{"edit":"allow"}"#)), (Level::Full, Some(r#"{"*":"allow"}"#))];
    for (level, config) in expected {
        service::spawn(&host, PARENT, with_level(level, "all", "/work/repo")).unwrap();
        let start = host.state().starts.last().unwrap().clone();
        assert!(start.args.contains(&"--allow".to_owned()), "{level:?}: {:?}", start.args);
        let mut env: Vec<(String, String)> =
            config.map(|value| ("AGENT_CONFIG".to_owned(), value.to_owned())).into_iter().collect();
        env.push((PARENT_ENV.to_owned(), PARENT.to_owned()));
        assert_eq!(start.env, env, "{level:?}");
    }
}

#[test]
fn approve_arguments_count_toward_the_command_line_length() {
    let mut profile = full_profile("all.cmd");
    assert!(command::arguments(&profile, None, Vec::new(), "t").is_ok());
    profile.approve_args = vec!["x".repeat(7_990)];
    assert!(matches!(command::arguments(&profile, None, Vec::new(), "t"), Err(AgentError::TaskTooLong(_))));
}

/// Starts real programs the way a session does and compares the arguments they receive.
#[cfg(windows)]
mod real {
    use std::io::Read;
    use std::path::Path;

    use portable_pty::{native_pty_system, CommandBuilder, PtySize};

    use super::*;

    const OUT: &str = "YERMINAL_TEST_ARGS_OUT";

    /// Not a check of its own: run as a child process, it writes the arguments after `--`.
    #[test]
    fn write_received_arguments() {
        let Some(out) = std::env::var_os(OUT) else { return };
        let args: Vec<String> = std::env::args().skip_while(|arg| arg != "--").skip(1).collect();
        std::fs::write(out, serde_json::to_string(&args).unwrap()).unwrap();
    }

    fn received(program: &Path, before: &[String], args: &[String], dir: &Path) -> Vec<String> {
        let out = dir.join("args.json");
        let _ = std::fs::remove_file(&out);
        let pair = native_pty_system().openpty(PtySize::default()).unwrap();
        let mut command = CommandBuilder::new(program);
        command.args(before);
        command.args(args);
        command.cwd(dir);
        command.env(OUT, &out);
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || std::io::copy(&mut reader.by_ref(), &mut std::io::sink()));
        // ConPTY asks for the cursor position first and waits for the answer.
        let mut writer = pair.master.take_writer().unwrap();
        std::io::Write::write_all(&mut writer, b"\x1b[1;1R").unwrap();
        let mut child = pair.slave.spawn_command(command).unwrap();
        child.wait().unwrap();
        let text = std::fs::read_to_string(&out).unwrap_or_else(|e| panic!("{program:?} received nothing: {e}"));
        serde_json::from_str(&text).unwrap()
    }

    /// The arguments that make this test binary run [`write_received_arguments`].
    fn harness() -> Vec<String> {
        strings(&["--exact", "agents::tests::commands::real::write_received_arguments", "--"])
    }

    fn check(args: &[String]) {
        let dir = tempfile::tempdir().unwrap();
        let exe = std::env::current_exe().unwrap();
        assert_eq!(received(&exe, &harness(), args, dir.path()), args, "program");
        // An npm shim hands its arguments on with `%*`.
        let shim = dir.path().join("tool.cmd");
        let line = format!("@ECHO off\r\nSETLOCAL\r\n\"{}\" {} %*\r\n", exe.display(), harness().join(" "));
        std::fs::write(&shim, line).unwrap();
        assert_eq!(received(&shim, &[], args, dir.path()), args, "batch shim");
    }

    #[test]
    fn quoted_and_json_values_arrive_unchanged_through_a_program_and_a_batch_shim() {
        let mut profile = full_profile("tool.cmd");
        profile.approve_args = strings(&[
            "--settings",
            r#"{"permissions":{"allow":["mcp(yerminal-agents/agent_list)","mcp(yerminal-agents/agent_spawn)"]}}"#,
            "--allowedTools=mcp__yerminal-agents",
            "-c",
            r#"mcp_servers.yerminal-agents.tools.agent_list.approval_mode="approve""#,
            r#"{"with space": "a b", "*": "allow"}"#,
        ]);
        let task = r#"Fix "it" & run a | b > c (100%) %PATH% ^ end"#;
        check(&command::arguments(&profile, Some("openai/gpt-5.2:high"), strings(&["--full"]), task).unwrap());
    }
}
