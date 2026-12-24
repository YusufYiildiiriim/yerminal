use std::fs;
use std::path::Path;

mod file_io;
mod folders;
mod image_io;
mod index;
mod links;
mod search;
mod tree;

use super::*;
use super::file_io::*;
use super::index::*;
use super::path::*;
use super::search::*;
use super::tree::*;

fn temp_root() -> (tempfile::TempDir, String) {
    let dir = tempfile::tempdir().expect("create temp directory");
    let root = dir.path().to_string_lossy().into_owned();
    (dir, root)
}

fn add_bytes(root: &Path, relative: &str, contents: &[u8]) {
    let path = root.join(relative);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture parent directory");
    }
    fs::write(path, contents).expect("write fixture file");
}

fn add_file(root: &Path, relative: &str, contents: &str) {
    add_bytes(root, relative, contents.as_bytes());
}

fn fixture_path(dir: &tempfile::TempDir, relative: &str) -> String {
    dir.path().join(relative).to_string_lossy().into_owned()
}

/// Creates a symlink, or returns false where the platform refuses (e.g.
/// Windows without Developer Mode / SeCreateSymbolicLinkPrivilege).
fn try_symlink(target: &Path, link: &Path, is_dir: bool) -> bool {
    #[cfg(unix)]
    {
        let _ = is_dir;
        std::os::unix::fs::symlink(target, link).is_ok()
    }
    #[cfg(windows)]
    {
        if is_dir {
            // Directory junctions need no privilege, unlike symlinks.
            std::os::windows::fs::symlink_dir(target, link).is_ok()
                || std::process::Command::new("cmd")
                    .arg("/C")
                    .arg("mklink")
                    .arg("/J")
                    .arg(link)
                    .arg(target)
                    .output()
                    .is_ok_and(|output| output.status.success())
        } else {
            std::os::windows::fs::symlink_file(target, link).is_ok()
        }
    }
}
