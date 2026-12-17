use super::*;
use app_panel_apps::WindowMode;

fn rect(x: i32, y: i32, width: i32, height: i32) -> PhysicalRect {
    PhysicalRect {
        x,
        y,
        width,
        height,
    }
}

// #184: a program the design area started is shown with its own title bar and icon.
#[test]
pub(crate) fn a_program_the_design_area_started_is_shown_whole() {
    assert_eq!(
        Hosting::of_entry("design-launch-4242", true, WindowMode::Caption),
        Hosting::Whole
    );
    assert_eq!(
        Hosting::of_entry("design-launch-4242", true, WindowMode::Crop),
        Hosting::Whole
    );
}

#[test]
pub(crate) fn apps_of_the_dock_keep_their_hosting() {
    assert_eq!(
        Hosting::of_entry("notepad", true, WindowMode::Caption),
        Hosting::Own
    );
    assert_eq!(
        Hosting::of_entry("claude", false, WindowMode::Crop),
        Hosting::Crop
    );
    // Only own programs are shown whole, never a browser window, whatever its id.
    assert_eq!(
        Hosting::of_entry("design-launch-1", false, WindowMode::Caption),
        Hosting::Caption
    );
}

#[test]
pub(crate) fn an_entry_reports_the_hosting_of_its_id() {
    let entry = |id: &str| Entry {
        id: id.to_owned(),
        hwnd: 1,
        saved: Saved {
            x: 0,
            y: 0,
            width: 100,
            height: 100,
        },
        custom: true,
        mode: WindowMode::Caption,
        free: None,
    };
    assert_eq!(entry("design-launch-7").hosting(), Hosting::Whole);
    assert_eq!(entry("paint").hosting(), Hosting::Own);
}

#[test]
pub(crate) fn a_whole_window_has_no_band_to_cut() {
    assert_eq!(hosted_band(Hosting::Whole, Some(40), 30, 1.0, None), 0);
    assert_eq!(
        hosted_band(Hosting::Whole, None, 0, 1.5, Some((34, 1.0))),
        0
    );
}

#[test]
pub(crate) fn whole_insets_cut_only_the_invisible_resize_borders() {
    // Windows 11 at 100%: 7 px invisible borders left, right and bottom, none at the top.
    let window = rect(100, 50, 814, 607);
    let visible = rect(107, 50, 800, 600);
    let client = Insets {
        left: 8,
        top: 31,
        right: 8,
        bottom: 8,
    };
    assert_eq!(
        whole_insets(window, Some(visible), client),
        Insets {
            left: 7,
            top: 0,
            right: 7,
            bottom: 7
        }
    );
}

#[test]
pub(crate) fn whole_insets_keep_the_title_bar_without_a_visible_frame() {
    let window = rect(100, 50, 814, 607);
    let client = Insets {
        left: 8,
        top: 31,
        right: 8,
        bottom: 8,
    };
    let kept = Insets {
        left: 8,
        top: 0,
        right: 8,
        bottom: 8,
    };
    assert_eq!(whole_insets(window, None, client), kept);
    // A frame that is empty or lies outside the window is not believed.
    assert_eq!(whole_insets(window, Some(rect(0, 0, 0, 0)), client), kept);
    assert_eq!(
        whole_insets(window, Some(rect(90, 50, 800, 600)), client),
        kept
    );
}
