use super::*;

/// Measurement (a real classic Win32 app, run by hand):
/// `cargo test own_app_measurement -- --ignored --nocapture`
/// Starts charmap.exe, places it on a dock box by its client area, reads the numbers back, lets the
/// rescue code (what the watchdog runs) give the window back and closes the one it started.
#[cfg(windows)]
#[test]
#[ignore]
pub(crate) fn own_app_measurement_on_a_classic_window() {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::{ClientToScreen, GetWindowRgnBox};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetWindowRect, GetWindowThreadProcessId, IsWindow, IsWindowVisible,
        PostMessageW, WM_CLOSE,
    };
    let exe = PathBuf::from(r"C:\Windows\System32\charmap.exe");
    let started = std::time::Instant::now();
    let hwnd = imp::obtain_own_window(&exe, &[]).expect("window found");
    println!("window found in {:?}: hwnd={hwnd}", started.elapsed());
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd as _, &mut pid) };
    let image = imp::process_image(pid);
    println!("pid={pid} image={image}");
    assert!(
        same_path(&image, &exe.to_string_lossy()),
        "found window must belong to charmap"
    );

    let saved = imp::capture(hwnd);
    println!("saved outer: {saved:?}");
    let dock = rect(900, 150, 640, 520);
    let (band, placed) = imp::place_window(hwnd, dock, 1.0, Hosting::Own, false);
    let live = imp::live_state(hwnd).unwrap();
    let (mut client, mut origin) = (
        RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        },
        POINT { x: 0, y: 0 },
    );
    unsafe {
        GetClientRect(hwnd as _, &mut client);
        ClientToScreen(hwnd as _, &mut origin);
    }
    println!("band={band} placed={placed:?}");
    println!("outer={:?} clip={:?}", live.outer, live.clip);
    println!(
        "client origin=({}, {}) size={}x{} (dock {:?})",
        origin.x, origin.y, client.right, client.bottom, dock
    );
    let clip = live.clip.expect("region set");
    println!(
        "visible area on screen = ({}, {}) {}x{}",
        live.outer.x + clip.x,
        live.outer.y + clip.y,
        clip.width,
        clip.height
    );
    assert_eq!(
        band, 0,
        "a native window has no band inside its client area"
    );
    assert_eq!(
        (live.outer.x + clip.x, live.outer.y + clip.y),
        (origin.x, origin.y),
        "region starts at the client area"
    );
    assert_eq!(
        (clip.width, clip.height),
        (client.right, client.bottom),
        "region is the client area"
    );
    println!(
        "title bar hidden: client top {} > outer top {}",
        origin.y, live.outer.y
    );

    // What the watchdog does after yerminal died: give the window back from the state file.
    let dir = std::env::temp_dir().join(format!("yerminal-own-measure-{pid}"));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("rescue.json");
    let record = app_panel_rescue::RescueWindow {
        hwnd,
        pid,
        class: "(read live)".to_owned(),
        x: saved.x,
        y: saved.y,
        width: saved.width,
        height: saved.height,
        backdrop: None,
        hidden: false,
    };
    let mut class_buf = [0u16; 256];
    let len = unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW(
            hwnd as _,
            class_buf.as_mut_ptr(),
            256,
        )
    } as usize;
    let class = String::from_utf16_lossy(&class_buf[..len]);
    println!("class={class}");
    let record = app_panel_rescue::RescueWindow { class, ..record };
    app_panel_rescue::write_atomic(
        &file,
        &app_panel_rescue::RescueFile {
            owner_pid: 1,
            owner_started: 0,
            windows: vec![record],
        },
    )
    .unwrap();
    app_panel_rescue::rescue_file(&file);
    std::thread::sleep(Duration::from_millis(300));
    let after = imp::live_state(hwnd).unwrap();
    println!(
        "after rescue: outer={:?} clip={:?} (saved {saved:?})",
        after.outer, after.clip
    );
    assert!(after.clip.is_none(), "region removed");
    assert_eq!(
        (
            after.outer.x,
            after.outer.y,
            after.outer.width,
            after.outer.height
        ),
        (saved.x, saved.y, saved.width, saved.height)
    );
    assert!(unsafe { IsWindowVisible(hwnd as _) } != 0);

    // Place again and release the normal way (what closing the dock tab or exiting yerminal does).
    imp::place_window(hwnd, dock, 1.0, Hosting::Own, false);
    imp::release(&Entry {
        id: "custom-test".to_owned(),
        hwnd,
        saved,
        custom: true,
        mode: app_panel_apps::WindowMode::default(),
        free: None,
    });
    let released = imp::live_state(hwnd).unwrap();
    println!(
        "after release: outer={:?} clip={:?}",
        released.outer, released.clip
    );
    assert!(released.clip.is_none());
    assert_eq!((released.outer.x, released.outer.y), (saved.x, saved.y));

    // Close only the window this test started (identity checked above).
    unsafe { PostMessageW(hwnd as _, WM_CLOSE, 0, 0) };
    std::thread::sleep(Duration::from_millis(600));
    println!("window gone: {}", unsafe { IsWindow(hwnd as _) } == 0);
    let _ = std::fs::remove_dir_all(&dir);
    let _ = (
        GetWindowRect as unsafe extern "system" fn(_, _) -> _,
        GetWindowRgnBox as unsafe extern "system" fn(_, _) -> _,
    );
}

// Measured on charmap.exe (2026-11-27): a classic dialog-style main window has WS_POPUP together with
// the full caption (style 0x94CA004C, class #32770); only popups without a caption are splash screens or menus.
#[test]
pub(crate) fn a_dialog_style_main_window_with_a_caption_is_an_own_app_window() {
    let mut dialog = own(9, "Character Map");
    dialog.class = "#32770".to_owned();
    dialog.style = 0x94CA_004C;
    dialog.ex_style = 0x0001_0100;
    assert_eq!(
        pick_custom_window(&[], &[dialog], OWN_EXE, &mut nobody),
        Some(9)
    );
    let mut popup_without_caption = own(8, "Menu");
    popup_without_caption.style = WS_POPUP | WS_THICKFRAME;
    assert_eq!(
        pick_custom_window(&[], &[popup_without_caption], OWN_EXE, &mut nobody),
        None
    );
}

/// A launcher (the Android emulator) starts the real program as its child and may exit: the
/// child's recorded parent is still the launched pid, so its window is found while the launcher's
/// own table entry is gone. A grandchild whose middle process left the table is not found (known limit).
#[test]
pub(crate) fn a_child_of_an_exited_launcher_is_still_in_the_tree() {
    let launcher = 10;
    let qemu = 40;
    let table = |pid: u32| if pid == qemu { Some(launcher) } else { None };
    assert!(descends_from(qemu, launcher, &table));
    let grandchild = |pid: u32| if pid == 50 { Some(41) } else { None };
    assert!(!descends_from(50, launcher, &grandchild));
}

// ---------------------------------------------------------------------------
// Fit mode: a window that keeps its own aspect ratio (an Android emulator) is fitted into the
// dock box instead of being forced to fill it
// ---------------------------------------------------------------------------
