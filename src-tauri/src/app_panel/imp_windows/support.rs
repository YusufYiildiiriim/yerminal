use super::*;

/// Switches the system backdrop and the window border off (remembering the original
/// backdrop), re-checked on every placement because the program may set them again.
pub(crate) fn flatten(hwnd: isize) {
    let h = hwnd_of(hwnd);
    let mut border = 0i32;
    let read = unsafe { DwmGetWindowAttribute(h, DWMWA_BORDER_COLOR, &mut border, 4) } == 0;
    if let Some(value) = border_change(read.then_some(border as u32)) {
        let value = value as i32;
        unsafe { DwmSetWindowAttribute(h, DWMWA_BORDER_COLOR, &value, 4) };
    }
    let mut current = -1i32;
    let hr = unsafe { DwmGetWindowAttribute(h, DWMWA_SYSTEMBACKDROP_TYPE, &mut current, 4) };
    if hr != 0 {
        return;
    }
    if let Some(value) = backdrop_change(current) {
        let mut saved = BACKDROPS.lock().unwrap_or_else(|p| p.into_inner());
        if !saved.iter().any(|(w, _)| *w == hwnd) {
            saved.push((hwnd, current));
        }
        drop(saved);
        unsafe { DwmSetWindowAttribute(h, DWMWA_SYSTEMBACKDROP_TYPE, &value, 4) };
    }
}

pub(crate) fn restore_backdrop(hwnd: isize) {
    let original = {
        let mut saved = BACKDROPS.lock().unwrap_or_else(|p| p.into_inner());
        saved
            .iter()
            .position(|(w, _)| *w == hwnd)
            .map(|i| saved.remove(i).1)
    };
    if let Some(value) = original {
        unsafe { DwmSetWindowAttribute(hwnd_of(hwnd), DWMWA_SYSTEMBACKDROP_TYPE, &value, 4) };
    }
}

pub(crate) fn hwnd_of(raw: isize) -> HWND {
    raw as HWND
}

pub(crate) fn window_exists(raw: isize) -> bool {
    unsafe { IsWindow(hwnd_of(raw)) != 0 }
}

pub(crate) fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

pub(crate) fn window_title(hwnd: HWND) -> String {
    let mut buf = [0u16; 512];
    let len = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

/// Full path of the executable of a process; empty when it cannot be read.
pub(crate) fn process_image(pid: u32) -> String {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(process);
        if ok == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

/// Enumeration state: the windows and the executable path of each process (looked up once per process).
pub(crate) struct Collected {
    pub(crate) list: Vec<TopWindow>,
    pub(crate) images: std::collections::HashMap<u32, String>,
}

unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> i32 {
    let found = &mut *(lparam as *mut Collected);
    let mut pid = 0u32;
    GetWindowThreadProcessId(hwnd, &mut pid);
    let class = class_name(hwnd);
    let exe = found
        .images
        .entry(pid)
        .or_insert_with(|| process_image(pid))
        .clone();
    let list = &mut found.list;
    list.push(TopWindow {
        hwnd: hwnd as isize,
        pid,
        class,
        title: window_title(hwnd),
        visible: IsWindowVisible(hwnd) != 0,
        has_owner: !GetWindow(hwnd, GW_OWNER).is_null(),
        exe,
        style: GetWindowLongPtrW(hwnd, GWL_STYLE) as u32,
        ex_style: GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32,
    });
    TRUE
}

pub(crate) fn top_windows() -> Vec<TopWindow> {
    let mut found = Collected {
        list: Vec::new(),
        images: std::collections::HashMap::new(),
    };
    unsafe {
        EnumWindows(Some(collect), &mut found as *mut Collected as LPARAM);
    }
    found.list
}

/// Parent process of every running process (a parent that started after its child is a reused
/// process id and does not count). Taken only while an own app's window is being looked for.
pub(crate) fn process_parents() -> std::collections::HashMap<u32, u32> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
    let Ok(mut system) = System::new() else {
        return Default::default();
    };
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    system
        .processes()
        .iter()
        .filter_map(|(pid, process)| {
            let parent = process.parent()?;
            let reused = system
                .process(parent)
                .is_some_and(|p| p.start_time() > process.start_time());
            (!reused).then(|| (pid.as_u32(), parent.as_u32()))
        })
        .collect()
}

pub(crate) fn find_browser() -> Result<Browser, String> {
    let env = |name: &str| std::env::var(name).ok();
    let list = browser_candidates(
        env("ProgramFiles").as_deref(),
        env("ProgramFiles(x86)").as_deref(),
        env("LOCALAPPDATA").as_deref(),
    );
    pick_browser(&list, &|p| p.exists())
        .cloned()
        .ok_or_else(|| NO_BROWSER_MESSAGE.to_owned())
}
