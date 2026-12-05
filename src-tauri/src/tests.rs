use super::*;

#[test]
fn sessions_close_only_when_the_window_is_destroyed() {
    assert!(should_close_sessions(&tauri::WindowEvent::Destroyed));
    assert!(!should_close_sessions(&tauri::WindowEvent::Focused(false)));
    assert!(!should_close_sessions(&tauri::WindowEvent::Moved(
        tauri::PhysicalPosition::new(0, 0)
    )));
    assert!(!should_close_sessions(&tauri::WindowEvent::Resized(
        tauri::PhysicalSize::new(800, 600)
    )));
}
