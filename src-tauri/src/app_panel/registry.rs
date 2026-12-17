use super::*;

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub id: String,
    pub hwnd: isize,
    pub saved: Saved,
    /// One of the user's own apps (any program) and not a browser `--app` window: framed and
    /// clipped by its client area.
    pub custom: bool,
    /// How a browser app window shows its top (ignored for own apps).
    pub mode: app_panel_apps::WindowMode,
    /// Free mode: the window's outer rectangle relative to the dock box. None: locked to the dock.
    pub free: Option<PhysicalRect>,
}

impl Entry {
    pub fn hosting(&self) -> Hosting {
        Hosting::of_entry(&self.id, self.custom, self.mode)
    }
}

/// Event the follow loop sends with the new `PanelState` when a hosted window went away on its
/// own (closed from its caption, or its process ended), so the page drops that tab.
pub const STATE_EVENT: &str = "app-panel-state";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PanelState {
    pub apps: Vec<String>,
    pub active: Option<String>,
    /// Tabs whose window is in free mode (the others are locked to the dock).
    pub free: Vec<String>,
}

#[derive(Default)]
pub struct Registry {
    pub(crate) entries: Vec<Entry>,
    pub(crate) active: Option<String>,
}

impl Registry {
    /// Adds a hosted window and makes it active. An id that is already hosted is refused
    /// (returns false, nothing changes): one id never owns two windows.
    pub fn add(&mut self, entry: Entry) -> bool {
        if self.contains(&entry.id) {
            return false;
        }
        self.active = Some(entry.id.clone());
        self.entries.push(entry);
        true
    }

    pub fn contains(&self, id: &str) -> bool {
        self.entries.iter().any(|e| e.id == id)
    }

    pub fn activate(&mut self, id: &str) -> bool {
        if self.contains(id) {
            self.active = Some(id.to_owned());
            true
        } else {
            false
        }
    }

    pub fn active_id(&self) -> Option<&str> {
        self.active.as_deref()
    }

    pub fn hwnds(&self) -> Vec<isize> {
        self.entries.iter().map(|e| e.hwnd).collect()
    }

    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// Removes an entry; if it was active, the previous neighbour (else the next) becomes active.
    pub fn remove(&mut self, id: &str) -> Option<Entry> {
        let index = self.entries.iter().position(|e| e.id == id)?;
        let removed = self.entries.remove(index);
        if self.active.as_deref() == Some(id) {
            let next = index.checked_sub(1).or(if self.entries.is_empty() {
                None
            } else {
                Some(0)
            });
            self.active = next.and_then(|i| self.entries.get(i)).map(|e| e.id.clone());
        }
        Some(removed)
    }

    pub fn drain(&mut self) -> Vec<Entry> {
        self.active = None;
        std::mem::take(&mut self.entries)
    }

    /// Drops entries whose window no longer exists.
    /// Drops the entries whose window is gone and returns their ids.
    pub fn prune(&mut self, alive: impl Fn(isize) -> bool) -> Vec<String> {
        let gone: Vec<String> = self
            .entries
            .iter()
            .filter(|e| !alive(e.hwnd))
            .map(|e| e.id.clone())
            .collect();
        for id in &gone {
            self.remove(id);
        }
        gone
    }

    pub fn state(&self) -> PanelState {
        PanelState {
            apps: self.entries.iter().map(|e| e.id.clone()).collect(),
            active: self.active.clone(),
            free: self
                .entries
                .iter()
                .filter(|e| e.free.is_some())
                .map(|e| e.id.clone())
                .collect(),
        }
    }

    /// Switches a tab to free mode at `rect` (relative to the dock box) or back to locked (None).
    pub fn set_free(&mut self, id: &str, rect: Option<PhysicalRect>) -> bool {
        match self.entries.iter_mut().find(|e| e.id == id) {
            Some(entry) => {
                entry.free = rect;
                true
            }
            None => false,
        }
    }

    /// Takes the rectangle the follow loop saw a free window moved to, and returns the tab's id.
    /// A tab that is locked by now (a mode change raced with the pass) stays locked.
    pub fn remember_free(&mut self, hwnd: isize, rect: PhysicalRect) -> Option<String> {
        let entry = self
            .entries
            .iter_mut()
            .find(|e| e.hwnd == hwnd && e.free.is_some())?;
        entry.free = Some(rect);
        Some(entry.id.clone())
    }
}
