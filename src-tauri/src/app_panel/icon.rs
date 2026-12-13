//! The hosted app's own icon, for the dock header and the app selection (a PNG data URL).
//!
//! Where an icon is read from, in order: the window's own icon (`WM_GETICON`), the window class
//! icon, then the icon of the process executable. A browser `--app` window (a PWA) carries the
//! site's icon on its window while its executable is the browser, so the executable comes last.
//! The Win32 reading lives in `imp_windows::icon`; the order and the pixel work are portable.

use base64::Engine;

/// One place an icon can be read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IconSource {
    /// `WM_GETICON` with `ICON_BIG`.
    WindowBig,
    /// `WM_GETICON` with `ICON_SMALL2` (the small icon, or one the system made from the big one).
    WindowSmall2,
    /// `WM_GETICON` with `ICON_SMALL`.
    WindowSmall,
    /// The class icon (`GCLP_HICON`).
    ClassBig,
    /// The small class icon (`GCLP_HICONSM`).
    ClassSmall,
    /// The first icon in the process executable (the last resort).
    Executable,
}

/// The order the sources are tried in: the window first, the executable last.
pub const ICON_SOURCES: [IconSource; 6] = [
    IconSource::WindowBig,
    IconSource::WindowSmall2,
    IconSource::WindowSmall,
    IconSource::ClassBig,
    IconSource::ClassSmall,
    IconSource::Executable,
];

/// Largest icon side accepted (Windows icons go up to 256 px); a larger bitmap is not an icon.
pub const MAX_ICON_SIDE: i32 = 256;

/// Tries the sources in `ICON_SOURCES` order and returns the first icon that could be read.
pub fn first_icon<T>(mut read: impl FnMut(IconSource) -> Option<T>) -> Option<T> {
    ICON_SOURCES.iter().find_map(|source| read(*source))
}

/// Turns an icon's top-down BGRA color bits into RGBA. An icon whose color bits carry alpha keeps
/// it; an older icon without alpha takes it from its AND mask (read as 32-bit rows: a non-zero
/// pixel is transparent). None when the buffers do not match the size or nothing is visible.
pub fn icon_rgba(width: i32, height: i32, color: &[u8], mask: Option<&[u8]>) -> Option<Vec<u8>> {
    if width <= 0 || height <= 0 || width > MAX_ICON_SIDE || height > MAX_ICON_SIDE {
        return None;
    }
    let len = (width as usize) * (height as usize) * 4;
    if color.len() != len || mask.is_some_and(|m| m.len() != len) {
        return None;
    }
    let has_alpha = color.chunks_exact(4).any(|px| px[3] != 0);
    let mut out = Vec::with_capacity(len);
    for (i, px) in color.chunks_exact(4).enumerate() {
        let alpha = if has_alpha {
            px[3]
        } else if mask.is_some_and(|m| m[i * 4] != 0) {
            0
        } else {
            255
        };
        out.extend_from_slice(&[px[2], px[1], px[0], alpha]);
    }
    if out.chunks_exact(4).all(|px| px[3] == 0) {
        return None;
    }
    Some(out)
}

/// Encodes RGBA pixels as a PNG image.
pub fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    if width == 0 || height == 0 || rgba.len() != (width as usize) * (height as usize) * 4 {
        return None;
    }
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
        writer.finish().ok()?;
    }
    Some(bytes)
}

/// The page's form of an icon: `data:image/png;base64,...`.
pub fn png_data_url(png: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}

/// Icon bits (BGRA color, optional mask) to the data URL the page shows.
pub fn icon_data_url(width: i32, height: i32, color: &[u8], mask: Option<&[u8]>) -> Option<String> {
    let rgba = icon_rgba(width, height, color, mask)?;
    encode_png(width as u32, height as u32, &rgba).map(|png| png_data_url(&png))
}
