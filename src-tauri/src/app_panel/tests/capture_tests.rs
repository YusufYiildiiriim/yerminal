use super::*;

/// `w` x `h` BGRA image whose pixel (x, y) is [x, y, 7, 255].
pub(crate) fn gradient(w: i32, h: i32) -> Vec<u8> {
    let mut v = Vec::new();
    for y in 0..h {
        for x in 0..w {
            v.extend_from_slice(&[x as u8, y as u8, 7, 255]);
        }
    }
    v
}

#[test]
pub(crate) fn crop_keeps_only_the_requested_pixels() {
    let src = gradient(6, 4);
    let (w, h, out) = crop_bgra(
        &src,
        6,
        4,
        PhysicalRect {
            x: 2,
            y: 1,
            width: 3,
            height: 2,
        },
    )
    .unwrap();
    assert_eq!((w, h), (3, 2));
    assert_eq!(out.len(), 3 * 2 * 4);
    assert_eq!(&out[0..4], &[2, 1, 7, 255]);
    assert_eq!(&out[out.len() - 4..], &[4, 2, 7, 255]);
}

#[test]
pub(crate) fn crop_is_clamped_to_the_source() {
    let src = gradient(6, 4);
    let (w, h, out) = crop_bgra(
        &src,
        6,
        4,
        PhysicalRect {
            x: -2,
            y: 3,
            width: 20,
            height: 20,
        },
    )
    .unwrap();
    assert_eq!((w, h), (6, 1));
    assert_eq!(&out[0..4], &[0, 3, 7, 255]);
}

#[test]
pub(crate) fn crop_rejects_empty_or_mismatched_input() {
    let src = gradient(6, 4);
    assert!(crop_bgra(
        &src,
        6,
        4,
        PhysicalRect {
            x: 10,
            y: 0,
            width: 3,
            height: 3
        }
    )
    .is_none());
    assert!(crop_bgra(
        &src,
        6,
        4,
        PhysicalRect {
            x: 0,
            y: 0,
            width: 0,
            height: 3
        }
    )
    .is_none());
    assert!(crop_bgra(
        &src[..10],
        6,
        4,
        PhysicalRect {
            x: 0,
            y: 0,
            width: 3,
            height: 3
        }
    )
    .is_none());
}

#[test]
pub(crate) fn an_all_black_capture_counts_as_failed() {
    assert!(looks_blank(&vec![0u8; 64 * 64 * 4]));
    assert!(looks_blank(&[]));
    let mut img = vec![0u8; 64 * 64 * 4];
    img[(30 * 64 + 31) * 4 + 1] = 90;
    assert!(!looks_blank(&img));
    assert!(!looks_blank(&gradient(32, 32)));
}

#[test]
pub(crate) fn snapshot_payload_starts_with_little_endian_size_and_offset() {
    let bytes = snapshot_bytes(3, 2, (40, -5), &[9u8; 24]);
    assert_eq!(&bytes[0..4], &3u32.to_le_bytes());
    assert_eq!(&bytes[4..8], &2u32.to_le_bytes());
    assert_eq!(&bytes[8..12], &40i32.to_le_bytes());
    assert_eq!(&bytes[12..16], &(-5i32).to_le_bytes());
    assert_eq!(bytes.len(), 16 + 24);
    assert_eq!(bytes[16], 9);
}

#[test]
pub(crate) fn snapshot_payload_carries_rgba_rows_so_the_page_draws_them_without_a_copy() {
    let bgra = [10u8, 20, 30, 255, 1, 2, 3, 128];
    let bytes = snapshot_bytes(2, 1, (0, 0), &bgra);
    assert_eq!(&bytes[16..], &[30u8, 20, 10, 255, 3, 2, 1, 128]);
}

#[test]
pub(crate) fn the_still_frame_sits_where_the_visible_window_is_inside_the_dock() {
    let dock = rect(1000, 200, 900, 600);
    // A fitted window: centred in the dock, its visible box starts 8 px in and 31 px down.
    let outer = rect(1092, 219, 716, 639);
    let clip = rect(8, 31, 700, 600);
    assert_eq!(snapshot_offset(outer, clip, dock), (100, 50));
    // A window that fills the dock: the frame starts at the dock's corner.
    assert_eq!(
        snapshot_offset(rect(992, 169, 916, 639), clip, dock),
        (0, 0)
    );
}

// --- lock discipline (A-2): no foreign window call under the panel lock, bounded waits on exit ---
