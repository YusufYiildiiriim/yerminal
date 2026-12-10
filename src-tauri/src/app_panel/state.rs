use super::*;

/// Process-wide so that the exit paths and the panic hook can release windows too.
///
/// Lock rules (a browser window that does not answer must never freeze yerminal):
/// - `PANEL` is held for bookkeeping only, never across a call into a foreign window;
/// - the window calls of one pass run under `DRIVER` alone (see `run_pass`), which also keeps
///   passes from overlapping; order is always `DRIVER` then `PANEL`;
/// - exit paths wait for either lock with a time limit (`try_lock_for`).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct Panel {
    pub(crate) registry: Registry,
    /// False while an HTML dialog or menu needs the area the native window covers.
    pub(crate) shown: bool,
    /// Latest dock box from the page (client relative, device pixels): the follow loop's target.
    pub(crate) dock: Option<PhysicalRect>,
    pub(crate) main: isize,
    pub(crate) scale: f64,
    /// Copy of what the last pass applied (the driver owns the original); readers use this one.
    pub(crate) applied: Applied,
    /// True while the follow thread runs (it stops when the last window is gone).
    pub(crate) following: bool,
    /// App data folder that holds the rescue file (see `app_panel_rescue`).
    pub(crate) rescue_dir: Option<PathBuf>,
    /// Number of the newest placement request applied (see `accept_place_seq`).
    pub(crate) place_seq: u64,
    /// Number of the newest hide or show request applied (see `accept_visible`).
    pub(crate) visible_seq: u64,
    /// A tab was clicked since the last pass (see `take_restore`).
    pub(crate) restore: bool,
    /// A window mode changed since the last pass: the active window is placed again.
    pub(crate) replace: bool,
    /// Tabs whose free rectangle the follow loop changed and that are not stored yet.
    pub(crate) free_dirty: Vec<String>,
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) static PANEL: Mutex<Panel> = Mutex::new(Panel {
    registry: Registry {
        entries: Vec::new(),
        active: None,
    },
    shown: true,
    dock: None,
    main: 0,
    scale: 1.0,
    applied: Applied {
        hwnd: None,
        visible: false,
        rect: None,
        suspended: false,
        placed: None,
        fit: false,
    },
    following: false,
    rescue_dir: None,
    place_seq: 0,
    visible_seq: 0,
    restore: false,
    replace: false,
    free_dirty: Vec::new(),
});

/// Placement requests run on separate threads and can arrive out of order; only a request newer
/// than the last applied one counts (the page numbers them upward).
pub fn accept_place_seq(last: &mut u64, seq: u64) -> bool {
    if seq > *last {
        *last = seq;
        true
    } else {
        false
    }
}

/// Hide and show requests run on separate threads too: a show sent before the app selection
/// opened can land after the hide sent for it. Only a request newer than the last applied one
/// changes `shown`, so a late older show cannot bring the window back over the selection.
pub fn accept_visible(shown: &mut bool, last: &mut u64, visible: bool, seq: u64) -> bool {
    if !accept_place_seq(last, seq) {
        return false;
    }
    *shown = visible;
    true
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn lock_panel() -> std::sync::MutexGuard<'static, Panel> {
    PANEL
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// State that only the window passes use; whoever holds this lock is the one thread allowed to
/// touch the hosted windows.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct Driver {
    pub(crate) applied: Applied,
    /// Band above the page that the last placement clipped away (device pixels).
    pub(crate) band: i32,
    /// When the last placement happened (drift repairs are rate limited).
    pub(crate) placed_at: Option<std::time::Instant>,
    /// What the rescue file contains right now (rewritten only when it changes).
    pub(crate) rescue_last: Option<RescueFile>,
    /// The watchdog process was started.
    pub(crate) watchdog: bool,
    /// Windows found to keep their own aspect ratio: fitted again whenever their tab comes back.
    pub(crate) fitted: Vec<isize>,
    /// Pass counter; side toolbars of own apps are looked for again every so many passes.
    pub(crate) ticks: u32,
    /// Free rectangles the user gave a window during this pass (window, rectangle relative to the dock).
    pub(crate) remembered: Vec<(isize, PhysicalRect)>,
    /// The free window whose move/size loop ran on the last pass.
    pub(crate) dragging: Option<isize>,
    /// When the hosted window was last shown again after yerminal had hidden it (an HTML dialog
    /// or menu needed the area): it may still settle its size for a moment.
    pub(crate) reshown_at: Option<std::time::Instant>,
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) static DRIVER: Mutex<Driver> = Mutex::new(Driver {
    applied: Applied {
        hwnd: None,
        visible: false,
        rect: None,
        suspended: false,
        placed: None,
        fit: false,
    },
    band: 0,
    placed_at: None,
    rescue_last: None,
    watchdog: false,
    fitted: Vec::new(),
    ticks: 0,
    remembered: Vec::new(),
    dragging: None,
    reshown_at: None,
});

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn lock_driver() -> std::sync::MutexGuard<'static, Driver> {
    DRIVER
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// What a pass needs from the panel, copied under the lock so the window calls can run without it.
#[derive(Debug, Clone)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct Inputs {
    pub(crate) main: isize,
    pub(crate) scale: f64,
    pub(crate) dock: Option<PhysicalRect>,
    pub(crate) shown: bool,
    pub(crate) active: Option<isize>,
    pub(crate) entries: Vec<Entry>,
    pub(crate) rescue_dir: Option<PathBuf>,
    pub(crate) restore: bool,
    pub(crate) replace: bool,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Inputs {
    pub(crate) fn capture(panel: &mut Panel) -> Inputs {
        let active = panel
            .registry
            .active_id()
            .and_then(|id| panel.registry.entries().iter().find(|e| e.id == id))
            .map(|e| e.hwnd);
        Inputs {
            main: panel.main,
            scale: panel.scale,
            dock: panel.dock,
            shown: panel.shown,
            active,
            entries: panel.registry.entries().to_vec(),
            rescue_dir: panel.rescue_dir.clone(),
            restore: take_restore(&mut panel.restore),
            replace: std::mem::take(&mut panel.replace),
        }
    }
}

/// One pass over the screen: copy the inputs (short `PANEL` lock), make the window calls with no
/// `PANEL` lock held, then publish what was applied (short lock again).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn run_pass(exec: impl FnOnce(&Inputs, &mut Driver)) {
    let mut driver = lock_driver();
    let inputs = Inputs::capture(&mut lock_panel());
    exec(&inputs, &mut driver);
    let mut panel = lock_panel();
    panel.applied = driver.applied;
    for (hwnd, rect) in std::mem::take(&mut driver.remembered) {
        if let Some(id) = panel.registry.remember_free(hwnd, rect) {
            if !panel.free_dirty.contains(&id) {
                panel.free_dirty.push(id);
            }
        }
    }
}

/// The rescue file may be deleted only when the windows were given back and no earlier release was
/// abandoned (the exit path calls `release_all` twice; the second call finds nothing left to do).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn rescue_file_may_go(finished: bool, abandoned_before: bool) -> bool {
    finished && !abandoned_before
}

/// `lock` with a time limit; `None` when somebody keeps it longer. Poisoning is ignored.
pub fn try_lock_for<T>(
    mutex: &'static Mutex<T>,
    limit: std::time::Duration,
) -> Option<std::sync::MutexGuard<'static, T>> {
    let deadline = std::time::Instant::now() + limit;
    loop {
        match mutex.try_lock() {
            Ok(guard) => return Some(guard),
            Err(std::sync::TryLockError::Poisoned(poisoned)) => return Some(poisoned.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) => {}
        }
        if std::time::Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

/// Runs `work` on its own thread and waits at most `limit` for the result. A call that never
/// returns (a hung browser window) is abandoned instead of freezing the caller.
pub fn run_bounded<T: Send + 'static>(
    limit: std::time::Duration,
    work: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work());
    });
    rx.recv_timeout(limit).ok()
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
