use super::*;

/// Crops a top-down BGRA image to `crop` (clamped to the image). None when nothing is left or
/// the buffer does not match the stated size.
pub fn crop_bgra(
    src: &[u8],
    src_w: i32,
    src_h: i32,
    crop: PhysicalRect,
) -> Option<(i32, i32, Vec<u8>)> {
    if src_w <= 0 || src_h <= 0 || src.len() != (src_w as usize) * (src_h as usize) * 4 {
        return None;
    }
    let x0 = crop.x.max(0);
    let y0 = crop.y.max(0);
    let x1 = crop.x.saturating_add(crop.width).min(src_w);
    let y1 = crop.y.saturating_add(crop.height).min(src_h);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let (w, h) = (x1 - x0, y1 - y0);
    let mut out = Vec::with_capacity((w as usize) * (h as usize) * 4);
    for y in y0..y1 {
        let start = ((y * src_w + x0) as usize) * 4;
        out.extend_from_slice(&src[start..start + (w as usize) * 4]);
    }
    Some((w, h, out))
}

/// A failed capture (GPU surface not readable) comes back all black: sample the image and
/// report it, so the panel shows its placeholder instead of a black rectangle.
pub fn looks_blank(pixels: &[u8]) -> bool {
    let count = pixels.len() / 4;
    if count == 0 {
        return true;
    }
    let step = (count / 4096).max(1);
    !(0..count)
        .step_by(step)
        .any(|i| pixels[i * 4] != 0 || pixels[i * 4 + 1] != 0 || pixels[i * 4 + 2] != 0)
}

/// Where the captured area (the window's clip box, clamped the way `crop_bgra` clamps it) lies
/// relative to the dock box, in device pixels. The page draws the still frame there, at its own
/// size, so it covers exactly what the window covered (a fitted or free window does not fill the box).
pub fn snapshot_offset(outer: PhysicalRect, clip: PhysicalRect, dock: PhysicalRect) -> (i32, i32) {
    (
        outer.x + clip.x.max(0) - dock.x,
        outer.y + clip.y.max(0) - dock.y,
    )
}

/// Payload for the page: width and height as little-endian u32, the offset from the dock box as
/// little-endian i32 (see `snapshot_offset`), then RGBA rows (`pixels` is BGRA, as captured).
pub fn snapshot_bytes(width: u32, height: u32, offset: (i32, i32), pixels: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(16 + pixels.len());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(&offset.0.to_le_bytes());
    out.extend_from_slice(&offset.1.to_le_bytes());
    // BGRA -> RGBA while copying, so the page can hand the rows to a canvas as they are.
    for &[b, g, r, a] in pixels.as_chunks::<4>().0 {
        out.extend_from_slice(&[r, g, b, a]);
    }
    out
}

// ---------------------------------------------------------------------------
// Hosted window bookkeeping
// ---------------------------------------------------------------------------
