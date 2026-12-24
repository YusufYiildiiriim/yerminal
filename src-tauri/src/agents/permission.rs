//! Permission level of a sub-agent: how much its agent program may do without asking. The level
//! becomes the profile's own flags for it (`permission_args`); a level is never lowered or raised
//! silently: a request that cannot be met is refused, and the one fallback below is reported.
//!
//! - `ask`: the program's default; no flags are added.
//! - `edits`: file edits are accepted without asking.
//! - `auto`: the program itself decides what it may do and what it asks about. A profile without
//!   flags for it runs as `edits`, never as `full`; the sub-agent then has the level `edits`.
//! - `full`: everything is accepted without asking.
//!
//! A sub-agent never gives a child a higher level than its own; a terminal the user opened has no
//! such bound.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// A permission level, lowest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Ask,
    Edits,
    Auto,
    Full,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Ask => "ask",
            Level::Edits => "edits",
            Level::Auto => "auto",
            Level::Full => "full",
        }
    }
}

/// Highest level a profile allows when it names none. A `max_permission` written in the profile
/// still binds.
pub const DEFAULT_MAX: Level = Level::Full;

/// Says that a profile runs `auto` as `edits`; shown in the help panel and the start's reply.
pub const AUTO_AS_EDITS_NOTE: &str = "this tool has no auto mode here, so auto runs as edits";

/// A profile's flags per level. A level without flags (missing or empty) is unsupported, except
/// that a missing `auto` falls back to `edits`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionArgs {
    #[serde(default)]
    pub edits: Option<Vec<String>>,
    #[serde(default)]
    pub auto: Option<Vec<String>>,
    #[serde(default)]
    pub full: Option<Vec<String>>,
}

impl PermissionArgs {
    /// The level a start with `level` really gets: `edits` for `auto` when it is missing here.
    pub fn effective(&self, level: Level) -> Level {
        match level {
            Level::Auto if self.auto.is_none() => Level::Edits,
            level => level,
        }
    }

    /// The flags of `level` after the fallback; `None` when it is unsupported or `ask`.
    pub fn flags(&self, level: Level) -> Option<&Vec<String>> {
        let flags = match self.effective(level) {
            Level::Ask => None,
            Level::Edits => self.edits.as_ref(),
            Level::Auto => self.auto.as_ref(),
            Level::Full => self.full.as_ref(),
        };
        flags.filter(|flags| !flags.is_empty())
    }
}

/// Environment variables a sub-agent start sets per permission level.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PermissionEnv {
    #[serde(default)]
    pub edits: BTreeMap<String, String>,
    #[serde(default)]
    pub auto: BTreeMap<String, String>,
    #[serde(default)]
    pub full: BTreeMap<String, String>,
}

impl PermissionEnv {
    /// Why these variables are unusable, or `None`.
    pub fn problem(&self) -> Option<String> {
        for level in [&self.edits, &self.auto, &self.full] {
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
}

impl NotAllowed {
    pub fn as_str(self) -> &'static str {
        match self {
            NotAllowed::AboveParent => "above_parent",
            NotAllowed::Ceiling => "ceiling",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PermissionError {
    /// The profile has no flags for the level.
    Unsupported,
    /// The level is above the profile's `max_permission`.
    AboveCeiling,
}

/// The flags for `level`. Checked in order: the tool supports it, it is within `max`.
pub fn args_for(level: Level, args: &PermissionArgs, max: Level) -> Result<Vec<String>, PermissionError> {
    if level == Level::Ask {
        return Ok(Vec::new());
    }
    let flags = args.flags(level).ok_or(PermissionError::Unsupported)?;
    if level > max {
        return Err(PermissionError::AboveCeiling);
    }
    Ok(flags.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn both() -> PermissionArgs {
        PermissionArgs { edits: Some(vec!["--e".into()]), auto: None, full: Some(vec!["--f".into()]) }
    }

    #[test]
    fn ask_adds_no_flags_even_without_any() {
        assert_eq!(args_for(Level::Ask, &PermissionArgs::default(), Level::Ask), Ok(vec![]));
    }

    #[test]
    fn a_level_without_flags_is_unsupported() {
        let none = PermissionArgs { edits: Some(vec![]), auto: None, full: None };
        assert_eq!(args_for(Level::Edits, &none, Level::Full), Err(PermissionError::Unsupported));
        assert_eq!(args_for(Level::Auto, &none, Level::Full), Err(PermissionError::Unsupported));
        assert_eq!(args_for(Level::Full, &none, Level::Full), Err(PermissionError::Unsupported));
    }

    #[test]
    fn a_missing_auto_runs_as_edits_and_an_empty_one_is_unsupported() {
        let mut args = both();
        assert_eq!(args.effective(Level::Auto), Level::Edits);
        assert_eq!(args_for(Level::Auto, &args, Level::Full), Ok(vec!["--e".to_owned()]));
        // The ceiling binds the level that was asked for.
        assert_eq!(args_for(Level::Auto, &args, Level::Edits), Err(PermissionError::AboveCeiling));
        args.auto = Some(vec!["--a".into()]);
        assert_eq!(args.effective(Level::Auto), Level::Auto);
        assert_eq!(args_for(Level::Auto, &args, Level::Auto), Ok(vec!["--a".to_owned()]));
        args.auto = Some(vec![]);
        assert_eq!(args_for(Level::Auto, &args, Level::Full), Err(PermissionError::Unsupported));
    }

    #[test]
    fn the_ceiling_is_checked() {
        let args = both();
        assert_eq!(args_for(Level::Edits, &args, Level::Edits), Ok(vec!["--e".to_owned()]));
        assert_eq!(args_for(Level::Full, &args, DEFAULT_MAX), Ok(vec!["--f".to_owned()]));
        assert_eq!(args_for(Level::Full, &args, Level::Edits), Err(PermissionError::AboveCeiling));
        assert_eq!(args_for(Level::Edits, &args, Level::Ask), Err(PermissionError::AboveCeiling));
    }

    #[test]
    fn levels_parse_lowercase_and_reject_others() {
        assert_eq!(serde_json::from_str::<Level>("\"full\"").unwrap(), Level::Full);
        assert_eq!(serde_json::from_str::<Level>("\"auto\"").unwrap(), Level::Auto);
        assert!(serde_json::from_str::<Level>("\"root\"").is_err());
        assert!(Level::Ask < Level::Edits && Level::Edits < Level::Auto && Level::Auto < Level::Full);
    }
}
