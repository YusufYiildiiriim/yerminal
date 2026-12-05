//! Finds the newest rate-limit reading near the end of a Codex log by scanning backwards.

use super::cache::AgentUsageCache;
use super::parse::parse_codex_line;
use super::types::CodexEvent;
use super::{TAIL_CHUNK, TAIL_MAX_BYTES};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

fn rate_event_in(bytes: &[u8]) -> Option<CodexEvent> {
    if !bytes.windows(11).any(|window| window == b"rate_limits") {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    parse_codex_line(text).filter(|event| event.rate.is_some())
}

/// Scans backwards from the end of a file in `chunk`-sized reads and returns the
/// newest token_count event that carries rate limits. Stops after `max_bytes`.
pub fn last_rate_in_file(path: &Path, chunk: u64, max_bytes: u64) -> io::Result<Option<CodexEvent>> {
    let mut file = File::open(path)?;
    let size = file.metadata()?.len();
    let chunk = chunk.max(1);
    let mut end = size;
    let mut budget = max_bytes;
    // Bytes after the first newline of the block read before this one. They
    // belong to the line that starts inside the next (earlier) block.
    let mut carry: Vec<u8> = Vec::new();

    while end > 0 && budget > 0 {
        let step = chunk.min(end).min(budget);
        let start = end - step;
        file.seek(SeekFrom::Start(start))?;
        let mut combined = vec![0u8; step as usize];
        file.read_exact(&mut combined)?;
        combined.extend_from_slice(&carry);
        budget -= step;

        let mut pieces: Vec<&[u8]> = combined.split(|byte| *byte == b'\n').collect();
        let head = pieces.remove(0).to_vec();
        for piece in pieces.iter().rev() {
            if let Some(event) = rate_event_in(piece) {
                return Ok(Some(event));
            }
        }
        carry = head;
        end = start;
    }

    if end == 0 {
        return Ok(rate_event_in(&carry));
    }
    Ok(None)
}

pub(super) fn cached_rate_tail(cache: &mut AgentUsageCache, path: &Path, size: u64) -> Option<CodexEvent> {
    if let Some((seen_size, event)) = cache.rate_tails.get(path) {
        if *seen_size == size {
            return event.clone();
        }
    }
    let event = last_rate_in_file(path, TAIL_CHUNK, TAIL_MAX_BYTES).ok().flatten();
    cache.rate_tails.insert(path.to_path_buf(), (size, event.clone()));
    event
}
