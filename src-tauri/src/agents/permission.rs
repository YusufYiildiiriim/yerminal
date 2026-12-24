//! Permission level of a sub-agent: how much its agent program may do without asking. The level
//! becomes the profile's own flags for it (`permission_args`); a level is never lowered or raised
//! silently, a request that cannot be met is refused.
//!
//! - `ask`: the program's default; no flags are added.
//! - `edits`: file edits are accepted without asking.
//! - `full`: everything is accepted without asking. Only in an isolated folder: a path with a
//!   `.temp` component or a linked Git worktree.
//!
//! A sub-agent never gives a child a higher level than its own; a terminal the user opened has no
//! such bound.

use std::path::Path;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// A permission level, lowest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Ask,
    Edits,
    Full,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Ask => "ask",
            Level::Edits => "edits",
            Level::Full => "full",
        }
    }
}

/// Highest level a profile allows when it names none. A `max_permission` written in the profile
/// still binds.
pub const DEFAULT_MAX: Level = Level::Full;

/// A profile's flags per level. A level without flags (missing or empty) is unsupported.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionArgs {
    #[serde(default)]
    pub edits: Option<Vec<String>>,
    #[serde(default)]
    pub full: Option<Vec<String>>,
}

/// Environment variables a sub-agent start sets per permission level.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionEnv {
    #[serde(default)]
    pub edits: BTreeMap<String, String>,
    #[serde(default)]
    pub full: BTreeMap<String, String>,
}

impl PermissionEnv {
    /// Why these variables are unusable, or `None`.
    pub fn problem(&self) -> Option<String> {
        for level in [&self.edits, &self.full] {
            if level.len() > 8 {
                return Some("`permission_env` levels may hold at most 8 variables".to_owned());
            }
            for (name, value) in level {
                let well_formed = name.len() <= 64
                    && name.starts_with(|c: char| c.is_ascii_uppercase() || c == '_')
                    && name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
                if !well_formed || name == "PATH" || name.starts_with("YERMINAL_") {
                    return Some(format!("`permission_env` name \"{name}\" is not allowed"));
                }
                if value.len() > 1024 {
                    return Some(format!("`permission_env` value of \"{name}\" is longer than 1024 bytes"));
                }
            }
        }
        None
    }
}

/// Why a level is not allowed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotAllowed {
    /// Above the level of the sub-agent that asks.
    AboveParent,
    /// Above the profile's `max_permission`.
    Ceiling,
    /// `full` outside an isolated folder.
    NotIsolated,
}

impl NotAllowed {
    pub fn as_str(self) -> &'static str {
        match self {
            NotAllowed::AboveParent => "above_parent",
            NotAllowed::Ceiling => "ceiling",
            NotAllowed::NotIsolated => "not_isolated",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PermissionError {
    /// The profile has no flags for the level.
    Unsupported,
    NotAllowed(NotAllowed),
}

/// The flags for `level`. Checked in order: the tool supports it, it is within `max`, and `full`
/// runs in an isolated folder (`isolated` is only asked for `full`).
pub fn args_for(
    level: Level,
    args: &PermissionArgs,
    max: Level,
    isolated: impl FnOnce() -> bool,
) -> Result<Vec<String>, PermissionError> {
    let flags = match level {
        Level::Ask => return Ok(Vec::new()),
        Level::Edits => args.edits.as_ref(),
        Level::Full => args.full.as_ref(),
    };
    let flags = flags.filter(|flags| !flags.is_empty()).ok_or(PermissionError::Unsupported)?;
    if level > max {
        return Err(PermissionError::NotAllowed(NotAllowed::Ceiling));
    }
    if level == Level::Full && !isolated() {
        return Err(PermissionError::NotAllowed(NotAllowed::NotIsolated));
    }
    Ok(flags.clone())
}

fn is_temp_component(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy();
    if cfg!(windows) {
        name.eq_ignore_ascii_case(".temp")
    } else {
        name == ".temp"
    }
}

/// Whether the canonical folder `path` is isolated from the main checkout: one of its components
/// is `.temp`, or it lies in a linked Git worktree.
pub fn is_isolated(path: &Path) -> bool {
    let in_temp = path.components().any(|component| match component {
        std::path::Component::Normal(name) => is_temp_component(name),
        _ => false,
    });
    in_temp || git2::Repository::discover(path).is_ok_and(|repo| repo.is_worktree())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both() -> PermissionArgs {
        PermissionArgs { edits: Some(vec!["--e".into()]), full: Some(vec!["--f".into()]) }
    }

    #[test]
    fn ask_adds_no_flags_even_without_any() {
        assert_eq!(args_for(Level::Ask, &PermissionArgs::default(), Level::Ask, || false), Ok(vec![]));
    }

    #[test]
    fn a_level_without_flags_is_unsupported() {
        let none = PermissionArgs { edits: Some(vec![]), full: None };
        assert_eq!(args_for(Level::Edits, &none, Level::Full, || true), Err(PermissionError::Unsupported));
        assert_eq!(args_for(Level::Full, &none, Level::Full, || true), Err(PermissionError::Unsupported));
    }

    #[test]
    fn the_ceiling_and_isolation_are_checked() {
        let args = both();
        assert_eq!(args_for(Level::Edits, &args, Level::Edits, || false), Ok(vec!["--e".to_owned()]));
        assert_eq!(args_for(Level::Full, &args, DEFAULT_MAX, || true), Ok(vec!["--f".to_owned()]));
        assert_eq!(
            args_for(Level::Full, &args, Level::Edits, || true),
            Err(PermissionError::NotAllowed(NotAllowed::Ceiling))
        );
        assert_eq!(
            args_for(Level::Edits, &args, Level::Ask, || true),
            Err(PermissionError::NotAllowed(NotAllowed::Ceiling))
        );
        assert_eq!(
            args_for(Level::Full, &args, Level::Full, || false),
            Err(PermissionError::NotAllowed(NotAllowed::NotIsolated))
        );
        assert_eq!(args_for(Level::Full, &args, Level::Full, || true), Ok(vec!["--f".to_owned()]));
    }

    #[test]
    fn levels_parse_lowercase_and_reject_others() {
        assert_eq!(serde_json::from_str::<Level>("\"full\"").unwrap(), Level::Full);
        assert!(serde_json::from_str::<Level>("\"root\"").is_err());
        assert!(Level::Ask < Level::Edits && Level::Edits < Level::Full);
    }

    #[test]
    fn a_temp_folder_is_isolated_and_a_plain_folder_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert!(!is_isolated(&plain));
        let temp = dir.path().join(".temp").join("work");
        std::fs::create_dir_all(&temp).unwrap();
        assert!(is_isolated(&temp));
        if cfg!(windows) {
            assert!(is_isolated(&dir.path().join(".TEMP").join("work")));
        }
    }

    #[test]
    fn a_linked_worktree_is_isolated_and_the_main_checkout_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("main");
        let repo = git2::Repository::init(&main).unwrap();
        let signature = git2::Signature::now("t", "t@example.com").unwrap();
        let tree_id = repo.index().unwrap().write_tree().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        repo.commit(Some("HEAD"), &signature, &signature, "init", &tree, &[]).unwrap();
        let sub = main.join("src");
        std::fs::create_dir_all(&sub).unwrap();
        assert!(!is_isolated(&main));
        assert!(!is_isolated(&sub));
        let linked = dir.path().join("linked");
        repo.worktree("linked", &linked, None).unwrap();
        assert!(is_isolated(&linked));
    }
}
