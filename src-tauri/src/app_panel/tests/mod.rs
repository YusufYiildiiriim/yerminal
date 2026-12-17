use super::*;
use std::path::{Path, PathBuf};
use std::time::Duration;

mod caption_hosting_tests;
mod capture_tests;
mod drift_tests;
mod fit_mode_tests;
mod fit_tests;
mod free_drag_tests;
mod free_tests;
mod fullscreen_tests;
mod geometry_tests;
mod icon_tests;
mod locks_tests;
mod own_apps_tests;
mod own_measure_tests;
mod placement_tests;
mod registry_tests;
mod restore_requests_tests;
mod restore_tests;
mod toolbars_bands_tests;
mod whole_hosting_tests;
mod window_pick_tests;
mod window_state_tests;
mod zorder_tests;

const CLASS: &str = "Chrome_WidgetWin_1";
const BROWSER: &str = r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe";
/// WS_OVERLAPPEDWINDOW style of a Chromium app window (measured on Brave).
const APP_STYLE: u32 = 0x16CF_0000;

fn window(hwnd: isize, title: &str) -> TopWindow {
    TopWindow {
        hwnd,
        pid: 10,
        class: CLASS.to_owned(),
        title: title.to_owned(),
        visible: true,
        has_owner: false,
        exe: BROWSER.to_owned(),
        style: APP_STYLE,
        ex_style: 0x0020_0100,
    }
}

fn entry(id: &str, hwnd: isize) -> Entry {
    Entry {
        id: id.to_owned(),
        hwnd,
        saved: Saved {
            x: 10,
            y: 20,
            width: 800,
            height: 600,
        },
        custom: false,
        mode: app_panel_apps::WindowMode::default(),
        free: None,
    }
}
use drift_tests::*;
use free_tests::*;
use fullscreen_tests::*;
use own_apps_tests::*;
use placement_tests::*;
