//! UI Automation reader (Windows): the element tree of the active hosted window, read on a thread
//! of its own in the multithreaded apartment, with every property fetched in one cached call per
//! element. A window that does not answer in time is given up (`None`).

use std::ffi::c_void;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, IUIAutomationElement, IUIAutomationTreeWalker,
    TreeScope_Element, UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId, UIA_ControlTypePropertyId,
    UIA_NamePropertyId,
};
use windows_sys::Win32::Foundation::RECT;
use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, GetWindowTextW};

use super::chrome::{chrome_parts, title_bar_info};
use super::tree::{screen_of, visible_frame, walk, Found, Limits, NodeProps, ScreenRect, UiTree};
use super::RawScan;
use crate::app_panel::{lock_panel, run_bounded};

/// How long the walk itself may take; the thread is abandoned a little later.
const WALK_TIME: Duration = Duration::from_secs(5);
const GIVE_UP: Duration = Duration::from_secs(7);

struct Uia {
    walker: IUIAutomationTreeWalker,
    cache: IUIAutomationCacheRequest,
}

impl UiTree for Uia {
    type Node = IUIAutomationElement;

    fn props(&self, node: &IUIAutomationElement) -> NodeProps {
        unsafe {
            NodeProps {
                control_type: node.CachedControlType().map(|t| t.0).unwrap_or(0),
                name: node.CachedName().map(|b| b.to_string()).unwrap_or_default(),
                automation_id: node.CachedAutomationId().map(|b| b.to_string()).unwrap_or_default(),
                rect: node.CachedBoundingRectangle().ok().map(|r| ScreenRect {
                    left: r.left,
                    top: r.top,
                    right: r.right,
                    bottom: r.bottom,
                }),
            }
        }
    }

    fn first_child(&self, node: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        unsafe { self.walker.GetFirstChildElementBuildCache(node, &self.cache).ok() }
    }

    fn next_sibling(&self, node: &IUIAutomationElement) -> Option<IUIAutomationElement> {
        unsafe { self.walker.GetNextSiblingElementBuildCache(node, &self.cache).ok() }
    }
}

fn read_tree(hwnd: isize, deadline: Instant) -> Option<Vec<Found>> {
    unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
            return None;
        }
        // Every COM object is dropped inside the closure, before the apartment is left.
        let found = (|| -> windows::core::Result<Vec<Found>> {
            let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            let cache = automation.CreateCacheRequest()?;
            for property in [UIA_ControlTypePropertyId, UIA_NamePropertyId, UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId] {
                cache.AddProperty(property)?;
            }
            cache.SetTreeScope(TreeScope_Element)?;
            let tree = Uia { walker: automation.ControlViewWalker()?, cache };
            let root = automation.ElementFromHandle(HWND(hwnd as *mut c_void))?;
            Ok(walk(&tree, &root, Limits { deadline: Some(deadline), ..Limits::default() }))
        })();
        CoUninitialize();
        found.ok()
    }
}

fn window_rect(hwnd: isize) -> Option<ScreenRect> {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    (unsafe { GetWindowRect(hwnd as _, &mut r) } != 0).then_some(ScreenRect { left: r.left, top: r.top, right: r.right, bottom: r.bottom })
}

fn window_title(hwnd: isize) -> String {
    let mut buf = [0u16; 512];
    let len = unsafe { GetWindowTextW(hwnd as _, buf.as_mut_ptr(), buf.len() as i32) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

/// The active hosted window: its app id, the window and its clip box as the last placement left it.
fn active_window() -> Option<(String, isize, Option<ScreenRect>)> {
    let panel = lock_panel();
    let id = panel.registry.active_id()?.to_owned();
    let hwnd = panel.registry.entries().iter().find(|e| e.id == id)?.hwnd;
    let clip = panel.applied.placed.filter(|_| panel.applied.hwnd == Some(hwnd)).map(|p| ScreenRect {
        left: p.clip.x,
        top: p.clip.y,
        right: p.clip.x + p.clip.width,
        bottom: p.clip.y + p.clip.height,
    });
    Some((id, hwnd, clip))
}

pub fn read_active() -> Option<RawScan> {
    let (app, hwnd, clip) = active_window()?;
    let frame = visible_frame(window_rect(hwnd)?, clip);
    let screen = screen_of(&window_title(hwnd));
    // A window without a usable tree still has its own chrome (title bar, icon, buttons).
    let found = run_bounded(GIVE_UP, move || read_tree(hwnd, Instant::now() + WALK_TIME)).flatten().unwrap_or_default();
    let chrome = chrome_parts(title_bar_info(hwnd).as_ref(), &found, frame);
    Some(RawScan { app, screen, frame, found, chrome })
}
