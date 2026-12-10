use super::*;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{HWND, LPARAM, RECT, TRUE};
use windows_sys::Win32::Graphics::Gdi::{
    CreateRectRgn, GetMonitorInfoW, GetWindowRgnBox, MonitorFromWindow, SetWindowRgn, MONITORINFO,
    MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindow,
    GetWindowLongPtrW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsHungAppWindow,
    IsIconic, IsWindow, IsWindowVisible, IsZoomed, MoveWindow, PostMessageW, SetWindowPos,
    ShowWindow, GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, GW_OWNER, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SW_HIDE, SW_RESTORE, SW_SHOWNOACTIVATE, WM_CLOSE,
};

#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(hwnd: HWND, attr: u32, value: *const i32, size: u32) -> i32;
    fn DwmGetWindowAttribute(hwnd: HWND, attr: u32, value: *mut i32, size: u32) -> i32;
}

pub(crate) const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;
pub(crate) const DWMWA_BORDER_COLOR: u32 = 34;

/// Backdrop values of windows we switched off, restored on release.
pub(crate) static BACKDROPS: Mutex<Vec<(isize, i32)>> = Mutex::new(Vec::new());

mod apply;
mod driver;
mod icon;
mod launch;
mod session;
mod support;
mod window_state;

pub(crate) use apply::*;
pub(crate) use driver::*;
pub(crate) use icon::app_icon;
pub(crate) use launch::rescue_orphans;
pub(crate) use launch::*;
pub(crate) use session::release_all;
pub(crate) use session::*;
pub(crate) use support::*;
pub(crate) use window_state::*;
