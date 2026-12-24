use super::*;
use std::fs;
use std::io::Read;
use std::path::Path;

pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const IMAGE_EXTENSIONS: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"];
const TOO_LARGE: &str = "Image is too large to preview (maximum 20 MiB)";

/// Raw bytes of an image inside the workspace folder, for the read-only preview.
pub fn read_image_file(root: &str, path: &str) -> Result<Vec<u8>, String> {
    let root = canonical_root(root)?;
    let file = canonical_scoped_path(&root, path)?;
    // The resolved target decides the type, so a link cannot pass off another file as an image.
    if !has_image_extension(&file) {
        return Err("Workspace item is not a supported image".to_owned());
    }
    let metadata = fs::metadata(&file).map_err(|error| format!("Cannot read image: {error}"))?;
    if !metadata.is_file() {
        return Err("Workspace item is not a file".to_owned());
    }
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err(TOO_LARGE.to_owned());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    // The file can grow after the size check, so the read is capped as well.
    fs::File::open(&file)
        .and_then(|handle| handle.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("Cannot read image: {error}"))?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(TOO_LARGE.to_owned());
    }
    Ok(bytes)
}

fn has_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| IMAGE_EXTENSIONS.iter().any(|known| known.eq_ignore_ascii_case(extension)))
}
