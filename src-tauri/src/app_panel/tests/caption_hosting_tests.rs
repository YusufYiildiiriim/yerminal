use super::*;

#[test]
pub(crate) fn ready_made_apps_show_their_caption_by_default() {
    for app in app_panel_apps::BUILTIN_APPS.iter() {
        assert_eq!(app.mode, app_panel_apps::WindowMode::Caption, "{}", app.id);
    }
    assert_eq!(
        app_panel_apps::WindowMode::default(),
        app_panel_apps::WindowMode::Caption
    );
}

#[test]
pub(crate) fn a_window_that_shows_its_caption_has_no_band_to_crop() {
    // A live page widget 34 px below the top and a remembered band: neither is cropped.
    assert_eq!(
        hosted_band(Hosting::Caption, Some(34), 0, 1.0, Some((34, 1.0))),
        0
    );
    assert_eq!(hosted_band(Hosting::Caption, None, 0, 1.5, None), 0);
}

#[test]
pub(crate) fn the_crop_mode_still_crops_the_band_above_the_page() {
    assert_eq!(hosted_band(Hosting::Crop, Some(34), 0, 1.0, None), 34);
    assert_eq!(
        hosted_band(Hosting::Crop, None, 0, 1.0, Some((34, 1.0))),
        34
    );
    assert_eq!(hosted_band(Hosting::Crop, None, 0, 1.0, None), 31);
}

#[test]
pub(crate) fn own_apps_keep_their_client_area_band() {
    assert_eq!(hosted_band(Hosting::Own, Some(40), 30, 1.0, None), 10);
    assert_eq!(hosted_band(Hosting::Own, None, 30, 1.0, None), 0);
}

#[test]
pub(crate) fn the_hosting_follows_the_app_kind_and_its_window_mode() {
    use app_panel_apps::WindowMode;
    assert_eq!(Hosting::of(true, WindowMode::Caption), Hosting::Own);
    assert_eq!(Hosting::of(true, WindowMode::Crop), Hosting::Own);
    assert_eq!(Hosting::of(false, WindowMode::Caption), Hosting::Caption);
    assert_eq!(Hosting::of(false, WindowMode::Crop), Hosting::Crop);
}

// The caption's minimize button (#72): the window is left minimised (not fought back), and a click
// on its tab, or switching to it, restores it without focus and places it on the dock again.
