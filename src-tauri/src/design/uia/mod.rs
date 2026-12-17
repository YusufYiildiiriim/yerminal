//! The element adapter: reads the hosted window's element tree (Windows UI Automation) so a click
//! on the design layer can name a real element (`E12`) and its box instead of a free area.
//!
//! One scan runs when design mode opens; the elements go to the project's UI index
//! (`upsert_scanned`, which also marks the unseen ones `missing`) and the last scan stays in
//! memory for [`element_at_core`]. When the window gives no usable tree (other platforms, or a
//! Chromium `--app` window with accessibility off) the scan answers `adapter: "none"` and the
//! layer keeps working with free areas.

pub mod chrome;
pub mod tree;
#[cfg(windows)]
mod win;

use std::sync::Mutex;

use serde::Serialize;

use self::chrome::ChromePart;
use self::tree::{deepest_at, fraction_of, key_of, Found, Placed01, ScreenRect, MIN_ELEMENTS};
use super::host::DesignHost;
use super::index::{element_bounds, upsert_scanned, ElementKey};
use super::model::{is_element_id, Rect01};
use super::{resolve_project, DesignError};

pub const ADAPTER_UIA: &str = "uia";
pub const ADAPTER_NONE: &str = "none";

/// What a reader got from the hosted window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawScan {
    /// The dock app id of the window.
    pub app: String,
    /// The screen part of the keys (the window title).
    pub screen: String,
    /// The part of the window the user sees, in screen pixels; boxes are fractions of it.
    pub frame: ScreenRect,
    pub found: Vec<Found>,
    /// The window's own title bar, icon and caption buttons (see `chrome`).
    pub chrome: Vec<ChromePart>,
}

/// What `design_scan` answers.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanOutcome {
    /// `uia` when the elements were read, `none` when the layer works with free areas only.
    pub adapter: &'static str,
    /// Elements read.
    pub count: usize,
    /// Whether the elements were written to a project's UI index (they have ids).
    pub indexed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screen: Option<String>,
}

impl ScanOutcome {
    fn none() -> Self {
        Self { adapter: ADAPTER_NONE, count: 0, indexed: false, app: None, screen: None }
    }
}

/// The element under a point of the layer: an element of the UI index (`id`) or a named part of
/// the window chrome (`part`, e.g. `window:title`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ElementHit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
    pub role: String,
    pub name: String,
    pub bounds: Rect01,
}

#[derive(Debug, Clone, PartialEq)]
struct Scanned {
    id: Option<String>,
    /// A chrome part (never indexed, so it has no id).
    part: Option<&'static str>,
    role: String,
    name: String,
    depth: usize,
    bounds: Option<Rect01>,
}

impl Placed01 for Scanned {
    /// Only elements with an id and chrome parts can be picked.
    fn bounds(&self) -> Option<Rect01> {
        (self.id.is_some() || self.part.is_some()).then_some(self.bounds).flatten()
    }

    fn depth(&self) -> usize {
        self.depth
    }
}

/// The elements of the last scan.
static LAST: Mutex<Vec<Scanned>> = Mutex::new(Vec::new());

fn set_last(elements: Vec<Scanned>) {
    *LAST.lock().unwrap_or_else(|p| p.into_inner()) = elements;
}

/// Reads the active hosted window (`None`: no window, no tree, or not Windows).
pub fn read_hosted() -> Option<RawScan> {
    #[cfg(windows)]
    {
        win::read_active()
    }
    #[cfg(not(windows))]
    {
        None
    }
}

/// The chrome parts of a scan that lie in its frame, after the elements (so they win ties).
fn chrome_of(raw: &RawScan) -> Vec<Scanned> {
    raw.chrome
        .iter()
        .filter_map(|c| {
            let bounds = fraction_of(c.rect, raw.frame)?;
            let name = c.part.to_owned();
            Some(Scanned { id: None, part: Some(c.part), role: "chrome".into(), name, depth: c.depth, bounds: Some(bounds) })
        })
        .collect()
}

/// Takes a reader's result: too few elements means no adapter. With a `project` the elements are
/// written to its UI index (ids, boxes, `missing` marks); either way the scan is kept for
/// [`element_at_core`], together with the window's chrome parts (those stay pickable even
/// without an adapter).
pub fn scan_core<H: DesignHost>(host: &H, project: Option<&str>, raw: Option<RawScan>) -> Result<ScanOutcome, DesignError> {
    let Some(raw) = raw else {
        set_last(Vec::new());
        return Ok(ScanOutcome::none());
    };
    let chrome = chrome_of(&raw);
    if raw.found.len() < MIN_ELEMENTS {
        set_last(chrome);
        return Ok(ScanOutcome::none());
    }
    let bounds: Vec<Option<Rect01>> = raw.found.iter().map(|f| f.rect.and_then(|r| fraction_of(r, raw.frame))).collect();
    let ids: Vec<Option<String>> = match project {
        Some(project) => {
            let project = resolve_project(project)?;
            let keys: Vec<ElementKey> = raw.found.iter().map(|f| key_of(&raw.app, &raw.screen, f)).collect();
            let data = host.data_dir().map_err(DesignError::Io)?;
            upsert_scanned(&data, &project.key, &project.root_text(), &keys, &bounds)?.into_iter().map(Some).collect()
        }
        None => vec![None; raw.found.len()],
    };
    let indexed = project.is_some();
    let scanned = raw
        .found
        .iter()
        .zip(bounds)
        .zip(ids)
        .map(|((f, bounds), id)| Scanned { id, part: None, role: f.role.clone(), name: f.name.clone(), depth: f.depth, bounds })
        .collect::<Vec<_>>();
    let count = scanned.len();
    set_last(scanned.into_iter().chain(chrome).collect());
    Ok(ScanOutcome { adapter: ADAPTER_UIA, count, indexed, app: Some(raw.app), screen: Some(raw.screen) })
}

/// The deepest element of the last scan at point (`x`, `y`) of the layer (fractions).
pub fn element_at_core(x: f64, y: f64) -> Option<ElementHit> {
    if !(0.0..=1.0).contains(&x) || !(0.0..=1.0).contains(&y) {
        return None;
    }
    let last = LAST.lock().unwrap_or_else(|p| p.into_inner());
    let hit = deepest_at(&last, x, y)?;
    Some(ElementHit {
        id: hit.id.clone(),
        part: hit.part.map(str::to_owned),
        role: hit.role.clone(),
        name: hit.name.clone(),
        bounds: hit.bounds?,
    })
}

/// The stored box of element `el` of `project` (for a highlight that names only the element).
pub fn element_box_core<H: DesignHost>(host: &H, project: &str, el: &str) -> Result<Option<Rect01>, DesignError> {
    if !is_element_id(el) {
        return Err(DesignError::BadInput(format!("`el` must look like E12, got `{el}`")));
    }
    let project = resolve_project(project)?;
    element_bounds(&host.data_dir().map_err(DesignError::Io)?, &project.key, &project.root_text(), el)
}
