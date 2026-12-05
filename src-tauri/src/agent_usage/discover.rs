//! Lists the `.jsonl` log files whose modification time falls inside the usage window.

use super::MAX_DEPTH;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub(super) struct Candidate {
    pub(super) path: PathBuf,
    pub(super) size: u64,
    pub(super) mtime_ms: i64,
}

fn system_time_ms(time: std::time::SystemTime) -> i64 {
    time.duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

/// Recursively lists `.jsonl` files whose mtime is inside the window. Older
/// files are skipped before they are opened. At the top level the result is
/// capped to the `limit` newest files, so a huge log tree cannot exhaust the cache.
pub(super) fn collect_jsonl(dir: &Path, accept: fn(&str) -> bool, cutoff_ms: i64, depth: usize, out: &mut Vec<Candidate>, limit: usize) -> io::Result<()> {
    collect_jsonl_walk(dir, accept, cutoff_ms, depth, out)?;
    if depth == 0 && out.len() > limit {
        out.sort_by(|a, b| b.mtime_ms.cmp(&a.mtime_ms));
        out.truncate(limit);
    }
    Ok(())
}

fn collect_jsonl_walk(dir: &Path, accept: fn(&str) -> bool, cutoff_ms: i64, depth: usize, out: &mut Vec<Candidate>) -> io::Result<()> {
    if depth > MAX_DEPTH {
        return Ok(());
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else { continue };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            let _ = collect_jsonl_walk(&path, accept, cutoff_ms, depth + 1, out);
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if !file_type.is_file() || !name.ends_with(".jsonl") || !accept(name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let mtime_ms = meta.modified().map(system_time_ms).unwrap_or(0);
        if mtime_ms < cutoff_ms {
            continue;
        }
        out.push(Candidate { path, size: meta.len(), mtime_ms });
    }
    Ok(())
}

pub(super) fn is_codex_name(name: &str) -> bool {
    name.starts_with("rollout-")
}

pub(super) fn accept_any(_: &str) -> bool {
    true
}
