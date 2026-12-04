use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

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

fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let path = Path::new(root)
        .canonicalize()
        .map_err(|error| format!("Cannot open workspace folder: {error}"))?;
    if !path.is_dir() {
        return Err("Workspace root is not a folder".to_owned());
    }
    Ok(path)
}

fn same_component(left: &Component<'_>, right: &Component<'_>) -> bool {
    let left = left.as_os_str().to_string_lossy();
    let right = right.as_os_str().to_string_lossy();
    #[cfg(windows)]
    {
        left.eq_ignore_ascii_case(&right)
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}

fn is_within_root(root: &Path, path: &Path) -> bool {
    let mut root_parts = root.components();
    let mut path_parts = path.components();
    loop {
        match (root_parts.next(), path_parts.next()) {
            (None, _) => return true,
            (Some(_), None) => return false,
            (Some(root_part), Some(path_part)) if same_component(&root_part, &path_part) => {}
            _ => return false,
        }
    }
}

fn canonical_scoped_path(root: &Path, requested_path: &str) -> Result<PathBuf, String> {
    let candidate = match Path::new(requested_path).canonicalize() {
        Ok(path) => path,
        // A missing item is not an access failure: the explorer silently drops
        // entries reported with this marker instead of showing an error banner
        // ("Workspace item no longer exists"). Access failures such as
        // permission errors keep the generic message and the Retry button.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("Workspace item no longer exists: {error}"))
        }
        Err(error) => return Err(format!("Cannot access workspace item: {error}")),
    };
    if !is_within_root(root, &candidate) {
        return Err("Workspace item is outside the included folder".to_owned());
    }
    Ok(candidate)
}

/// True for entries that can point elsewhere: symlinks, and on Windows any
/// reparse point (junctions). Only these are resolved and checked against the root.
fn is_link_like(item: &fs::DirEntry) -> bool {
    if item.file_type().is_ok_and(|file_type| file_type.is_symlink()) {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        item.metadata()
            .is_ok_and(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Path to list for one directory entry. Plain entries keep their own path, which
/// is already under the canonical directory, so they are not canonicalized (that
/// is one filesystem round-trip per entry). Links are resolved and must stay
/// inside the root, otherwise the entry is skipped.
fn child_entry_path(root: &Path, item: &fs::DirEntry) -> Option<PathBuf> {
    if !is_link_like(item) {
        return Some(item.path());
    }
    match item.path().canonicalize() {
        Ok(path) if is_within_root(root, &path) => Some(path),
        _ => None,
    }
}

pub fn list_directory(root: &str, path: &str) -> Result<Vec<WorkspaceEntry>, String> {
    let root = canonical_root(root)?;
    let requested_path = if path.trim().is_empty() {
        root.to_string_lossy().into_owned()
    } else {
        path.to_owned()
    };
    let directory = canonical_scoped_path(&root, &requested_path)?;
    if !directory.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }

    let iterator = match fs::read_dir(&directory) {
        Ok(iterator) => iterator,
        // The folder vanished between canonicalization and read_dir.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("Workspace item no longer exists: {error}"))
        }
        Err(error) => return Err(format!("Cannot read workspace folder: {error}")),
    };
    let mut entries = Vec::new();
    for item in iterator {
        let item = item.map_err(|error| format!("Cannot read workspace entry: {error}"))?;
        let Some(entry_path) = child_entry_path(&root, &item) else {
            continue;
        };
        let metadata = match fs::metadata(&entry_path) {
            Ok(metadata) => metadata,
            Err(_) => continue,
        };
        if !metadata.is_dir() && !metadata.is_file() {
            continue;
        }
        let name = item.file_name().to_string_lossy().into_owned();
        let extension = entry_path
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase());
        entries.push(WorkspaceEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            is_dir: metadata.is_dir(),
            size: if metadata.is_file() {
                Some(metadata.len())
            } else {
                None
            },
            extension,
        });
    }
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

fn ignored_search_directory(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | "coverage"
            | ".next"
            | ".turbo"
            | ".venv"
            | "venv"
    )
}

const SEARCH_MAX_DEPTH: usize = 64;
const SEARCH_MAX_DIRECTORIES: usize = 5_000;
const SEARCH_MAX_ENTRIES: usize = 250_000;
const SEARCH_MAX_RESULTS: usize = 100;
const SEARCH_CANCEL_STRIDE: usize = 4_096;
const INDEX_MAX_PENDING: usize = 512;
/// Safety net for roots that are not watched: a stale index is rebuilt after this.
const INDEX_MAX_AGE: Duration = Duration::from_secs(60);
/// Number of workspace roots kept in memory; the least recently used one is dropped.
const MAX_INDEXED_ROOTS: usize = 4;
const SUPERSEDED_MESSAGE: &str = "Workspace search was superseded";

struct IndexedFile {
    key: String,
    name: String,
    name_lower: String,
    relative_lower: String,
    path: String,
    extension: Option<String>,
    size: u64,
}

#[derive(Default)]
struct PendingChanges {
    paths: Vec<String>,
    rebuild: bool,
}

#[derive(Default)]
struct RootIndex {
    files: Vec<IndexedFile>,
    built_at: Option<Instant>,
}

struct IndexHandle {
    root: PathBuf,
    root_key: String,
    latest_search: AtomicU64,
    last_used: AtomicU64,
    /// Counts full walks; tests use it to prove changes are applied incrementally.
    #[cfg(test)]
    full_builds: AtomicU64,
    pending: Mutex<PendingChanges>,
    state: Mutex<RootIndex>,
}

static ROOT_INDEXES: OnceLock<Mutex<HashMap<String, Arc<IndexHandle>>>> = OnceLock::new();
static LRU_CLOCK: AtomicU64 = AtomicU64::new(1);

/// Case-insensitive, separator-normalized key used to match watcher paths against
/// indexed roots. Strips the verbatim `\\?\` prefix that canonicalization adds.
fn path_key(path: &str) -> String {
    let trimmed = path.strip_prefix(r"\\?\").unwrap_or(path);
    trimmed
        .replace('/', "\\")
        .to_lowercase()
        .trim_end_matches('\\')
        .to_owned()
}

fn key_is_within(key: &str, root_key: &str) -> bool {
    key == root_key
        || key
            .strip_prefix(root_key)
            .is_some_and(|rest| rest.starts_with('\\'))
}

fn index_handle(root: &str) -> Result<Arc<IndexHandle>, String> {
    let canonical = canonical_root(root)?;
    let key = path_key(&canonical.to_string_lossy());
    let indexes = ROOT_INDEXES.get_or_init(|| Mutex::new(HashMap::new()));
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
fn indexed_root_count() -> usize {
    ROOT_INDEXES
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
    handle: Arc<IndexHandle>,
    id: u64,
}

/// Queues changed paths from a watcher batch for every indexed root they touch.
/// Cheap: no disk access; the next search applies the changes.
pub fn record_changed_paths(paths: &[String]) {
    let Some(indexes) = ROOT_INDEXES.get() else {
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
fn restore_changes(handle: &IndexHandle, changes: PendingChanges) {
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

fn is_ignored_relative(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .unwrap_or(path)
        .components()
        .any(|component| ignored_search_directory(&component.as_os_str().to_string_lossy()))
}

fn indexed_file(root: &Path, path: PathBuf, name: String, size: u64) -> IndexedFile {
    let path_string = path.to_string_lossy().into_owned();
    let relative = path
        .strip_prefix(root)
        .unwrap_or(&path)
        .to_string_lossy()
        .replace('\\', "/");
    IndexedFile {
        key: path_key(&path_string),
        name_lower: name.to_lowercase(),
        relative_lower: relative.to_lowercase(),
        extension: path
            .extension()
            .map(|value| value.to_string_lossy().to_ascii_lowercase()),
        path: path_string,
        name,
        size,
    }
}

/// Collects the files below `start` (a folder inside `root`). Returns false when the
/// search was superseded before the walk finished.
fn collect_files(
    root: &Path,
    start: &Path,
    out: &mut Vec<IndexedFile>,
    superseded: &dyn Fn() -> bool,
) -> bool {
    let mut pending = vec![(start.to_path_buf(), 0usize)];
    let mut visited = HashSet::new();
    let mut directories = 0usize;
    let mut entries = 0usize;
    while let Some((directory, depth)) = pending.pop() {
        if superseded() {
            return false;
        }
        if depth > SEARCH_MAX_DEPTH || directories >= SEARCH_MAX_DIRECTORIES || entries >= SEARCH_MAX_ENTRIES {
            break;
        }
        if !visited.insert(path_key(&directory.to_string_lossy())) {
            continue;
        }
        directories += 1;
        let Ok(items) = fs::read_dir(&directory) else {
            continue;
        };
        for item in items.flatten() {
            entries += 1;
            if entries >= SEARCH_MAX_ENTRIES {
                break;
            }
            let name = item.file_name().to_string_lossy().into_owned();
            let Some(path) = child_entry_path(root, &item) else {
                continue;
            };
            let metadata = if is_link_like(&item) {
                fs::metadata(&path)
            } else {
                item.metadata()
            };
            let Ok(metadata) = metadata else {
                continue;
            };
            if metadata.is_dir() {
                if depth < SEARCH_MAX_DEPTH && !ignored_search_directory(&name) {
                    pending.push((path, depth + 1));
                }
                continue;
            }
            if metadata.is_file() {
                out.push(indexed_file(root, path, name, metadata.len()));
            }
        }
    }
    true
}

/// Canonical location of a changed path. A path that no longer exists is resolved
/// through its nearest existing ancestor, so a deleted file reached through a link
/// still maps to the location its entry is stored under.
fn resolve_changed_path(raw: &Path) -> Option<PathBuf> {
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    let mut current = raw;
    loop {
        if let Ok(resolved) = fs::canonicalize(current) {
            return Some(
                missing
                    .iter()
                    .rev()
                    .fold(resolved, |path, part| path.join(part)),
            );
        }
        missing.push(current.file_name()?.to_os_string());
        current = current.parent()?;
    }
}

/// Applies changed paths to the index: drops everything under each changed path,
/// then re-adds what exists on disk. A path is resolved first, so anything reached
/// through a link that leaves the root is ignored. On supersession returns the index
/// of the first path that was not applied; re-applying a path is idempotent.
fn apply_changes(
    root: &Path,
    root_key: &str,
    files: &mut Vec<IndexedFile>,
    changed: &[String],
    superseded: &dyn Fn() -> bool,
) -> Result<(), usize> {
    for (index, raw) in changed.iter().enumerate() {
        if superseded() {
            return Err(index);
        }
        let raw_key = path_key(raw);
        if !key_is_within(&raw_key, root_key) {
            continue;
        }
        // Entries are stored under resolved paths, so remove by the resolved location too.
        let resolved = resolve_changed_path(Path::new(raw));
        let resolved_key = resolved
            .as_ref()
            .map(|path| path_key(&path.to_string_lossy()));
        files.retain(|file| {
            !key_is_within(&file.key, &raw_key)
                && !resolved_key
                    .as_ref()
                    .is_some_and(|key| key_is_within(&file.key, key))
        });
        let Some(path) = resolved else {
            continue;
        };
        if !is_within_root(root, &path) {
            continue;
        }
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        if metadata.is_dir() {
            if !is_ignored_relative(root, &path) && !collect_files(root, &path, files, superseded) {
                return Err(index);
            }
        } else if metadata.is_file()
            && !path
                .parent()
                .is_some_and(|parent| is_ignored_relative(root, parent))
        {
            let name = path
                .file_name()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default();
            files.push(indexed_file(root, path, name, metadata.len()));
        }
    }
    Ok(())
}

pub fn search_files(
    root: &str,
    query: &str,
    requested_limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    let ticket = begin_search(root)?;
    search_with_ticket(&ticket, query, requested_limit)
}

/// Searches the in-memory index the ticket was started on. Once a newer search starts
/// on the same root, this returns a "superseded" error.
pub fn search_with_ticket(
    ticket: &SearchTicket,
    query: &str,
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
        let mut files = Vec::new();
        if !collect_files(&handle.root, &handle.root, &mut files, &superseded) {
            restore_changes(&handle, changes);
            return Err(SUPERSEDED_MESSAGE.to_owned());
        }
        #[cfg(test)]
        handle.full_builds.fetch_add(1, Ordering::SeqCst);
        state.files = files;
        state.built_at = Some(Instant::now());
    } else if !changes.paths.is_empty() {
        if let Err(next) = apply_changes(
            &handle.root,
            &handle.root_key,
            &mut state.files,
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

    let mut matches: Vec<(u8, &IndexedFile)> = Vec::new();
    for (index, file) in state.files.iter().enumerate() {
        if index % SEARCH_CANCEL_STRIDE == 0 && superseded() {
            return Err(SUPERSEDED_MESSAGE.to_owned());
        }
        let score = if file.name_lower == query {
            0
        } else if file.name_lower.starts_with(&query) {
            1
        } else if file.name_lower.contains(&query) {
            2
        } else if file.relative_lower.contains(&query) {
            3
        } else {
            continue;
        };
        matches.push((score, file));
    }
    matches.sort_by(|left, right| {
        left.0
            .cmp(&right.0)
            .then_with(|| left.1.relative_lower.cmp(&right.1.relative_lower))
    });
    matches.truncate(limit);
    Ok(matches
        .into_iter()
        .map(|(_, file)| WorkspaceEntry {
            name: file.name.clone(),
            path: file.path.clone(),
            is_dir: false,
            size: Some(file.size),
            extension: file.extension.clone(),
        })
        .collect())
}

pub fn create_directory(root: &str, path: &str) -> Result<(), String> {
    let root = canonical_root(root)?;
    let candidate = Path::new(path);
    let name = candidate
        .file_name()
        .ok_or_else(|| "Invalid workspace folder name".to_owned())?
        .to_string_lossy()
        .into_owned();
    validate_new_entry_name(&name)?;
    let parent = candidate_parent(&root, candidate)?;
    if !parent.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }
    fs::create_dir(parent.join(&name)).map_err(|error| format!("Cannot create workspace folder: {error}"))
}

fn candidate_parent(root: &Path, candidate: &Path) -> Result<PathBuf, String> {
    let parent = match candidate.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_string_lossy().into_owned(),
        _ => return Ok(root.to_path_buf()),
    };
    let parent = canonical_scoped_path(root, &parent)?;
    if !parent.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }
    Ok(parent)
}

fn validate_new_entry_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed != name
        || trimmed == "."
        || trimmed == ".."
        || trimmed.ends_with('.')
        || name.contains('/')
        || name.contains('\\')
        || name.contains(':')
        || name.contains('\0')
    {
        return Err("Invalid workspace item name".to_owned());
    }
    let stem = trimmed.split('.').next().unwrap_or(trimmed);
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.iter().any(|reserved| reserved.eq_ignore_ascii_case(stem)) {
        return Err("Invalid workspace item name".to_owned());
    }
    Ok(())
}

fn write_target_path(
    root: &Path,
    requested_path: &str,
    content: &str,
    expected_content: &str,
) -> Result<PathBuf, String> {
    match canonical_scoped_path(root, requested_path) {
        Ok(file_path) => Ok(file_path),
        Err(error) => {
            // Only brand-new, empty file creation may skip the canonicalized
            // path: the target does not exist yet, so validate its parent.
            if !content.is_empty() || !expected_content.is_empty() || fs::metadata(requested_path).is_ok() {
                return Err(error);
            }
            let candidate = Path::new(requested_path);
            let name = candidate
                .file_name()
                .ok_or_else(|| "Invalid workspace file name".to_owned())?
                .to_string_lossy()
                .into_owned();
            validate_new_entry_name(&name)?;
            let parent = candidate_parent(root, candidate)?;
            Ok(parent.join(name))
        }
    }
}

pub fn read_text_file(root: &str, path: &str) -> Result<String, String> {
    let root = canonical_root(root)?;
    let file = canonical_scoped_path(&root, path)?;
    let metadata = fs::metadata(&file).map_err(|error| format!("Cannot read file: {error}"))?;
    if !metadata.is_file() {
        return Err("Workspace item is not a file".to_owned());
    }
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Err("File is too large to preview (maximum 1 MiB)".to_owned());
    }
    let bytes = fs::read(&file).map_err(|error| format!("Cannot read file: {error}"))?;
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to preview (maximum 1 MiB)".to_owned());
    }
    if bytes.contains(&0) {
        return Err("Binary file preview is unavailable".to_owned());
    }
    String::from_utf8(bytes).map_err(|_| "This file is not valid UTF-8 text".to_owned())
}

pub fn write_text_file(
    root: &str,
    path: &str,
    content: &str,
    expected_content: &str,
) -> Result<(), String> {
    let bytes = content.as_bytes();
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }
    if bytes.contains(&0) {
        return Err("Binary file editing is unavailable".to_owned());
    }

    // Saves check the expected content and then write; concurrent saves must not interleave.
    static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _write_guard = WRITE_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let root = canonical_root(root)?;
    let file_path = write_target_path(&root, path, content, expected_content)?;
    let mut file = match fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&file_path)
    {
        Ok(file) => file,
        Err(open_error) if open_error.kind() == std::io::ErrorKind::NotFound
            && expected_content.is_empty()
            && content.is_empty() =>
        {
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create_new(true)
                .open(&file_path)
                .map_err(|error| format!("Cannot create workspace file: {error}"))?
        }
        Err(error) => return Err(format!("Cannot open workspace file for saving: {error}")),
    };
    let metadata = file
        .metadata()
        .map_err(|error| format!("Cannot inspect workspace file: {error}"))?;
    if !metadata.is_file() {
        return Err("Workspace item is not a file".to_owned());
    }
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }

    let mut existing_bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut existing_bytes)
        .map_err(|error| format!("Cannot read current workspace file: {error}"))?;
    if existing_bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }
    if existing_bytes.contains(&0) {
        return Err("Binary file editing is unavailable".to_owned());
    }
    let existing_content = String::from_utf8(existing_bytes)
        .map_err(|_| "Workspace file is not valid UTF-8 text".to_owned())?;
    if existing_content != expected_content {
        return Err("File changed on disk since it was opened. Reopen it to review the latest contents before saving.".to_owned());
    }

    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("Cannot position workspace file for saving: {error}"))?;
    file.set_len(0)
        .map_err(|error| format!("Cannot truncate workspace file: {error}"))?;
    file.write_all(bytes)
        .map_err(|error| format!("Cannot save workspace file: {error}"))?;
    file.sync_all()
        .map_err(|error| format!("Cannot flush workspace file: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn list_directory_empty_path_lists_root() {
        let (dir, root) = temp_root();
        fs::create_dir_all(dir.path().join("zeta")).expect("create fixture directory");
        add_file(dir.path(), "alpha.txt", "a");
        add_file(dir.path(), "Beta.txt", "bb");
        add_file(dir.path(), "gamma.txt", "ccc");

        let entries = list_directory(&root, "").expect("list workspace root");

        let names: Vec<(String, bool)> = entries
            .iter()
            .map(|entry| (entry.name.clone(), entry.is_dir))
            .collect();
        assert_eq!(
            names,
            vec![
                ("zeta".to_owned(), true),
                ("alpha.txt".to_owned(), false),
                ("Beta.txt".to_owned(), false),
                ("gamma.txt".to_owned(), false),
            ]
        );
    }

    #[test]
    fn list_directory_reports_extensions_sizes_and_directory_flags() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "Report.TXT", "hello");
        fs::create_dir_all(dir.path().join("nested")).expect("create fixture directory");

        let entries = list_directory(&root, "").expect("list workspace root");

        let report = entries
            .iter()
            .find(|entry| entry.name == "Report.TXT")
            .expect("report entry");
        assert_eq!(report.extension.as_deref(), Some("txt"));
        assert_eq!(report.size, Some(5));
        assert!(!report.is_dir);

        let nested = entries
            .iter()
            .find(|entry| entry.name == "nested")
            .expect("nested entry");
        assert!(nested.is_dir);
        assert_eq!(nested.size, None);
        assert_eq!(nested.extension, None);
    }

    #[test]
    fn list_directory_rejects_paths_outside_root() {
        let (_dir, root) = temp_root();
        let outside = tempfile::tempdir().expect("create outside temp directory");
        let outside_file = outside.path().join("secret.txt");
        fs::write(&outside_file, "sneaky").expect("write outside file");

        let error = list_directory(&root, outside_file.to_string_lossy().as_ref()).unwrap_err();
        assert!(error.contains("outside the included folder"), "{error}");
    }

    #[test]
    fn list_directory_rejects_files_and_missing_paths() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "keep.txt", "ok");

        let file_error = list_directory(&root, &fixture_path(&dir, "keep.txt")).unwrap_err();
        assert!(file_error.contains("not a folder"), "{file_error}");

        let missing_error =
            list_directory(&root, &fixture_path(&dir, "does-not-exist")).unwrap_err();
        assert!(
            missing_error.contains("Workspace item no longer exists"),
            "{missing_error}"
        );
    }

    #[test]
    fn list_directory_reports_missing_item_marker_for_deleted_entries() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "keep.txt", "ok");
        let deleted = fixture_path(&dir, "deleted-folder");
        fs::create_dir_all(&deleted).expect("create then remove fixture directory");
        fs::remove_dir(&deleted).expect("remove fixture directory");

        let error = list_directory(&root, &deleted).unwrap_err();
        assert!(
            error.starts_with("Workspace item no longer exists"),
            "{error}"
        );
        // The explorer drops entries carrying this marker silently; access
        // failures keep the generic message and the Retry button.
        assert!(!error.contains("Cannot access workspace item"), "{error}");
    }

    #[test]
    fn search_files_ranks_exact_prefix_contains_and_path_matches() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "report", "exact");
        add_file(dir.path(), "report2024.md", "prefix");
        add_file(dir.path(), "my_report_final.txt", "contains");
        add_file(dir.path(), "reports_old/summary.txt", "path");

        let results = search_files(&root, "REPORT", 10).expect("search files");

        let names: Vec<&str> = results.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "report",
                "report2024.md",
                "my_report_final.txt",
                "summary.txt"
            ]
        );
        let top = &results[0];
        assert_eq!(top.extension, None);
        assert!(!top.is_dir);
        assert!(top.size.is_some());
    }

    #[test]
    fn search_files_treats_backslashes_as_slashes() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "sub/note.md", "content");

        let results = search_files(&root, "sub\\note.md", 10).expect("search files");

        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "note.md");
        assert_eq!(results[0].extension.as_deref(), Some("md"));
    }

    #[test]
    fn search_files_empty_query_returns_no_results() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "anything.txt", "x");

        assert!(search_files(&root, "", 10).expect("empty query").is_empty());
        assert!(search_files(&root, "   \t", 10)
            .expect("blank query")
            .is_empty());
    }

    #[test]
    fn search_files_skips_ignored_directories() {
        let (dir, root) = temp_root();
        let ignored = [
            ".git",
            "node_modules",
            "target",
            "dist",
            "build",
            "coverage",
            ".next",
            ".turbo",
            ".venv",
            "venv",
        ];
        for name in ignored {
            add_file(dir.path(), &format!("{name}/ignored_marker.log"), "x");
        }

        let results = search_files(&root, "ignored_marker", 10).expect("search files");

        assert!(results.is_empty(), "unexpected results: {results:?}");
    }

    #[test]
    fn search_files_clamps_limit() {
        let (dir, root) = temp_root();
        for index in 1..=3 {
            add_file(dir.path(), &format!("item{index}.txt"), "x");
        }

        assert_eq!(search_files(&root, "item", 0).expect("limit zero").len(), 1);
        let limited = search_files(&root, "item", 2).expect("limit two");
        assert_eq!(limited.len(), 2);
        assert_eq!(limited[0].name, "item1.txt");
        assert_eq!(limited[0].extension.as_deref(), Some("txt"));
        assert_eq!(
            search_files(&root, "item", 1000)
                .expect("limit large")
                .len(),
            3
        );
    }

    #[test]
    fn search_files_rejects_missing_root() {
        let error = search_files("does-not-exist-root-yerminal", "item", 10).unwrap_err();
        assert!(error.contains("Cannot open workspace folder"), "{error}");
    }

    #[test]
    fn read_text_file_roundtrips_valid_utf8() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "hello.txt", "héllo wörld 中文");

        let content =
            read_text_file(&root, &fixture_path(&dir, "hello.txt")).expect("read text file");

        assert_eq!(content, "héllo wörld 中文");
    }

    #[test]
    fn read_text_file_rejects_oversized_files() {
        let (dir, root) = temp_root();
        add_bytes(
            dir.path(),
            "big.txt",
            "a".repeat(MAX_PREVIEW_BYTES as usize + 1).as_bytes(),
        );

        let error = read_text_file(&root, &fixture_path(&dir, "big.txt")).unwrap_err();
        assert!(error.contains("too large to preview"), "{error}");
    }

    #[test]
    fn read_text_file_rejects_binary_and_invalid_utf8_files() {
        let (dir, root) = temp_root();
        add_bytes(dir.path(), "binary.bin", b"abc\0def");
        add_bytes(dir.path(), "not_utf8.txt", &[0xC3, 0x28, b'x']);

        let binary_error = read_text_file(&root, &fixture_path(&dir, "binary.bin")).unwrap_err();
        assert!(
            binary_error.contains("Binary file preview"),
            "{binary_error}"
        );

        let utf8_error = read_text_file(&root, &fixture_path(&dir, "not_utf8.txt")).unwrap_err();
        assert!(utf8_error.contains("not valid UTF-8"), "{utf8_error}");
    }

    #[test]
    fn read_text_file_rejects_paths_outside_root_and_directories() {
        let (dir, root) = temp_root();
        let outside = tempfile::tempdir().expect("create outside temp directory");
        let outside_file = outside.path().join("secret.txt");
        fs::write(&outside_file, "sneaky").expect("write outside file");
        fs::create_dir_all(dir.path().join("folder")).expect("create fixture directory");

        let outside_error =
            read_text_file(&root, outside_file.to_string_lossy().as_ref()).unwrap_err();
        assert!(
            outside_error.contains("outside the included folder"),
            "{outside_error}"
        );

        let directory_error = read_text_file(&root, &fixture_path(&dir, "folder")).unwrap_err();
        assert!(directory_error.contains("not a file"), "{directory_error}");
    }

    #[test]
    fn create_directory_creates_folders_inside_root() {
        let (dir, root) = temp_root();
        fs::create_dir_all(dir.path().join("existing")).expect("create fixture directory");

        create_directory(&root, &fixture_path(&dir, "existing/new-folder"))
            .expect("create nested workspace folder");
        create_directory(&root, &fixture_path(&dir, "root-level"))
            .expect("create workspace folder at root");

        assert!(dir.path().join("existing/new-folder").is_dir());
        assert!(dir.path().join("root-level").is_dir());

        let exists_error = create_directory(&root, &fixture_path(&dir, "existing/new-folder")).unwrap_err();
        assert!(exists_error.contains("Cannot create workspace folder"), "{exists_error}");
    }

    #[test]
    fn create_directory_rejects_paths_outside_root() {
        let (dir, root) = temp_root();
        fs::create_dir_all(dir.path().join("sub")).expect("create fixture directory");
        let outside = tempfile::tempdir().expect("create outside temp directory");

        let outside_error =
            create_directory(&root, &fixture_path(&outside, "sneaky")).unwrap_err();
        assert!(
            outside_error.contains("outside the included folder"),
            "{outside_error}"
        );

        let escape = format!("{}\\..\\escape", dir.path().to_string_lossy());
        let escape_error = create_directory(&root, &escape).unwrap_err();
        assert!(
            escape_error.contains("outside the included folder"),
            "{escape_error}"
        );

        let parent_escape = format!("{}\\..", dir.path().to_string_lossy());
        let name_error = create_directory(&root, &parent_escape).unwrap_err();
        assert!(
            name_error.contains("Invalid workspace folder name"),
            "{name_error}"
        );
    }

    #[test]
    fn validate_new_entry_name_rejects_unsafe_names() {
        for name in ["", "  ", ".", "..", "a/b", "a\\b", "a:b", "na\0me", " name "] {
            assert!(validate_new_entry_name(name).is_err(), "{name}");
        }
        for name in ["notes.txt", "sub folder", "dots..inside"] {
            assert!(validate_new_entry_name(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn write_text_file_creates_missing_file_when_content_and_expected_are_empty() {
        let (dir, root) = temp_root();
        fs::create_dir_all(dir.path().join("notes")).expect("create fixture directory");

        write_text_file(&root, &fixture_path(&dir, "notes/new.txt"), "", "")
            .expect("create empty workspace file");
        assert_eq!(
            fs::read_to_string(dir.path().join("notes/new.txt")).unwrap(),
            ""
        );

        let content_error = write_text_file(
            &root,
            &fixture_path(&dir, "notes/other.txt"),
            "content",
            "",
        )
        .unwrap_err();
        assert!(
            content_error.contains("Workspace item no longer exists"),
            "{content_error}"
        );
    }

    #[test]
    fn write_text_file_rewrites_and_truncates_when_expected_matches() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "notes.txt", "oldest content here is longer");

        let notes = fixture_path(&dir, "notes.txt");

        write_text_file(&root, &notes, "short", "oldest content here is longer")
            .expect("write text file");
        assert_eq!(
            fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
            "short"
        );

        write_text_file(&root, &notes, "short", "short").expect("write same content");
        assert_eq!(
            fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
            "short"
        );
    }

    #[test]
    fn write_text_file_rejects_stale_expected_content() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "notes.txt", "current content");

        let error = write_text_file(
            &root,
            &fixture_path(&dir, "notes.txt"),
            "new content",
            "stale content",
        )
        .unwrap_err();
        assert!(error.contains("File changed on disk"), "{error}");
        assert_eq!(
            fs::read_to_string(dir.path().join("notes.txt")).unwrap(),
            "current content"
        );
    }

    #[test]
    fn write_text_file_rejects_oversized_and_binary_content() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "notes.txt", "existing");

        let oversized = "a".repeat(MAX_PREVIEW_BYTES as usize + 1);
        let size_error = write_text_file(
            &root,
            &fixture_path(&dir, "notes.txt"),
            &oversized,
            "existing",
        )
        .unwrap_err();
        assert!(size_error.contains("too large to save"), "{size_error}");

        let binary_error = write_text_file(
            &root,
            &fixture_path(&dir, "notes.txt"),
            "ab\0cd",
            "existing",
        )
        .unwrap_err();
        assert!(
            binary_error.contains("Binary file editing"),
            "{binary_error}"
        );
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

    #[test]
    fn symlinks_escaping_the_root_are_skipped_and_unreadable() {
        let (dir, root) = temp_root();
        add_file(dir.path(), "inside.txt", "inside");
        let outside = tempfile::tempdir().expect("create outside temp directory");
        add_file(outside.path(), "secret.txt", "sneaky");
        add_file(outside.path(), "vault/secret-nested.txt", "sneaky");

        let file_link = dir.path().join("secret-link.txt");
        let dir_link = dir.path().join("vault-link");
        let has_file_link = try_symlink(&outside.path().join("secret.txt"), &file_link, false);
        let has_dir_link = try_symlink(&outside.path().join("vault"), &dir_link, true);
        if !has_file_link && !has_dir_link {
            eprintln!("skipping: symlinks are not permitted in this environment");
            return;
        }

        let names: Vec<String> = list_directory(&root, "")
            .expect("list root")
            .into_iter()
            .map(|entry| entry.name)
            .collect();
        assert_eq!(names, vec!["inside.txt".to_owned()]);

        let results = search_files(&root, "secret", 10).expect("search");
        assert!(results.is_empty(), "{results:?}");

        if has_file_link {
            let read_error =
                read_text_file(&root, file_link.to_string_lossy().as_ref()).unwrap_err();
            assert!(
                read_error.contains("outside the included folder"),
                "{read_error}"
            );
        }
        if has_dir_link {
            let list_error =
                list_directory(&root, dir_link.to_string_lossy().as_ref()).unwrap_err();
            assert!(
                list_error.contains("outside the included folder"),
                "{list_error}"
            );
            let nested = dir_link.join("secret-nested.txt");
            let read_error = read_text_file(&root, nested.to_string_lossy().as_ref()).unwrap_err();
            assert!(
                read_error.contains("outside the included folder"),
                "{read_error}"
            );
        }
    }

    fn dir_entry_named(dir: &Path, name: &str) -> fs::DirEntry {
        fs::read_dir(dir)
            .expect("read fixture directory")
            .map(|item| item.expect("read fixture entry"))
            .find(|item| item.file_name() == std::ffi::OsStr::new(name))
            .expect("fixture entry exists")
    }

    #[test]
    fn child_entry_path_keeps_plain_entries_without_canonicalizing_them() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "inside.txt", "inside");
        let root = dir.path().canonicalize().expect("canonical fixture root");
        let plain = dir_entry_named(&root, "inside.txt");
        assert_eq!(child_entry_path(&root, &plain), Some(plain.path()));
    }

    #[test]
    fn child_entry_path_drops_links_that_escape_the_root() {
        let (dir, _root) = temp_root();
        let root = dir.path().canonicalize().expect("canonical fixture root");
        let outside = tempfile::tempdir().expect("create outside temp directory");
        add_file(outside.path(), "vault/secret.txt", "sneaky");
        let dir_link = root.join("vault-link");
        if !try_symlink(&outside.path().join("vault"), &dir_link, true) {
            eprintln!("skipping: links are not permitted in this environment");
            return;
        }
        let link = dir_entry_named(&root, "vault-link");
        assert_eq!(child_entry_path(&root, &link), None);
    }

    #[test]
    fn search_index_follows_created_and_removed_files_from_change_batches() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "a.txt", "a");
        let base = dir.path().canonicalize().expect("canonical fixture root");
        let root = base.to_string_lossy().into_owned();
        let names = |query: &str| -> Vec<String> {
            search_files(&root, query, 10)
                .expect("search fixture root")
                .into_iter()
                .map(|entry| entry.name)
                .collect()
        };
        assert_eq!(names("a.txt"), vec!["a.txt".to_owned()]);
        let builds = || index_handle(&root).expect("index handle").full_builds.load(Ordering::SeqCst);
        assert_eq!(builds(), 1, "first search should build the index once");

        add_file(&base, "b.txt", "b");
        fs::remove_file(base.join("a.txt")).expect("remove fixture file");
        record_changed_paths(&[
            base.join("b.txt").to_string_lossy().into_owned(),
            base.join("a.txt").to_string_lossy().into_owned(),
        ]);

        assert_eq!(names("b.txt"), vec!["b.txt".to_owned()]);
        assert!(names("a.txt").is_empty(), "removed file is still indexed");
        assert_eq!(builds(), 1, "change batches must be applied incrementally, not by rebuilding");
    }

    #[test]
    fn a_superseded_search_keeps_the_index_and_its_pending_changes() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "a.txt", "a");
        let base = dir.path().canonicalize().expect("canonical fixture root");
        let root = base.to_string_lossy().into_owned();
        search_files(&root, "a", 10).expect("build index");
        let builds = || index_handle(&root).expect("index handle").full_builds.load(Ordering::SeqCst);
        let before = builds();

        let older = begin_search(&root).expect("begin older search");
        begin_search(&root).expect("begin newer search");
        add_file(&base, "c.txt", "c");
        record_changed_paths(&[base.join("c.txt").to_string_lossy().into_owned()]);
        let superseded = search_with_ticket(&older, "c", 10).unwrap_err();
        assert!(superseded.contains("superseded"), "{superseded}");

        let results = search_files(&root, "c.txt", 10).expect("search after supersession");
        assert_eq!(results.len(), 1, "pending change was lost");
        assert_eq!(builds(), before, "a superseded search forced a full rebuild");
    }

    #[test]
    fn indexed_roots_stay_within_the_lru_bound() {
        for _ in 0..(MAX_INDEXED_ROOTS + 2) {
            let (dir, _root) = temp_root();
            add_file(dir.path(), "a.txt", "a");
            search_files(&dir.path().to_string_lossy(), "a", 10).expect("search fixture root");
            assert!(
                indexed_root_count() <= MAX_INDEXED_ROOTS,
                "index keeps {} roots, bound is {MAX_INDEXED_ROOTS}",
                indexed_root_count()
            );
        }
    }

    #[test]
    fn a_newer_search_on_the_same_root_supersedes_the_older_one() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "a.txt", "a");
        let root = dir.path().to_string_lossy().into_owned();
        let older = begin_search(&root).expect("begin older search");
        let newer = begin_search(&root).expect("begin newer search");

        let superseded = search_with_ticket(&older, "a", 10).unwrap_err();
        assert!(superseded.contains("superseded"), "{superseded}");
        let results = search_with_ticket(&newer, "a", 10).expect("newer search runs");
        assert_eq!(results.len(), 1);
    }

    #[test]
    fn a_newer_search_still_wins_after_its_root_is_evicted() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "a.txt", "a");
        let root = dir.path().to_string_lossy().into_owned();
        let older = begin_search(&root).expect("begin older search");
        let newer = begin_search(&root).expect("begin newer search");
        for _ in 0..MAX_INDEXED_ROOTS {
            let (other, _keep) = temp_root();
            add_file(other.path(), "b.txt", "b");
            search_files(&other.path().to_string_lossy(), "b", 10).expect("search other root");
        }

        let results = search_with_ticket(&newer, "a", 10).expect("newest search runs after eviction");
        assert_eq!(results.len(), 1);
        let superseded = search_with_ticket(&older, "a", 10).unwrap_err();
        assert!(superseded.contains("superseded"), "{superseded}");
    }

    #[test]
    #[ignore = "benchmark: set QUICK_OPEN_BENCH_ROOT and run with --ignored --nocapture"]
    fn bench_search_files_on_a_large_folder() {
        let Ok(root) = std::env::var("QUICK_OPEN_BENCH_ROOT") else {
            return;
        };
        for query in ["mod", "index", "readme", "wkspc"] {
            let started = std::time::Instant::now();
            let results = search_files(&root, query, 100).expect("search large folder");
            eprintln!(
                "BENCH query={query} results={} ms={}",
                results.len(),
                started.elapsed().as_millis()
            );
        }
    }

    #[test]
    fn change_batch_through_a_link_leaving_the_root_adds_nothing() {
        let (dir, _root) = temp_root();
        add_file(dir.path(), "inside.txt", "inside");
        let outside = tempfile::tempdir().expect("create outside temp directory");
        add_file(outside.path(), "secret.txt", "sneaky");
        let base = dir.path().canonicalize().expect("canonical fixture root");
        let root = base.to_string_lossy().into_owned();
        if !try_symlink(outside.path(), &base.join("vault-link"), true) {
            eprintln!("skipping: links are not permitted in this environment");
            return;
        }
        assert_eq!(search_files(&root, "inside", 10).expect("build index").len(), 1);

        record_changed_paths(&[
            base.join("vault-link").to_string_lossy().into_owned(),
            base.join("vault-link").join("secret.txt").to_string_lossy().into_owned(),
        ]);

        let results = search_files(&root, "secret", 10).expect("search after change batch");
        assert!(results.is_empty(), "entries behind a link that leaves the root were indexed: {results:?}");
    }

    #[test]
    fn in_root_link_changes_keep_one_entry_per_file() {
        let (dir, _root) = temp_root();
        let base = dir.path().canonicalize().expect("canonical fixture root");
        let root = base.to_string_lossy().into_owned();
        add_file(&base, "real/f.txt", "x");
        if !try_symlink(&base.join("real"), &base.join("data"), true) {
            eprintln!("skipping: links are not permitted in this environment");
            return;
        }
        let through_link = base.join("data").join("f.txt").to_string_lossy().into_owned();
        assert_eq!(search_files(&root, "f.txt", 10).expect("build index").len(), 1);

        // A change reported through the in-root link must not duplicate the file.
        record_changed_paths(&[through_link.clone()]);
        assert_eq!(
            search_files(&root, "f.txt", 10).expect("search after change").len(),
            1,
            "change through an in-root link duplicated the file"
        );

        // Deleting the file through the link must remove its entry.
        fs::remove_file(base.join("real").join("f.txt")).expect("remove fixture file");
        record_changed_paths(&[through_link]);
        assert!(
            search_files(&root, "f.txt", 10).expect("search after delete").is_empty(),
            "deleted file is still indexed through the link"
        );
    }

    #[test]
    fn write_text_file_only_creates_empty_files_with_valid_names_and_parents() {
        let (dir, root) = temp_root();

        let with_expected =
            write_text_file(&root, &fixture_path(&dir, "new.txt"), "", "previous").unwrap_err();
        assert!(
            with_expected.contains("Workspace item no longer exists"),
            "{with_expected}"
        );
        let with_content =
            write_text_file(&root, &fixture_path(&dir, "new.txt"), "content", "").unwrap_err();
        assert!(
            with_content.contains("Workspace item no longer exists"),
            "{with_content}"
        );
        assert!(!dir.path().join("new.txt").exists());

        for reserved in ["CON", "con.txt", "NUL.log", "COM1"] {
            let error =
                write_text_file(&root, &fixture_path(&dir, reserved), "", "").unwrap_err();
            assert!(error.contains("Invalid workspace item name"), "{reserved}: {error}");
        }

        let missing_parent =
            write_text_file(&root, &fixture_path(&dir, "missing-dir/new.txt"), "", "")
                .unwrap_err();
        assert!(
            missing_parent.contains("Workspace item no longer exists"),
            "{missing_parent}"
        );
        assert!(!dir.path().join("missing-dir").exists());
    }

    #[test]
    fn write_text_file_rejects_missing_files_and_paths_outside_root() {
        let (dir, root) = temp_root();
        add_file(dir.path(), " filler.txt", "keep root alive");
        let missing_error =
            write_text_file(&root, &fixture_path(&dir, "missing.txt"), "content", "").unwrap_err();
        assert!(
            missing_error.contains("Workspace item no longer exists"),
            "{missing_error}"
        );

        let outside = tempfile::tempdir().expect("create outside temp directory");
        let outside_file = outside.path().join("secret.txt");
        fs::write(&outside_file, "sneaky").expect("write outside file");
        let outside_error = write_text_file(
            &root,
            outside_file.to_string_lossy().as_ref(),
            "content",
            "sneaky",
        )
        .unwrap_err();
        assert!(
            outside_error.contains("outside the included folder"),
            "{outside_error}"
        );
    }
}
