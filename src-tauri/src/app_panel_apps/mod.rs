//! Apps of the right dock: the ready-made catalog (browser `--app` windows) and the user's own
//! apps (any local `.exe`, added once with a name).
//!
//! Safety: the page never supplies an executable path; it types the arguments only when it saves
//! or edits an app, and they are checked here (length, no control characters). A custom app is added by
//! a native file picker that this side opens; the chosen path is checked here and kept here
//! (`Pending`), and the page only sends the display name afterwards. `app_panel_open` takes a
//! registered id and nothing else: a ready-made id launches its fixed url in the user's browser,
//! a custom id launches the stored path with its stored arguments (plain text, split here by the
//! Windows quoting rules, handed over as an argument list, never through a shell). The registry is a small JSON file
//! in the app data folder; entries that do not pass the path check are ignored when loaded, so a
//! hand-edited file cannot point the launcher at a relative, network or device path.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

mod catalog;
mod commands;
mod edit;
mod store;
mod store_types;
mod validate;

pub use catalog::*;
pub use commands::*;
pub use edit::*;
pub use store::*;
pub use store_types::*;
pub use validate::*;

#[cfg(test)]
mod tests;
