//! Source references of the UI index (`src/a.tsx:42`) and the check that finds the ones that no
//! longer point at what they pointed at.

use std::path::{Component, Path};

use sha2::{Digest, Sha256};

use super::index::{StaleReason, UiIndex};
use super::{hex, DesignError};

/// Files above this size are never read (a reference into one is left as it is).
pub const MAX_SOURCE_BYTES: u64 = 2 * 1024 * 1024;

/// Splits `relative/path:line` and checks it: a relative path without `..`, a line from 1.
/// Returns the path with `/` separators and the line.
pub fn parse_ref(reference: &str) -> Result<(String, u32), DesignError> {
    let bad = |m: &str| DesignError::BadInput(format!("ref must look like src/a.tsx:42: {m}"));
    let (path, line) = reference.trim().rsplit_once(':').ok_or_else(|| bad("no `:line`"))?;
    let line: u32 = line.parse().map_err(|_| bad("the line is not a number"))?;
    if line < 1 {
        return Err(bad("lines start at 1"));
    }
    let path = path.replace('\\', "/");
    let looks_absolute = path.starts_with('/') || path.contains(':') || Path::new(&path).is_absolute();
    if path.is_empty() || looks_absolute || path.chars().any(char::is_control) {
        return Err(bad("the path must be relative to the project folder"));
    }
    if Path::new(&path).components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(bad("`..` is not allowed"));
    }
    Ok((path, line))
}

/// Hash of a source line: sha256 of the trimmed text, as hex.
pub fn line_hash(line: &str) -> String {
    hex(&Sha256::digest(line.trim().as_bytes()))
}

/// What reading a referenced line gave.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RefLine {
    Hash(String),
    MissingFile,
    MissingLine,
    TooLarge,
}

/// Reads line `line` (from 1) of `root/path`.
pub fn read_ref_line(root: &Path, path: &str, line: u32) -> RefLine {
    let full = root.join(path);
    match std::fs::metadata(&full) {
        Ok(meta) if meta.is_file() => {
            if meta.len() > MAX_SOURCE_BYTES {
                return RefLine::TooLarge;
            }
        }
        _ => return RefLine::MissingFile,
    }
    let Ok(bytes) = std::fs::read(&full) else { return RefLine::MissingFile };
    let text = String::from_utf8_lossy(&bytes);
    match text.lines().nth(line as usize - 1) {
        Some(found) => RefLine::Hash(line_hash(found)),
        None => RefLine::MissingLine,
    }
}

/// Marks every linked element whose reference no longer matches `moved`, and clears an earlier
/// `moved` mark that matches again. Files larger than [`MAX_SOURCE_BYTES`] are not read. Returns
/// whether anything changed.
pub fn check_refs(root: &Path, index: &mut UiIndex) -> bool {
    let mut changed = false;
    for element in index.elements.values_mut() {
        let Some(reference) = element.reference.clone() else { continue };
        let result = match parse_ref(&reference) {
            Ok((path, line)) => read_ref_line(root, &path, line),
            Err(_) => RefLine::MissingFile,
        };
        let matches = match &result {
            RefLine::TooLarge => continue,
            RefLine::Hash(hash) => element.ref_hash.as_ref() == Some(hash),
            RefLine::MissingFile | RefLine::MissingLine => false,
        };
        if matches {
            if element.stale && element.stale_reason == Some(StaleReason::Moved) {
                element.stale = false;
                element.stale_reason = None;
                changed = true;
            }
        } else if !(element.stale && element.stale_reason == Some(StaleReason::Moved)) {
            element.stale = true;
            element.stale_reason = Some(StaleReason::Moved);
            changed = true;
        }
    }
    changed
}
