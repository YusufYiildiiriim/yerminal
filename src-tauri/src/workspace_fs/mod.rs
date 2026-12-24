use serde::Serialize;

mod file_io;
mod image_io;
mod index;
mod path;
mod scan;
mod search;
mod tree;
#[cfg(test)]
mod tests;

pub use file_io::{create_directory, read_text_file, write_text_file};
pub use image_io::read_image_file;
pub use index::{begin_search, record_changed_paths, SearchTicket};
pub use search::{search_entries, search_files, search_with_ticket, SearchInclude};
pub use tree::list_directory;

use index::*;
use path::*;
use scan::*;
use tree::*;

pub const MAX_PREVIEW_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: Option<u64>,
    pub extension: Option<String>,
}
