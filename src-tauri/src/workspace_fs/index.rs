use super::*;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub(super) const SEARCH_MAX_DEPTH: usize = 64;
pub(super) const SEARCH_MAX_DIRECTORIES: usize = 5_000;
pub(super) const SEARCH_MAX_ENTRIES: usize = 250_000;
pub(super) const SEARCH_MAX_RESULTS: usize = 100;
pub(super) const SEARCH_CANCEL_STRIDE: usize = 4_096;
pub(super) const INDEX_MAX_PENDING: usize = 512;
/// Safety net for roots that are not watched: a stale index is rebuilt after this.
pub(super) const INDEX_MAX_AGE: Duration = Duration::from_secs(60);
/// Number of workspace roots kept in memory; the least recently used one is dropped.
pub(super) const MAX_INDEXED_ROOTS: usize = 4;
pub(super) const SUPERSEDED_MESSAGE: &str = "Workspace search was superseded";

/// A file or folder below an indexed root. The root itself is not an entry.
pub(super) struct IndexedEntry {
    pub(super) key: String,
    pub(super) name: String,
    pub(super) name_lower: String,
    pub(super) relative_lower: String,
    pub(super) path: String,
    pub(super) extension: Option<String>,
    pub(super) is_dir: bool,
    /// Missing for folders.
    pub(super) size: Option<u64>,
}

#[derive(Default)]
pub(super) struct PendingChanges {
    pub(super) paths: Vec<String>,
    pub(super) rebuild: bool,
}

#[derive(Default)]
pub(super) struct RootIndex {
    pub(super) entries: Vec<IndexedEntry>,
    pub(super) built_at: Option<Instant>,
}

pub(super) struct IndexHandle {
    pub(super) root: PathBuf,
    pub(super) root_key: String,
    pub(super) latest_search: AtomicU64,
    pub(super) last_used: AtomicU64,
    /// Counts full walks; tests use it to prove changes are applied incrementally.
    #[cfg(test)]
    pub(super) full_builds: AtomicU64,
    pub(super) pending: Mutex<PendingChanges>,
    pub(super) state: Mutex<RootIndex>,
}

type RootIndexes = OnceLock<Mutex<HashMap<String, Arc<IndexHandle>>>>;

#[cfg(not(test))]
fn root_indexes() -> &'static RootIndexes {
    static ROOT_INDEXES: RootIndexes = OnceLock::new();
    &ROOT_INDEXES
}

/// Each test thread gets its own registry, so parallel tests cannot evict each other's roots.
#[cfg(test)]
fn root_indexes() -> &'static RootIndexes {
    thread_local! {
        static ROOT_INDEXES: &'static RootIndexes = Box::leak(Box::new(OnceLock::new()));
    }
    ROOT_INDEXES.with(|indexes| *indexes)
}

pub(super) static LRU_CLOCK: AtomicU64 = AtomicU64::new(1);

/// Case-insensitive, separator-normalized key used to match watcher paths against
/// indexed roots. Strips the verbatim `\\?\` prefix that canonicalization adds.
pub(super) fn path_key(path: &str) -> String {
    let trimmed = path.strip_prefix(r"\\?\").unwrap_or(path);
    trimmed
        .replace('/', "\\")
        .to_lowercase()
        .trim_end_matches('\\')
        .to_owned()
}

pub(super) fn key_is_within(key: &str, root_key: &str) -> bool {
    key == root_key
        || key
            .strip_prefix(root_key)
            .is_some_and(|rest| rest.starts_with('\\'))
}

pub(super) fn index_handle(root: &str) -> Result<Arc<IndexHandle>, String> {
    let canonical = canonical_root(root)?;
    let key = path_key(&canonical.to_string_lossy());
    let indexes = root_indexes().get_or_init(|| Mutex::new(HashMap::new()));
    let mut indexes = indexes
        .lock()
        .map_err(|_| "Workspace index is unavailable".to_owned())?;
    if !indexes.contains_key(&key) && indexes.len() >= MAX_INDEXED_ROOTS {
        // Dropping a root only costs one rebuild if it is searched again.
        let oldest = indexes
            .iter()
            .min_by_key(|(_, handle)| handle.last_used.load(Ordering::SeqCst))
            .map(|(key, _)| key.clone());
        if let Some(oldest) = oldest {
            indexes.remove(&oldest);
        }
    }
    let handle = indexes.entry(key.clone()).or_insert_with(|| {
        Arc::new(IndexHandle {
            root: canonical,
            root_key: key,
            latest_search: AtomicU64::new(0),
            last_used: AtomicU64::new(0),
            #[cfg(test)]
            full_builds: AtomicU64::new(0),
            pending: Mutex::new(PendingChanges::default()),
            state: Mutex::new(RootIndex::default()),
        })
    });
    handle
        .last_used
        .store(LRU_CLOCK.fetch_add(1, Ordering::SeqCst), Ordering::SeqCst);
    Ok(Arc::clone(handle))
}

#[cfg(test)]
pub(super) fn indexed_root_count() -> usize {
    root_indexes()
        .get()
        .and_then(|indexes| indexes.lock().ok().map(|indexes| indexes.len()))
        .unwrap_or(0)
}

/// Starts a search for `root` and returns its ticket. Starting a newer search on the
/// same root supersedes every older one, which then stops early and reports an error.
pub fn begin_search(root: &str) -> Result<SearchTicket, String> {
    let handle = index_handle(root)?;
    let id = handle.latest_search.fetch_add(1, Ordering::SeqCst) + 1;
    Ok(SearchTicket { handle, id })
}

/// A started search. It holds its index handle, so eviction of the root from the
/// registry cannot separate the ticket from the counter that supersedes it.
pub struct SearchTicket {
    pub(super) handle: Arc<IndexHandle>,
    pub(super) id: u64,
}

/// Queues changed paths from a watcher batch for every indexed root they touch.
/// Cheap: no disk access; the next search applies the changes.
pub fn record_changed_paths(paths: &[String]) {
    let Some(indexes) = root_indexes().get() else {
        return;
    };
    let Ok(indexes) = indexes.lock() else {
        return;
    };
    for handle in indexes.values() {
        let Ok(mut pending) = handle.pending.lock() else {
            continue;
        };
        for path in paths {
            if pending.rebuild {
                break;
            }
            if key_is_within(&path_key(path), &handle.root_key) {
                pending.paths.push(path.clone());
                if pending.paths.len() > INDEX_MAX_PENDING {
                    pending.paths.clear();
                    pending.rebuild = true;
                }
            }
        }
    }
}

/// Puts changes that were not applied back in the queue, so the index stays consistent
/// without a rebuild.
pub(super) fn restore_changes(handle: &IndexHandle, changes: PendingChanges) {
    let Ok(mut pending) = handle.pending.lock() else {
        return;
    };
    if changes.rebuild {
        pending.rebuild = true;
    }
    let mut restored = changes.paths;
    restored.append(&mut pending.paths);
    pending.paths = restored;
    if pending.paths.len() > INDEX_MAX_PENDING {
        pending.paths.clear();
        pending.rebuild = true;
    }
}

