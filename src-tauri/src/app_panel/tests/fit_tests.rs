use super::*;

#[test]
pub(crate) fn a_portrait_phone_is_fitted_by_height_and_centred_horizontally() {
    // Measured: the emulator client area is 411x914 (0.4497); in a 900x600 box it ends up 270 wide.
    let content = rect(700, 250, 900, 600);
    assert_eq!(
        fit_within(content, 411.0 / 914.0),
        rect(1015, 250, 270, 600)
    );
}

#[test]
pub(crate) fn a_landscape_tablet_is_fitted_by_width_and_centred_vertically() {
    assert_eq!(
        fit_within(rect(0, 0, 400, 600), 1.6),
        rect(0, 175, 400, 250)
    );
}

#[test]
pub(crate) fn a_square_window_in_a_wide_box_is_centred_with_equal_sides() {
    assert_eq!(
        fit_within(rect(10, 20, 500, 300), 1.0),
        rect(110, 20, 300, 300)
    );
}

#[test]
pub(crate) fn a_box_with_the_same_ratio_is_filled_exactly() {
    assert_eq!(fit_within(rect(5, 6, 800, 400), 2.0), rect(5, 6, 800, 400));
}

#[test]
pub(crate) fn a_very_narrow_dock_shrinks_the_window_to_the_width_and_keeps_the_ratio() {
    // Never wider than the box: the height follows the width, centred vertically.
    let fitted = fit_within(rect(100, 0, 50, 800), 0.45);
    assert_eq!((fitted.x, fitted.width, fitted.height), (100, 50, 111));
    assert_eq!(fitted.y, (800 - 111) / 2);
}

#[test]
pub(crate) fn a_very_wide_dock_leaves_equal_gaps_on_both_sides() {
    let fitted = fit_within(rect(0, 0, 3000, 400), 0.45);
    assert_eq!(
        (fitted.x, fitted.y, fitted.width, fitted.height),
        (1410, 0, 180, 400)
    );
}

#[test]
pub(crate) fn a_missing_or_invalid_ratio_fills_the_box() {
    let content = rect(1, 2, 300, 400);
    for aspect in [
        0.0,
        -1.0,
        f64::NAN,
        f64::INFINITY,
        f64::NEG_INFINITY,
        1e-12,
        1e12,
    ] {
        assert_eq!(fit_within(content, aspect), content, "aspect {aspect}");
    }
}

#[test]
pub(crate) fn an_empty_box_stays_empty() {
    assert_eq!(fit_within(rect(4, 5, 0, 0), 0.5), rect(4, 5, 0, 0));
    assert_eq!(fit_within(rect(4, 5, 0, 300), 0.5), rect(4, 5, 0, 300));
    assert_eq!(fit_within(rect(4, 5, 300, 0), 0.5), rect(4, 5, 300, 0));
}

#[test]
pub(crate) fn fitting_rounds_to_whole_pixels_and_never_leaves_the_box() {
    for aspect in [0.3, 0.4497, 0.5625, 0.75, 1.0, 1.333, 1.7777, 2.1, 3.0] {
        for (w, h) in [
            (37, 91),
            (455, 767),
            (575, 1306),
            (900, 600),
            (1, 1),
            (2, 900),
            (900, 2),
        ] {
            let content = rect(13, 29, w, h);
            let r = fit_within(content, aspect);
            assert!(r.width >= 1 && r.height >= 1, "{aspect} {w}x{h}: {r:?}");
            assert!(
                r.x >= content.x && r.y >= content.y,
                "{aspect} {w}x{h}: {r:?}"
            );
            assert!(
                r.x + r.width <= content.x + w && r.y + r.height <= content.y + h,
                "{aspect} {w}x{h}: {r:?}"
            );
            // One dimension is the whole box, the other is within a pixel of the exact value.
            assert!(r.width == w || r.height == h, "{aspect} {w}x{h}: {r:?}");
            let by_width = (r.height as f64 - r.width as f64 / aspect).abs();
            let by_height = (r.width as f64 - r.height as f64 * aspect).abs();
            // A 1 px dimension cannot keep any ratio; everything else stays within a pixel.
            if r.width > 1 && r.height > 1 {
                assert!(
                    by_width <= 1.0 || by_height <= 1.0,
                    "{aspect} {w}x{h}: {r:?}"
                );
            }
        }
    }
}
