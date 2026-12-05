use super::*;

#[derive(Serialize, Deserialize)]
pub(crate) struct StoreFile {
    pub(crate) version: u32,
    pub(crate) apps: Vec<CustomApp>,
    /// Older store files have no window preferences: every app starts locked.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(crate) windows: BTreeMap<String, WindowPref>,
}

/// Where a hosted window sits on the dock: locked (fills the dock box, the default) or free.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DockMode {
    Locked,
    Free,
}

/// A free window's outer rectangle in device pixels, relative to the top left corner of the dock
/// box. Pixels, not fractions of the dock: the size the user chose must not change when the dock is
/// resized; it is only clamped into a smaller dock when placed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FreeRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Largest coordinate or size a stored rectangle may have (anything above is a hand-edited file).
pub(crate) const MAX_FREE_COORD: i32 = 32_768;

impl FreeRect {
    pub(crate) fn plausible(&self) -> bool {
        let size = 1..=MAX_FREE_COORD;
        let place = -MAX_FREE_COORD..=MAX_FREE_COORD;
        size.contains(&self.width)
            && size.contains(&self.height)
            && place.contains(&self.x)
            && place.contains(&self.y)
    }
}

/// The stored window preference of one app.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowPref {
    pub mode: DockMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<FreeRect>,
}

/// Window preferences by app id (a ready-made id or a saved app id). Absence means locked.
pub type WindowPrefs = BTreeMap<String, WindowPref>;

/// Everything the store file holds.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Store {
    pub apps: Vec<CustomApp>,
    pub windows: WindowPrefs,
}
