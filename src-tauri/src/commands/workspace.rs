use tauri::State;
use crate::workspace_fs::WorkspaceEntry;

#[tauri::command(async)]
pub(crate) fn list_workspace_directory(root: String, path: String) -> Result<Vec<WorkspaceEntry>, String> {
    crate::workspace_fs::list_directory(&root, &path)
}

#[tauri::command]
pub(crate) async fn search_workspace_files(
    root: String,
    query: String,
    limit: usize,
) -> Result<Vec<WorkspaceEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::workspace_fs::search_files(&root, &query, limit))
        .await
        .map_err(|error| format!("Workspace search failed: {error}"))?
}

#[tauri::command(async)]
pub(crate) fn read_workspace_text_file(root: String, path: String) -> Result<String, String> {
    crate::workspace_fs::read_text_file(&root, &path)
}

#[tauri::command(async)]
pub(crate) fn write_workspace_text_file(
    root: String,
    path: String,
    content: String,
    expected_content: String,
) -> Result<(), String> {
    crate::workspace_fs::write_text_file(&root, &path, &content, &expected_content)
}

#[tauri::command(async)]
pub(crate) fn create_workspace_directory(root: String, path: String) -> Result<(), String> {
    crate::workspace_fs::create_directory(&root, &path)
}

#[tauri::command(async)]
pub(crate) fn watch_workspace_roots(
    app: tauri::AppHandle,
    roots: Vec<String>,
    state: State<'_, crate::workspace_watch::WorkspaceWatchState>,
) -> Result<(), String> {
    crate::workspace_watch::sync_roots(&app, state.inner(), roots)
}

#[tauri::command(async)]
pub(crate) fn save_sketch(root: String, png_base64: String) -> Result<String, String> {
    crate::workspace_fs::save_sketch(&root, &png_base64)
}
