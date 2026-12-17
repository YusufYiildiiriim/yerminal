use super::*;
use std::path::Path;

const CHARMAP: &str = r"C:\Windows\System32\charmap.exe";
fn exists(_: &Path) -> bool {
    true
}
fn local(_: &Path) -> bool {
    false
}

mod args_tests;
mod catalog_store_tests;
mod edit_tests;
mod exe_path_tests;
mod window_prefs_tests;
mod web_app_tests;
