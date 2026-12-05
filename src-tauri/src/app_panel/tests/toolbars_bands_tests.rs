use super::*;

pub(crate) fn owned(hwnd: isize, owner: isize, visible: bool, ex_style: u32) -> OwnedWindow {
    OwnedWindow {
        hwnd,
        owner,
        visible,
        ex_style,
    }
}

#[test]
pub(crate) fn the_side_toolbar_of_a_hosted_window_is_found_by_its_owner_and_tool_style() {
    let list = [
        owned(11, 7, true, 0x80),  // the emulator side toolbar: an owned tool window
        owned(12, 7, true, 0x100), // an owned window that is not a tool window (a dialog)
        owned(13, 9, true, 0x80),  // a tool window of another program
        owned(14, 7, false, 0x80), // hidden by its own program: never shown by us later
        owned(15, 0, true, 0x80),  // a tool window without an owner
    ];
    assert_eq!(side_tools(7, &list), vec![11]);
    assert!(side_tools(0, &list).is_empty());
}

#[test]
pub(crate) fn side_toolbars_hidden_once_stay_remembered_until_released() {
    // A hidden toolbar is invisible on the next look, so it is kept from the earlier one.
    let mut known = vec![11];
    remember_tools(&mut known, &[]);
    remember_tools(&mut known, &[11, 16]);
    assert_eq!(known, vec![11, 16]);
}

// The page widget (Chrome_RenderWidgetHostHWND) that tells where the page starts is removed by
// Chromium a few seconds after the page loads. Measured on a signed-in profile at 100%: the band
// was 34 px while the widget existed, and the 31 px fallback then left a strip of the caption (#71).

#[test]
pub(crate) fn a_measured_band_is_kept_only_when_it_is_plausible() {
    assert_eq!(measured_band(Some(34), 0), Some(34));
    assert_eq!(measured_band(Some(36), 2), Some(34));
    assert_eq!(measured_band(None, 0), None);
    assert_eq!(measured_band(Some(0), 2), None);
}

#[test]
pub(crate) fn the_remembered_band_is_used_once_the_page_widget_is_gone() {
    assert_eq!(top_band_known(None, 0, 1.0, Some((34, 1.0))), 34);
}

#[test]
pub(crate) fn a_live_measurement_wins_over_the_remembered_band() {
    // An infobar appeared: the live widget offset is the truth.
    assert_eq!(top_band_known(Some(70), 0, 1.0, Some((34, 1.0))), 70);
}

#[test]
pub(crate) fn a_remembered_band_follows_a_scale_change() {
    assert_eq!(top_band_known(None, 0, 1.5, Some((34, 1.0))), 51);
}

#[test]
pub(crate) fn without_any_measurement_the_scaled_caption_is_still_the_fallback() {
    assert_eq!(top_band_known(None, 0, 1.0, None), 31);
    assert_eq!(top_band_known(Some(0), 0, 1.5, None), 47);
}

// Browser app windows keep their own caption by default (#72): the whole window, caption
// included, sits on the dock box. Cropping the band above the page is a non-default mode.
