use std::sync::{Arc, Mutex, MutexGuard};
use git2::Oid;

/// Repositories whose sorted HEAD walk is kept between history pages. Each entry holds every commit id
/// of one walk, so the bound keeps memory small while paging a repository the user is looking at.
const CAPACITY: usize = 4;

static SHARED: Mutex<WalkCache> = Mutex::new(WalkCache::new(CAPACITY));

/// Identifies one sorted walk. A walk depends only on HEAD, but the upstream is part of the key so a
/// change to either one reads the history again.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct WalkKey {
    pub path: String,
    pub head: Oid,
    pub upstream: Option<Oid>,
}

/// Least-recently-used cache of sorted walks. Most recent first.
pub(super) struct WalkCache {
    capacity: usize,
    entries: Vec<(WalkKey, Arc<Vec<Oid>>)>,
}

impl WalkCache {
    pub(super) const fn new(capacity: usize) -> Self {
        Self { capacity, entries: Vec::new() }
    }

    /// Returns the cached walk for `key` and marks it most recently used.
    pub(super) fn get(&mut self, key: &WalkKey) -> Option<Arc<Vec<Oid>>> {
        let index = self.entries.iter().position(|(cached, _)| cached == key)?;
        let entry = self.entries.remove(index);
        let walk = Arc::clone(&entry.1);
        self.entries.insert(0, entry);
        Some(walk)
    }

    /// Stores a freshly walked history, evicting the least recently used entries beyond the capacity.
    pub(super) fn put(&mut self, key: WalkKey, oids: Vec<Oid>) -> Arc<Vec<Oid>> {
        let walk = Arc::new(oids);
        self.entries.retain(|(cached, _)| cached != &key);
        self.entries.insert(0, (key, Arc::clone(&walk)));
        self.entries.truncate(self.capacity);
        walk
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.entries.len()
    }
}

/// The process-wide cache behind `history`. A poisoned lock still holds a consistent cache, so it is reused.
pub(super) fn shared() -> MutexGuard<'static, WalkCache> {
    SHARED.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}
