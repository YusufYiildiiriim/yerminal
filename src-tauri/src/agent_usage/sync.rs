//! Incremental reading of one log file: complete lines only, with bounded line length.

use super::cache::AgentUsageCache;
use super::types::Source;
use super::MAX_LINE_BYTES;
use chrono::TimeZone;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

/// Reads complete lines appended since the last call. A trailing line without
/// a newline is left for the next call, so a half-written record is never parsed.
pub fn sync_file<Tz: TimeZone>(
    cache: &mut AgentUsageCache,
    path: &Path,
    source: Source,
    tz: &Tz,
) -> io::Result<()> {
    let len = fs::metadata(path)?.len();
    if cache.files.get(path).is_some_and(|file| len < file.offset) {
        cache.files.remove(path);
    }
    let offset = cache.files.get(path).map_or(0, |file| file.offset);
    if len <= offset {
        return Ok(());
    }

    cache.opens += 1;
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(offset))?;
    let mut reader = BufReader::new(file);
    let entry = cache.files.entry(path.to_path_buf()).or_default();
    let mut buf = Vec::new();
    loop {
        match read_bounded_line(&mut reader, &mut buf, MAX_LINE_BYTES)? {
            None | Some(BoundedLine::Partial) => break,
            Some(BoundedLine::Oversized { len }) => entry.offset += len,
            Some(BoundedLine::Complete { len }) => {
                entry.offset += len;
                if let Ok(text) = std::str::from_utf8(&buf) {
                    entry.ingest_line(source, text.trim_end(), tz);
                }
            }
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum BoundedLine {
    /// A full line (newline included in `len`) whose bytes are in the buffer.
    Complete { len: u64 },
    /// A full line longer than the limit; its bytes were consumed but not stored.
    Oversized { len: u64 },
    /// End of file before a newline: the caller must leave it for the next sync.
    Partial,
}

/// Reads one line into `buf` without ever holding more than `max` bytes of it.
/// Returns `None` at a clean end of file.
fn read_bounded_line<R: BufRead>(reader: &mut R, buf: &mut Vec<u8>, max: usize) -> io::Result<Option<BoundedLine>> {
    buf.clear();
    let mut consumed: u64 = 0;
    let mut oversized = false;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok(if consumed == 0 { None } else { Some(BoundedLine::Partial) });
        }
        let (take, found_newline) = match available.iter().position(|byte| *byte == b'\n') {
            Some(position) => (position + 1, true),
            None => (available.len(), false),
        };
        if !oversized {
            if buf.len() + take > max {
                oversized = true;
                buf.clear();
            } else {
                buf.extend_from_slice(&available[..take]);
            }
        }
        reader.consume(take);
        consumed += take as u64;
        if found_newline {
            return Ok(Some(if oversized {
                BoundedLine::Oversized { len: consumed }
            } else {
                BoundedLine::Complete { len: consumed }
            }));
        }
    }
}
