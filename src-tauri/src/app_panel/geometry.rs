use super::*;

/// The page sends the dock box in device pixels (CSS pixels times window.devicePixelRatio,
/// which includes the webview zoom); only rounding is left to do.
pub fn round_rect(rect: DockRect) -> PhysicalRect {
    PhysicalRect {
        x: rect.x.round() as i32,
        y: rect.y.round() as i32,
        width: rect.width.round() as i32,
        height: rect.height.round() as i32,
    }
}

/// Gap between a hosted window's outer rectangle and its client area: Chromium keeps
/// invisible frame bands (7 px left, right and bottom at 100%) even without WS_THICKFRAME.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Insets {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// `window` is the outer rectangle in screen pixels, `client_origin` the screen position of the
/// client area's top left corner and `client_size` its width and height.
pub fn measure_insets(
    window: PhysicalRect,
    client_origin: (i32, i32),
    client_size: (i32, i32),
) -> Insets {
    let left = (client_origin.0 - window.x).max(0);
    let top = (client_origin.1 - window.y).max(0);
    Insets {
        left,
        top,
        right: (window.width - client_size.0 - left).max(0),
        bottom: (window.height - client_size.1 - top).max(0),
    }
}

/// Outer window rectangle (relative to the parent client area) and the visible region
/// (relative to the window) so that only the page area shows, exactly on `dock`: the window
/// grows by the insets and by the caption band Chromium draws at the top of its client area,
/// and the region cuts all of them away.
pub fn hosted_frame(
    dock: PhysicalRect,
    insets: Insets,
    caption: i32,
) -> (PhysicalRect, PhysicalRect) {
    let window = PhysicalRect {
        x: dock.x - insets.left,
        y: dock.y - insets.top - caption,
        width: dock.width + insets.left + insets.right,
        height: dock.height + insets.top + caption + insets.bottom,
    };
    let visible = PhysicalRect {
        x: insets.left,
        y: insets.top + caption,
        width: dock.width,
        height: dock.height,
    };
    (window, visible)
}

/// Insets of a window shown whole (`Hosting::Whole`): only its invisible resize borders, the
/// distance from the outer rectangle to the visible frame (`DWMWA_EXTENDED_FRAME_BOUNDS`), so
/// title bar, icon and visible border stay. Without a visible frame inside the outer rectangle
/// the client insets are used for the sides and bottom, and the top keeps the title bar.
pub fn whole_insets(window: PhysicalRect, visible: Option<PhysicalRect>, client: Insets) -> Insets {
    let inside = |v: &PhysicalRect| {
        v.width > 0
            && v.height > 0
            && v.x >= window.x
            && v.y >= window.y
            && v.x + v.width <= window.x + window.width
            && v.y + v.height <= window.y + window.height
    };
    match visible.filter(inside) {
        Some(v) => Insets {
            left: v.x - window.x,
            top: v.y - window.y,
            right: window.x + window.width - (v.x + v.width),
            bottom: window.y + window.height - (v.y + v.height),
        },
        None => Insets { top: 0, ..client },
    }
}

/// Caption height in device pixels for a given scale factor.
pub fn caption_height(scale: f64) -> i32 {
    (CAPTION_HEIGHT_AT_100 * scale).round() as i32
}

/// Height of everything Chromium draws above the page inside its client area (caption, plus
/// infobars such as the first-run analytics notice). `content_offset` is where the page widget
/// (`Chrome_RenderWidgetHostHWND`) starts, relative to the top of the outer window rectangle;
/// without a plausible measurement the scaled caption height is used.
pub fn top_band(content_offset: Option<i32>, top_inset: i32, scale: f64) -> i32 {
    top_band_known(content_offset, top_inset, scale, None)
}

/// The band a live page widget shows, when it is plausible (below the frame).
pub fn measured_band(content_offset: Option<i32>, top_inset: i32) -> Option<i32> {
    content_offset
        .map(|offset| offset - top_inset)
        .filter(|band| *band > 0)
}

/// Like `top_band`, but Chromium removes the page widget a few seconds after the page loads, and
/// the caption height differs between profiles and browser versions (31 px on a fresh profile,
/// 34 px measured on a signed-in one, both at 100%). So the last band measured on this window
/// (`known`: band and the scale it was measured at) is used before the generic caption height.
pub fn top_band_known(
    content_offset: Option<i32>,
    top_inset: i32,
    scale: f64,
    known: Option<(i32, f64)>,
) -> i32 {
    if let Some(band) = measured_band(content_offset, top_inset) {
        return band;
    }
    match known {
        Some((band, at)) if band > 0 && at > 0.0 => (band as f64 * scale / at).round() as i32,
        _ => caption_height(scale),
    }
}

/// DWMWA_SYSTEMBACKDROP_TYPE value for "none".
pub const BACKDROP_NONE: i32 = 1;

/// The Windows 11 system backdrop is painted over the whole window rectangle and ignores the
/// clip region, so it has to be off while a window is hosted. `current` is the live value;
/// returns the value to set, or `None` when nothing needs to change.
pub fn backdrop_change(current: i32) -> Option<i32> {
    (current != BACKDROP_NONE).then_some(BACKDROP_NONE)
}

// ---------------------------------------------------------------------------
// Browser choice and launch
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct Browser {
    pub name: &'static str,
    pub exe: PathBuf,
}

/// Install locations in preference order: Brave first, then Edge (ships with Windows).
pub fn browser_candidates(
    program_files: Option<&str>,
    program_files_x86: Option<&str>,
    local_app_data: Option<&str>,
) -> Vec<Browser> {
    let brave = ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"];
    let edge = ["Microsoft", "Edge", "Application", "msedge.exe"];
    let join =
        |root: &str, parts: &[&str]| parts.iter().fold(PathBuf::from(root), |p, c| p.join(c));
    let mut list = Vec::new();
    for root in [program_files, program_files_x86, local_app_data]
        .into_iter()
        .flatten()
    {
        list.push(Browser {
            name: "Brave",
            exe: join(root, &brave),
        });
    }
    for root in [program_files_x86, program_files].into_iter().flatten() {
        list.push(Browser {
            name: "Edge",
            exe: join(root, &edge),
        });
    }
    list
}

pub fn pick_browser<'a>(
    candidates: &'a [Browser],
    exists: &dyn Fn(&Path) -> bool,
) -> Option<&'a Browser> {
    candidates.iter().find(|b| exists(&b.exe))
}

/// Default profile: no `--user-data-dir`, so the user's own accounts are used. When the
/// browser already runs, the launcher hands the request over and exits.
pub fn app_launch_args(url: &str) -> Vec<String> {
    vec![format!("--app={url}")]
}

// ---------------------------------------------------------------------------
// Window selection
// ---------------------------------------------------------------------------

/// Main browser windows carry a browser-name suffix; `--app` windows show the page title.
pub fn is_main_browser_title(title: &str) -> bool {
    let clean: String = title.chars().filter(|c| *c != '\u{200b}').collect();
    [
        " - Brave",
        " - Microsoft Edge",
        " - Google Chrome",
        " - Chromium",
    ]
    .iter()
    .any(|suffix| clean.ends_with(suffix))
}
