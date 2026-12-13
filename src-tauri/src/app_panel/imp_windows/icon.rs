//! Reads a hosted window's icon (see `app_panel::icon` for the order) as a PNG data URL.

use super::*;
use windows_sys::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP,
};
use windows_sys::Win32::UI::Shell::ExtractIconExW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, GetClassLongPtrW, GetIconInfo, SendMessageTimeoutW, GCLP_HICON, GCLP_HICONSM,
    HICON, ICONINFO, ICON_BIG, ICON_SMALL, ICON_SMALL2, SMTO_ABORTIFHUNG, WM_GETICON,
};

/// A window that does not answer `WM_GETICON` in this time is skipped (its class icon is next).
const GETICON_TIMEOUT_MS: u32 = 200;

/// The icon of the hosted app `id`, or None when it is not hosted or no icon could be read.
pub fn app_icon(id: &str) -> Option<String> {
    let hwnd = {
        let panel = lock_panel();
        panel
            .registry
            .entries()
            .iter()
            .find(|e| e.id == id)
            .map(|e| e.hwnd)?
    };
    if !window_exists(hwnd) {
        return None;
    }
    first_icon(|source| read_source(hwnd, source))
}

fn read_source(hwnd: isize, source: IconSource) -> Option<String> {
    let h = hwnd_of(hwnd);
    match source {
        IconSource::WindowBig => window_icon(h, ICON_BIG),
        IconSource::WindowSmall2 => window_icon(h, ICON_SMALL2),
        IconSource::WindowSmall => window_icon(h, ICON_SMALL),
        IconSource::ClassBig => class_icon(h, GCLP_HICON),
        IconSource::ClassSmall => class_icon(h, GCLP_HICONSM),
        IconSource::Executable => executable_icon(h),
    }
}

/// `WM_GETICON`: the icon belongs to the window, so it is read and never destroyed.
fn window_icon(hwnd: HWND, kind: u32) -> Option<String> {
    let mut result = 0usize;
    let ok = unsafe {
        SendMessageTimeoutW(
            hwnd,
            WM_GETICON,
            kind as usize,
            0,
            SMTO_ABORTIFHUNG,
            GETICON_TIMEOUT_MS,
            &mut result,
        )
    };
    if ok == 0 || result == 0 {
        return None;
    }
    icon_url(result as HICON)
}

/// The class icon belongs to the window class: read, never destroyed.
fn class_icon(hwnd: HWND, index: i32) -> Option<String> {
    let icon = unsafe { GetClassLongPtrW(hwnd, index) };
    if icon == 0 {
        return None;
    }
    icon_url(icon as HICON)
}

/// The first icon of the process executable; extracted icons are ours and destroyed.
fn executable_icon(hwnd: HWND) -> Option<String> {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    let exe = process_image(pid);
    if exe.is_empty() {
        return None;
    }
    let wide: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large: HICON = std::ptr::null_mut();
    let mut small: HICON = std::ptr::null_mut();
    let count = unsafe { ExtractIconExW(wide.as_ptr(), 0, &mut large, &mut small, 1) };
    if count == 0 || count == u32::MAX {
        return None;
    }
    let url = [large, small]
        .into_iter()
        .filter(|icon| !icon.is_null())
        .find_map(icon_url);
    for icon in [large, small] {
        if !icon.is_null() {
            unsafe { DestroyIcon(icon) };
        }
    }
    url
}

/// The icon's color bits (and its mask, for icons without alpha) as a PNG data URL.
fn icon_url(icon: HICON) -> Option<String> {
    let mut info: ICONINFO = unsafe { std::mem::zeroed() };
    if unsafe { GetIconInfo(icon, &mut info) } == 0 {
        return None;
    }
    // GetIconInfo hands out copies of both bitmaps: they are deleted on every path.
    let url = if info.hbmColor.is_null() {
        // A monochrome icon (mask and image stacked in one bitmap): not shown, the page falls back.
        None
    } else {
        bitmap_size(info.hbmColor).and_then(|(w, h)| {
            let color = bitmap_bits(info.hbmColor, w, h)?;
            let mask = if info.hbmMask.is_null() {
                None
            } else {
                bitmap_bits(info.hbmMask, w, h)
            };
            icon_data_url(w, h, &color, mask.as_deref())
        })
    };
    unsafe {
        if !info.hbmColor.is_null() {
            DeleteObject(info.hbmColor as _);
        }
        if !info.hbmMask.is_null() {
            DeleteObject(info.hbmMask as _);
        }
    }
    url
}

fn bitmap_size(bitmap: HBITMAP) -> Option<(i32, i32)> {
    let mut bm: BITMAP = unsafe { std::mem::zeroed() };
    let read = unsafe {
        GetObjectW(
            bitmap as _,
            std::mem::size_of::<BITMAP>() as i32,
            &mut bm as *mut BITMAP as *mut _,
        )
    };
    if read == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
        return None;
    }
    if bm.bmWidth > MAX_ICON_SIDE || bm.bmHeight > MAX_ICON_SIDE {
        return None;
    }
    Some((bm.bmWidth, bm.bmHeight))
}

/// Top-down 32-bit rows of a bitmap (a monochrome mask comes back black and white).
fn bitmap_bits(bitmap: HBITMAP, width: i32, height: i32) -> Option<Vec<u8>> {
    unsafe {
        let screen = GetDC(std::ptr::null_mut());
        if screen.is_null() {
            return None;
        }
        let mut info: BITMAPINFO = std::mem::zeroed();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height, // negative: top-down rows
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        };
        let mut buf = vec![0u8; (width as usize) * (height as usize) * 4];
        let rows = GetDIBits(
            screen,
            bitmap,
            0,
            height as u32,
            buf.as_mut_ptr() as *mut _,
            &mut info,
            DIB_RGB_COLORS,
        );
        ReleaseDC(std::ptr::null_mut(), screen);
        (rows == height).then_some(buf)
    }
}
