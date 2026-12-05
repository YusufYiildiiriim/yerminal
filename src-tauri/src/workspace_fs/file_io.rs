use super::*;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

pub fn create_directory(root: &str, path: &str) -> Result<(), String> {
    let root = canonical_root(root)?;
    let candidate = Path::new(path);
    let name = candidate
        .file_name()
        .ok_or_else(|| "Invalid workspace folder name".to_owned())?
        .to_string_lossy()
        .into_owned();
    validate_new_entry_name(&name)?;
    let parent = candidate_parent(&root, candidate)?;
    if !parent.is_dir() {
        return Err("Workspace item is not a folder".to_owned());
    }
    fs::create_dir(parent.join(&name)).map_err(|error| format!("Cannot create workspace folder: {error}"))
}


pub fn read_text_file(root: &str, path: &str) -> Result<String, String> {
    let root = canonical_root(root)?;
    let file = canonical_scoped_path(&root, path)?;
    let metadata = fs::metadata(&file).map_err(|error| format!("Cannot read file: {error}"))?;
    if !metadata.is_file() {
        return Err("Workspace item is not a file".to_owned());
    }
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Err("File is too large to preview (maximum 1 MiB)".to_owned());
    }
    let bytes = fs::read(&file).map_err(|error| format!("Cannot read file: {error}"))?;
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to preview (maximum 1 MiB)".to_owned());
    }
    if bytes.contains(&0) {
        return Err("Binary file preview is unavailable".to_owned());
    }
    String::from_utf8(bytes).map_err(|_| "This file is not valid UTF-8 text".to_owned())
}

pub fn write_text_file(
    root: &str,
    path: &str,
    content: &str,
    expected_content: &str,
) -> Result<(), String> {
    let bytes = content.as_bytes();
    if bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }
    if bytes.contains(&0) {
        return Err("Binary file editing is unavailable".to_owned());
    }

    // Saves check the expected content and then write; concurrent saves must not interleave.
    static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _write_guard = WRITE_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let root = canonical_root(root)?;
    let file_path = write_target_path(&root, path, content, expected_content)?;
    let mut file = match fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&file_path)
    {
        Ok(file) => file,
        Err(open_error) if open_error.kind() == std::io::ErrorKind::NotFound
            && expected_content.is_empty()
            && content.is_empty() =>
        {
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create_new(true)
                .open(&file_path)
                .map_err(|error| format!("Cannot create workspace file: {error}"))?
        }
        Err(error) => return Err(format!("Cannot open workspace file for saving: {error}")),
    };
    let metadata = file
        .metadata()
        .map_err(|error| format!("Cannot inspect workspace file: {error}"))?;
    if !metadata.is_file() {
        return Err("Workspace item is not a file".to_owned());
    }
    if metadata.len() > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }

    let mut existing_bytes = Vec::with_capacity(metadata.len() as usize);
    file.read_to_end(&mut existing_bytes)
        .map_err(|error| format!("Cannot read current workspace file: {error}"))?;
    if existing_bytes.len() as u64 > MAX_PREVIEW_BYTES {
        return Err("File is too large to save (maximum 1 MiB)".to_owned());
    }
    if existing_bytes.contains(&0) {
        return Err("Binary file editing is unavailable".to_owned());
    }
    let existing_content = String::from_utf8(existing_bytes)
        .map_err(|_| "Workspace file is not valid UTF-8 text".to_owned())?;
    if existing_content != expected_content {
        return Err("File changed on disk since it was opened. Reopen it to review the latest contents before saving.".to_owned());
    }

    file.seek(SeekFrom::Start(0))
        .map_err(|error| format!("Cannot position workspace file for saving: {error}"))?;
    file.set_len(0)
        .map_err(|error| format!("Cannot truncate workspace file: {error}"))?;
    file.write_all(bytes)
        .map_err(|error| format!("Cannot save workspace file: {error}"))?;
    file.sync_all()
        .map_err(|error| format!("Cannot flush workspace file: {error}"))
}

