//! Telling the agent's terminal that a round is ready: one line typed into the terminal the agent
//! runs in, then Enter. Only called for a click of the user ("Send to agent"); it changes no
//! agent setting.

use serde::Serialize;

use super::host::DesignHost;
use super::session::Session;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotifyOutcome {
    pub notified: bool,
    pub reason: &'static str,
}

/// The line typed for round `n`.
pub fn message(n: u32) -> String {
    format!("Design round #{n} is ready: call design_get_round and apply it.")
}

/// Tells the terminal of `session` that round `n` is ready. The text and the Enter (`\r`) are two
/// separate writes: some agent TUIs treat text and Enter arriving together as a paste and do not
/// submit. The text goes in as it is, never wrapped in bracketed-paste markers: this is a plain
/// write to the PTY (the page's paste wrapper is added by the terminal widget, not here), so it
/// behaves the same whether or not the program turned bracketed paste on.
///
/// No terminal known for the session: `no_session`.
pub fn notify_round<H: DesignHost>(host: &H, session: &Session, n: u32) -> NotifyOutcome {
    let Some(terminal) = session.terminal_id.as_deref() else {
        return NotifyOutcome { notified: false, reason: "no_session" };
    };
    if host.terminal_write(terminal, &message(n)).is_err() || host.terminal_write(terminal, "\r").is_err() {
        return NotifyOutcome { notified: false, reason: "write_failed" };
    }
    NotifyOutcome { notified: true, reason: "sent" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::tests::fake::FakeHost;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct Terms {
        writes: Arc<Mutex<Vec<(String, String)>>>,
        fail: bool,
    }

    impl DesignHost for Terms {
        fn data_dir(&self) -> Result<PathBuf, String> {
            Err("none".into())
        }
        fn emit(&self, _: &str, _: serde_json::Value) {}
        fn app_exists(&self, _: &str) -> bool {
            false
        }
        fn terminal_write(&self, id: &str, data: &str) -> Result<(), String> {
            if self.fail {
                return Err("gone".into());
            }
            self.writes.lock().unwrap().push((id.into(), data.into()));
            Ok(())
        }
    }

    fn session(terminal: Option<&str>) -> Session {
        Session {
            project_key: "k".into(),
            root: "r".into(),
            client: "c".into(),
            caller_pid: Some(1),
            terminal_id: terminal.map(Into::into),
            target: None,
        }
    }

    #[test]
    fn writes_the_text_then_enter_as_two_writes_without_paste_markers() {
        let host = Terms::default();
        let out = notify_round(&host, &session(Some("t1")), 3);
        assert_eq!((out.notified, out.reason), (true, "sent"));
        let w = host.writes.lock().unwrap().clone();
        assert_eq!(
            w,
            vec![
                ("t1".to_owned(), "Design round #3 is ready: call design_get_round and apply it.".to_owned()),
                ("t1".to_owned(), "\r".to_owned()),
            ]
        );
        assert!(!w[0].1.contains('\x1b'), "no bracketed paste wrapper");
    }

    #[test]
    fn the_line_is_english_ascii_and_names_the_mcp_tool() {
        let line = message(12);
        assert_eq!(line, "Design round #12 is ready: call design_get_round and apply it.");
        assert!(line.is_ascii(), "the agent line must be plain English");
    }

    #[test]
    fn no_terminal_is_no_session_and_writes_nothing() {
        let host = Terms::default();
        let out = notify_round(&host, &session(None), 1);
        assert_eq!((out.notified, out.reason), (false, "no_session"));
        assert!(host.writes.lock().unwrap().is_empty());
    }

    #[test]
    fn a_failed_write_is_reported() {
        let host = Terms { fail: true, ..Default::default() };
        assert_eq!(notify_round(&host, &session(Some("t1")), 1).reason, "write_failed");
        // The default host has no terminals at all.
        assert_eq!(notify_round(&FakeHost::new(), &session(Some("t1")), 1).reason, "write_failed");
    }
}
