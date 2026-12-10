//! Windows `canonicalize` returns verbatim paths (`\\?\C:\x`). They are valid but ugly and leak into
//! terminal titles, the explorer and Git roots, so every canonical path that is shown or handed to a
//! shell goes through here.

use std::io;
use std::path::{Path, PathBuf};

/// Longest path that is safe to hand back without the verbatim prefix (the classic MAX_PATH limit).
const MAX_PLAIN_PATH: usize = 259;

/// Removes the Windows verbatim prefix: `\\?\C:\x` becomes `C:\x`, `\\?\UNC\server\share` becomes
/// `\\server\share`. Other paths, and paths too long to work without the prefix, are returned unchanged.
pub fn strip_verbatim_prefix(path: &str) -> String {
    let plain = if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
        if unc.is_empty() {
            return path.to_owned();
        }
        format!(r"\\{unc}")
    } else if let Some(dos) = path.strip_prefix(r"\\?\") {
        let bytes = dos.as_bytes();
        let is_drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
        if !is_drive {
            return path.to_owned();
        }
        dos.to_owned()
    } else {
        return path.to_owned();
    };
    if plain.chars().count() > MAX_PLAIN_PATH {
        return path.to_owned();
    }
    plain
}

/// `Path` flavour of [`strip_verbatim_prefix`].
pub fn simplified(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if text.starts_with(r"\\?\") {
        PathBuf::from(strip_verbatim_prefix(&text))
    } else {
        path.to_path_buf()
    }
}

/// `std::fs::canonicalize` without the verbatim prefix.
pub fn canonicalize(path: &Path) -> io::Result<PathBuf> {
    path.canonicalize().map(|resolved| simplified(&resolved))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_drive_prefix() {
        assert_eq!(strip_verbatim_prefix(r"\\?\C:\repo\.github"), r"C:\repo\.github");
    }

    #[test]
    fn strips_unc_prefix() {
        assert_eq!(
            strip_verbatim_prefix(r"\\?\UNC\server\share\dir"),
            r"\\server\share\dir"
        );
    }

    #[test]
    fn leaves_plain_paths_alone() {
        assert_eq!(strip_verbatim_prefix(r"C:\repo"), r"C:\repo");
        assert_eq!(strip_verbatim_prefix("/home/user"), "/home/user");
        assert_eq!(strip_verbatim_prefix(r"\\server\share"), r"\\server\share");
    }

    #[test]
    fn leaves_empty_and_non_drive_verbatim_alone() {
        assert_eq!(strip_verbatim_prefix(""), "");
        assert_eq!(strip_verbatim_prefix(r"\\?\UNC\"), r"\\?\UNC\");
        assert_eq!(strip_verbatim_prefix(r"\\?\Volume{1}\x"), r"\\?\Volume{1}\x");
    }

    #[test]
    fn keeps_prefix_for_paths_beyond_max_path() {
        let long = format!(r"\\?\C:\{}", "a".repeat(300));
        assert_eq!(strip_verbatim_prefix(&long), long);
    }

    #[test]
    fn simplified_path_and_canonicalize_have_no_prefix() {
        let dir = tempfile::tempdir().expect("temp dir");
        let resolved = canonicalize(dir.path()).expect("canonicalize");
        assert!(!resolved.to_string_lossy().starts_with(r"\\?\"));
        assert!(resolved.is_dir());
    }
}
