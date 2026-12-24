use super::*;
use serde::Deserialize;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;

/// Which kinds of entries a search returns.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchInclude {
    #[default]
    Files,
    Folders,
    All,
}

pub fn search_files(
    root: &str,
    query: &str,
    requested_limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    let ticket = begin_search(root)?;
    search_with_ticket(&ticket, query, requested_limit)
}

/// Searches folders, files or both in one pass over the index. The limit applies to each
/// kind, so many matching folders never push files out. Folders come first.
pub fn search_entries(
    root: &str,
    query: &str,
    include: SearchInclude,
    requested_limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    let ticket = begin_search(root)?;
    search_ticket_entries(&ticket, query, include, requested_limit)
}

/// Searches the in-memory index the ticket was started on. Once a newer search starts
/// on the same root, this returns a "superseded" error.
pub fn search_with_ticket(
    ticket: &SearchTicket,
    query: &str,
    requested_limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    search_ticket_entries(ticket, query, SearchInclude::Files, requested_limit)
}

fn search_ticket_entries(
    ticket: &SearchTicket,
    query: &str,
    include: SearchInclude,
    requested_limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    let handle = Arc::clone(&ticket.handle);
    let query = query.trim().replace('\\', "/").to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let limit = requested_limit.clamp(1, SEARCH_MAX_RESULTS);
    let id = ticket.id;
    let superseded = || handle.latest_search.load(Ordering::SeqCst) != id;

    let mut state = handle
        .state
        .lock()
        .map_err(|_| "Workspace index is unavailable".to_owned())?;
    let changes = {
        let mut pending = handle
            .pending
            .lock()
            .map_err(|_| "Workspace index is unavailable".to_owned())?;
        std::mem::take(&mut *pending)
    };
    let stale = state
        .built_at
        .map_or(true, |built| built.elapsed() > INDEX_MAX_AGE);
    if stale || changes.rebuild {
        let mut entries = Vec::new();
        if !collect_entries(&handle.root, &handle.root, &mut entries, &superseded) {
            restore_changes(&handle, changes);
            return Err(SUPERSEDED_MESSAGE.to_owned());
        }
        #[cfg(test)]
        handle.full_builds.fetch_add(1, Ordering::SeqCst);
        state.entries = entries;
        state.built_at = Some(Instant::now());
    } else if !changes.paths.is_empty() {
        if let Err(next) = apply_changes(
            &handle.root,
            &handle.root_key,
            &mut state.entries,
            &changes.paths,
            &superseded,
        ) {
            let rest = changes.paths[next..].to_vec();
            restore_changes(
                &handle,
                PendingChanges {
                    paths: rest,
                    rebuild: false,
                },
            );
            return Err(SUPERSEDED_MESSAGE.to_owned());
        }
    }

    // A trailing separator ("src/") still names the folder itself.
    let folder_query = query.trim_end_matches('/');
    let mut folders: Vec<(u8, &IndexedEntry)> = Vec::new();
    let mut files: Vec<(u8, &IndexedEntry)> = Vec::new();
    for (index, entry) in state.entries.iter().enumerate() {
        if index % SEARCH_CANCEL_STRIDE == 0 && superseded() {
            return Err(SUPERSEDED_MESSAGE.to_owned());
        }
        let (needle, matches) = if entry.is_dir {
            if include == SearchInclude::Files || folder_query.is_empty() {
                continue;
            }
            (folder_query, &mut folders)
        } else {
            if include == SearchInclude::Folders {
                continue;
            }
            (query.as_str(), &mut files)
        };
        if let Some(score) = match_score(entry, needle) {
            matches.push((score, entry));
        }
    }
    let mut results = ranked(folders, limit);
    results.extend(ranked(files, limit));
    Ok(results)
}

/// Lower is better: exact name, name prefix, name part, then path part.
fn match_score(entry: &IndexedEntry, needle: &str) -> Option<u8> {
    if entry.name_lower == needle {
        Some(0)
    } else if entry.name_lower.starts_with(needle) {
        Some(1)
    } else if entry.name_lower.contains(needle) {
        Some(2)
    } else if entry.relative_lower.contains(needle) {
        Some(3)
    } else {
        None
    }
}

fn ranked(mut matches: Vec<(u8, &IndexedEntry)>, limit: usize) -> Vec<WorkspaceEntry> {
    matches.sort_by(|left, right| {
        left.0
            .cmp(&right.0)
            .then_with(|| left.1.relative_lower.cmp(&right.1.relative_lower))
    });
    // A folder reached through an in-root link can be indexed twice after a change batch.
    matches.dedup_by(|left, right| left.1.is_dir && left.1.path == right.1.path);
    matches
        .into_iter()
        .take(limit)
        .map(|(_, entry)| WorkspaceEntry {
            name: entry.name.clone(),
            path: entry.path.clone(),
            is_dir: entry.is_dir,
            size: entry.size,
            extension: entry.extension.clone(),
        })
        .collect()
}
