use super::*;
use tauri::AppHandle;

pub(crate) const UNSUPPORTED: &str = "App panel is available on Windows only";

pub fn open(
    _app: &AppHandle,
    _id: &str,
    _launch: Launch,
    _rect: DockRect,
) -> Result<PanelState, String> {
    Err(UNSUPPORTED.to_owned())
}

#[cfg(debug_assertions)]
pub fn open_url(
    _app: &AppHandle,
    _id: &str,
    _url: &str,
    _hint: &str,
    _mode: app_panel_apps::WindowMode,
    _rect: DockRect,
) -> Result<PanelState, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn activate(_app: &AppHandle, _id: &str, _rect: DockRect) -> Result<PanelState, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn place(_app: &AppHandle, _rect: DockRect, _seq: u64) -> Result<(), String> {
    Ok(())
}

pub fn close(_app: &AppHandle, _id: &str, _rect: DockRect) -> Result<PanelState, String> {
    Ok(PanelState {
        apps: Vec::new(),
        active: None,
        free: Vec::new(),
    })
}

pub fn close_all() -> PanelState {
    PanelState {
        apps: Vec::new(),
        active: None,
        free: Vec::new(),
    }
}

pub fn set_visible(_visible: bool, _seq: u64) -> Result<(), String> {
    Ok(())
}

pub fn set_mode(
    _app: &AppHandle,
    _id: &str,
    _free: bool,
    _rect: DockRect,
) -> Result<PanelState, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn snapshot() -> Result<Vec<u8>, String> {
    Err(UNSUPPORTED.to_owned())
}

pub fn state() -> PanelState {
    PanelState {
        apps: Vec::new(),
        active: None,
        free: Vec::new(),
    }
}

pub fn rescue_orphans(_app: &AppHandle) {}

pub fn release_all(_non_blocking: bool) {}

pub fn app_icon(_id: &str) -> Option<String> {
    None
}

pub fn start_for_design(
    _spec: &crate::design::launch::LaunchSpec,
) -> Result<crate::design::launch::Started, crate::design::launch::LaunchError> {
    Err(crate::design::launch::LaunchError::Unsupported(
        "Starting a program for the design area is available on Windows only".to_owned(),
    ))
}

pub fn open_launched(
    _app: &AppHandle,
    _id: &str,
    _hwnd: isize,
    _rect: DockRect,
) -> Result<PanelState, String> {
    Err(UNSUPPORTED.to_owned())
}
