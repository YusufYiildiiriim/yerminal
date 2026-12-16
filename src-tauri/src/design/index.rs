//! The UI index of a project: a short id (`E12`) for each element of the hosted app, and the
//! source place (`src/a.tsx:42`) the agent found for it. One file per project; it lives in the
//! app data, never in the user's repository.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::model::{Item, Rect01};
use super::stale::{check_refs, parse_ref, read_ref_line, RefLine};
use super::{index_file, lock, now, read_json, write_json, DesignError};

/// What makes an element the same element in a later scan.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ElementKey {
    pub app: String,
    pub screen: String,
    pub role: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RefSource {
    /// Found and written back by the agent (`design_index_link`).
    #[default]
    Agent,
    /// Written into the page by a build step.
    DataSource,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StaleReason {
    /// The element was not seen in a later scan of its screen.
    Missing,
    /// The source line is gone or its text changed.
    Moved,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Element {
    pub key: ElementKey,
    #[serde(rename = "ref", default)]
    pub reference: Option<String>,
    /// Hash of the trimmed source line when `ref` was linked.
    #[serde(default)]
    pub ref_hash: Option<String>,
    #[serde(default)]
    pub ref_source: RefSource,
    #[serde(default)]
    pub stale: bool,
    #[serde(default)]
    pub stale_reason: Option<StaleReason>,
    pub last_seen: String,
    #[serde(default)]
    pub bounds: Option<Rect01>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UiIndex {
    pub version: u32,
    /// The project root the index belongs to.
    pub project: String,
    pub next_id: u32,
    pub elements: BTreeMap<String, Element>,
}

impl UiIndex {
    pub fn new(project: &str) -> Self {
        Self { version: 1, project: project.to_owned(), next_id: 1, elements: BTreeMap::new() }
    }

    /// The id of the element with this key; a new element gets the next id. The same key always
    /// gives the same id.
    pub fn ensure_element(&mut self, key: &ElementKey) -> String {
        let seen = now();
        if let Some((id, element)) = self.elements.iter_mut().find(|(_, e)| &e.key == key) {
            element.last_seen = seen;
            return id.clone();
        }
        let highest = self.elements.keys().filter_map(|id| id[1..].parse::<u32>().ok()).max().unwrap_or(0);
        let id = format!("E{}", self.next_id.max(highest + 1));
        self.next_id = id[1..].parse::<u32>().unwrap_or(0) + 1;
        let element = Element {
            key: key.clone(),
            reference: None,
            ref_hash: None,
            ref_source: RefSource::Agent,
            stale: false,
            stale_reason: None,
            last_seen: seen,
            bounds: None,
        };
        self.elements.insert(id.clone(), element);
        id
    }

    /// `ensure_element` for every key of a scan, with one lookup table instead of a search of
    /// the whole index per key (a scan holds up to 2000 elements). Same ids, same order.
    pub fn ensure_elements(&mut self, keys: &[ElementKey]) -> Vec<String> {
        let seen = now();
        let mut known: HashMap<ElementKey, String> =
            self.elements.iter().map(|(id, e)| (e.key.clone(), id.clone())).collect();
        let mut highest = self.elements.keys().filter_map(|id| id[1..].parse::<u32>().ok()).max().unwrap_or(0);
        keys.iter()
            .map(|key| {
                if let Some(id) = known.get(key) {
                    if let Some(element) = self.elements.get_mut(id) {
                        element.last_seen = seen.clone();
                    }
                    return id.clone();
                }
                let n = self.next_id.max(highest + 1);
                let id = format!("E{n}");
                highest = highest.max(n);
                self.next_id = n + 1;
                let element = Element {
                    key: key.clone(),
                    reference: None,
                    ref_hash: None,
                    ref_source: RefSource::Agent,
                    stale: false,
                    stale_reason: None,
                    last_seen: seen.clone(),
                    bounds: None,
                };
                self.elements.insert(id.clone(), element);
                known.insert(key.clone(), id.clone());
                id
            })
            .collect()
    }

    /// A scan of screen `screen` of `app` saw exactly `keys`: those are fresh (and a `missing`
    /// mark on them goes away), the other elements of that screen become `stale` / `missing`.
    pub fn mark_screen_seen(&mut self, app: &str, screen: &str, keys: &[ElementKey]) {
        let seen = now();
        let keys: HashSet<&ElementKey> = keys.iter().collect();
        for element in self.elements.values_mut().filter(|e| e.key.app == app && e.key.screen == screen) {
            if keys.contains(&element.key) {
                element.last_seen = seen.clone();
                if element.stale_reason == Some(StaleReason::Missing) {
                    element.stale = false;
                    element.stale_reason = None;
                }
            } else {
                element.stale = true;
                element.stale_reason = Some(StaleReason::Missing);
            }
        }
    }

    /// Links element `el` to `reference` (`relative/path:line` under `root`), remembering the
    /// text of that line, and clears `stale`. Returns the reference as stored.
    pub fn link(&mut self, root: &Path, el: &str, reference: &str) -> Result<String, DesignError> {
        let (path, line) = parse_ref(reference)?;
        if !self.elements.contains_key(el) {
            return Err(DesignError::NotFound(format!("There is no element `{el}` in the UI index")));
        }
        let hash = match read_ref_line(root, &path, line) {
            RefLine::Hash(hash) => hash,
            RefLine::MissingFile => return Err(DesignError::BadInput(format!("`{path}` is not a file under the project folder"))),
            RefLine::MissingLine => return Err(DesignError::BadInput(format!("`{path}` has no line {line}"))),
            RefLine::TooLarge => return Err(DesignError::BadInput(format!("`{path}` is too large to link"))),
        };
        let stored = format!("{path}:{line}");
        if let Some(element) = self.elements.get_mut(el) {
            element.reference = Some(stored.clone());
            element.ref_hash = Some(hash);
            element.ref_source = RefSource::Agent;
            element.stale = false;
            element.stale_reason = None;
        }
        Ok(stored)
    }

    /// Fills `ref` and `stale` of the items that name an element.
    pub fn annotate(&self, items: &mut [Item]) {
        for item in items {
            let Some(element) = item.el.as_ref().and_then(|el| self.elements.get(el)) else { continue };
            item.source_ref = element.reference.clone();
            item.stale = Some(element.stale);
        }
    }
}

fn load(data_dir: &Path, key: &str, root: &str) -> Result<UiIndex, DesignError> {
    Ok(read_json::<UiIndex>(&index_file(data_dir, key))?.unwrap_or_else(|| UiIndex::new(root)))
}

fn save(data_dir: &Path, key: &str, index: &UiIndex) -> Result<(), DesignError> {
    write_json(&index_file(data_dir, key), index)
}

/// The stored index (an empty one when there is none).
pub fn read_index(data_dir: &Path, key: &str, root: &str) -> Result<UiIndex, DesignError> {
    let _one_at_a_time = lock();
    load(data_dir, key, root)
}

/// Gives every key its id and marks the rest of each scanned screen `missing`. Returns the ids in
/// the order of `keys`.
pub fn upsert_keys(data_dir: &Path, key: &str, root: &str, keys: &[ElementKey]) -> Result<Vec<String>, DesignError> {
    upsert_inner(data_dir, key, root, keys, None)
}

/// `upsert_keys` for a scan that also measured its elements: `bounds[i]` (a fraction of the
/// window) is stored on the element of `keys[i]`.
pub fn upsert_scanned(
    data_dir: &Path,
    key: &str,
    root: &str,
    keys: &[ElementKey],
    bounds: &[Option<Rect01>],
) -> Result<Vec<String>, DesignError> {
    upsert_inner(data_dir, key, root, keys, Some(bounds))
}

fn upsert_inner(
    data_dir: &Path,
    key: &str,
    root: &str,
    keys: &[ElementKey],
    bounds: Option<&[Option<Rect01>]>,
) -> Result<Vec<String>, DesignError> {
    let _one_at_a_time = lock();
    let mut index = load(data_dir, key, root)?;
    let ids = index.ensure_elements(keys);
    for (id, rect) in bounds.map(|b| ids.iter().zip(b)).into_iter().flatten() {
        if let Some(element) = index.elements.get_mut(id) {
            element.bounds = rect.filter(Rect01::is_valid);
        }
    }
    let mut screens: Vec<(&str, &str)> = keys.iter().map(|k| (k.app.as_str(), k.screen.as_str())).collect();
    screens.sort_unstable();
    screens.dedup();
    for (app, screen) in screens {
        let seen: Vec<ElementKey> = keys.iter().filter(|k| k.app == app && k.screen == screen).cloned().collect();
        index.mark_screen_seen(app, screen, &seen);
    }
    save(data_dir, key, &index)?;
    Ok(ids)
}

/// The box (a fraction of the window) the last scan measured for element `el`.
pub fn element_bounds(data_dir: &Path, key: &str, root: &str, el: &str) -> Result<Option<Rect01>, DesignError> {
    let _one_at_a_time = lock();
    Ok(load(data_dir, key, root)?.elements.get(el).and_then(|e| e.bounds))
}

/// `UiIndex::link` on the stored index.
pub fn link_element(data_dir: &Path, key: &str, root: &Path, el: &str, reference: &str) -> Result<String, DesignError> {
    let _one_at_a_time = lock();
    let mut index = load(data_dir, key, &root.to_string_lossy())?;
    let stored = index.link(root, el, reference)?;
    save(data_dir, key, &index)?;
    Ok(stored)
}

/// Runs the staleness check over the stored index and saves it when something changed. Returns
/// the index as it is now.
pub fn refresh_refs(data_dir: &Path, key: &str, root: &Path) -> Result<UiIndex, DesignError> {
    let _one_at_a_time = lock();
    let mut index = load(data_dir, key, &root.to_string_lossy())?;
    if check_refs(root, &mut index) {
        save(data_dir, key, &index)?;
    }
    Ok(index)
}
