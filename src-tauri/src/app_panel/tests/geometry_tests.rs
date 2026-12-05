use super::*;

#[test]
pub(crate) fn device_rect_is_rounded_to_whole_pixels() {
    let rect = DockRect {
        x: 820.83,
        y: 111.98,
        width: 379.17,
        height: 638.85,
    };
    assert_eq!(
        round_rect(rect),
        PhysicalRect {
            x: 821,
            y: 112,
            width: 379,
            height: 639
        }
    );
}

// Measured 2026-11-26 on a 1440x900 client at webview zoom 1.2: the dock box was 379x639 CSS px,
// i.e. 455x767 device px, while the window scale factor stayed 1.0. The webview's pixel ratio,
// not the window scale factor, converts CSS px to device px; the page sends device px.
#[test]
pub(crate) fn hosted_frame_grows_by_the_insets_and_caption_and_clips_to_the_dock() {
    let dock = PhysicalRect {
        x: 985,
        y: 134,
        width: 455,
        height: 766,
    };
    let insets = Insets {
        left: 7,
        top: 0,
        right: 7,
        bottom: 7,
    };
    let (window, visible) = hosted_frame(dock, insets, 31);
    assert_eq!(
        window,
        PhysicalRect {
            x: 978,
            y: 103,
            width: 469,
            height: 804
        }
    );
    assert_eq!(
        visible,
        PhysicalRect {
            x: 7,
            y: 31,
            width: 455,
            height: 766
        }
    );
}

#[test]
pub(crate) fn visible_area_lands_exactly_on_the_dock_after_placing_the_window() {
    let dock = PhysicalRect {
        x: 400,
        y: 90,
        width: 300,
        height: 500,
    };
    let insets = Insets {
        left: 8,
        top: 1,
        right: 9,
        bottom: 6,
    };
    let (window, visible) = hosted_frame(dock, insets, 31);
    assert_eq!(
        (window.x + visible.x, window.y + visible.y),
        (dock.x, dock.y)
    );
    assert_eq!((visible.width, visible.height), (dock.width, dock.height));
    assert!(window.x + visible.x + visible.width <= window.x + window.width);
    assert!(window.y + visible.y + visible.height <= window.y + window.height);
}

#[test]
pub(crate) fn insets_are_the_gap_between_window_rect_and_client_rect() {
    let insets = measure_insets(
        PhysicalRect {
            x: 1059,
            y: 264,
            width: 379,
            height: 670,
        },
        (1066, 264),
        (365, 663),
    );
    assert_eq!(
        insets,
        Insets {
            left: 7,
            top: 0,
            right: 7,
            bottom: 7
        }
    );
}

#[test]
pub(crate) fn insets_never_go_negative() {
    let insets = measure_insets(
        PhysicalRect {
            x: 10,
            y: 10,
            width: 100,
            height: 100,
        },
        (10, 10),
        (120, 120),
    );
    assert_eq!(
        insets,
        Insets {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0
        }
    );
}

#[test]
pub(crate) fn caption_height_scales_with_the_display() {
    assert_eq!(caption_height(1.0), 31);
    assert_eq!(caption_height(1.5), 47);
}

// Measured 2026-11-26, isolated Brave --app window at scale 1.2: window top 240, content
// (Chrome_RenderWidgetHostHWND) 102 px below it on example.com and youtube.com alike. 37 px
// is the caption, the other 65 px a first-run infobar; a fixed caption left the infobar visible.
#[test]
pub(crate) fn top_band_is_the_measured_content_offset_minus_the_top_inset() {
    assert_eq!(top_band(Some(102), 0, 1.2), 102);
    assert_eq!(top_band(Some(102), 1, 1.2), 101);
}

#[test]
pub(crate) fn top_band_without_infobar_equals_the_caption() {
    assert_eq!(top_band(Some(37), 0, 1.2), 37);
}

#[test]
pub(crate) fn top_band_falls_back_to_the_scaled_caption_when_nothing_was_measured() {
    assert_eq!(top_band(None, 0, 1.0), 31);
    assert_eq!(top_band(None, 0, 1.5), 47);
    assert_eq!(top_band(Some(0), 2, 1.0), 31);
}

// Measured 2026-11-26: Windows 11 paints the system backdrop (Mica, DWMWA_SYSTEMBACKDROP_TYPE 2)
// over the whole window rectangle and ignores SetWindowRgn, which left a dark band where the
// region cuts the caption. With backdrop type 1 (none) the region clips everything.
#[test]
pub(crate) fn backdrop_is_switched_off_only_when_something_is_drawn() {
    assert_eq!(backdrop_change(2), Some(1));
    assert_eq!(backdrop_change(0), Some(1));
    assert_eq!(backdrop_change(1), None);
}

#[test]
pub(crate) fn launch_args_use_only_the_app_flag_and_never_an_isolated_profile() {
    assert_eq!(
        app_launch_args("https://music.youtube.com"),
        vec!["--app=https://music.youtube.com".to_owned()]
    );
}
