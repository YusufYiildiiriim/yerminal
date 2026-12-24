mod agent_chain;
mod attention;
pub mod caller;
mod history;
mod input;
mod job;
mod launch;
mod output;
mod profiles;
mod reader;
mod resources;
mod session;
#[cfg(test)]
mod test_support;

pub(crate) use attention::{CONFIRM_KEY, NEWS_KEY};
pub use attention::{
    configure_attention, register_attention_actions, show_attention_toast, spawn_attention_monitor,
};
pub use input::LineError;
pub use history::{TerminalOutput, TerminalOutputSnapshot};
pub use output::TerminalOutputBatch;
pub use launch::validate_terminal_directory;
pub use profiles::{agent_profile_details, agent_profile_list, AgentProfileDetail, find_agent_profile, load_agent_limits, load_agent_profiles, AgentProfile, AgentProfileInfo};
pub use resources::{TerminalResourceMonitor, TerminalResourceReport};
pub use session::{
    close_session, reap_all_on_exit, resolve_agent_directory, resolve_agent_program, write_to_session,
    ScreenSource, SessionManager, SpawnOptions, TerminalInput, MAX_TERMINAL_INPUT_BYTES, SESSION_ID_ENV,
};

use serde::Serialize;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShellKind {
    Powershell,
    Bash,
    Zsh,
}

impl ShellKind {
    fn label(self) -> &'static str {
        match self {
            Self::Powershell => "PowerShell",
            Self::Bash => "Bash",
            Self::Zsh => "Zsh",
        }
    }
}

#[derive(Serialize)]
pub struct TerminalInfo {
    pub id: String,
    pub shell: String,
    pub working_directory: String,
}

