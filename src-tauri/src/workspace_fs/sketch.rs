use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;

use super::path::canonical_root;

pub const MAX_SKETCH_BYTES: usize = 8 * 1024 * 1024;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Decodes a base64 PNG and writes it to `<root>/.temp/sketches/sketch-<unix_ms>.png`.
/// Returns the absolute path of the written file.
pub fn save_sketch(root: &str, png_base64: &str) -> Result<String, String> {
    let root = canonical_root(root)?;
    let bytes = decode_png(png_base64)?;
    write_sketch(&root, &bytes, unix_millis()?)
}

fn decode_png(png_base64: &str) -> Result<Vec<u8>, String> {
    // Base64 expands 3 bytes into 4 characters; reject oversized input before decoding it.
    let max_encoded = MAX_SKETCH_BYTES.div_ceil(3) * 4;
    if png_base64.len() > max_encoded {
        return Err("Sketch is too large (maximum 8 MiB)".to_owned());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(png_base64.trim())
        .map_err(|error| format!("Sketch is not valid base64: {error}"))?;
    if bytes.len() > MAX_SKETCH_BYTES {
        return Err("Sketch is too large (maximum 8 MiB)".to_owned());
    }
    if !bytes.starts_with(PNG_SIGNATURE) {
        return Err("Sketch is not a PNG image".to_owned());
    }
    Ok(bytes)
}

fn write_sketch(root: &Path, bytes: &[u8], unix_ms: u128) -> Result<String, String> {
    let directory = root.join(".temp").join("sketches");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Cannot create sketch folder: {error}"))?;
    let file = directory.join(format!("sketch-{unix_ms}.png"));
    fs::write(&file, bytes).map_err(|error| format!("Cannot write sketch: {error}"))?;
    Ok(file.to_string_lossy().into_owned())
}

fn unix_millis() -> Result<u128, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes(length: usize) -> Vec<u8> {
        let mut bytes = PNG_SIGNATURE.to_vec();
        bytes.resize(length, 0x2a);
        bytes
    }

    fn encode(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    fn sketch_files(root: &Path) -> Vec<std::path::PathBuf> {
        let directory = root.join(".temp").join("sketches");
        match fs::read_dir(&directory) {
            Ok(entries) => entries.map(|entry| entry.expect("read entry").path()).collect(),
            Err(_) => Vec::new(),
        }
    }

    #[test]
    fn valid_png_is_written_and_path_returned() {
        let dir = tempfile::tempdir().expect("create temp directory");
        let root = dir.path().to_string_lossy().into_owned();
        let bytes = png_bytes(64);

        let path = save_sketch(&root, &encode(&bytes)).expect("valid PNG is saved");

        let written = Path::new(&path);
        assert!(written.is_absolute());
        assert!(written.starts_with(canonical_root(&root).expect("canonical root").join(".temp").join("sketches")));
        let name = written.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with("sketch-") && name.ends_with(".png"), "unexpected name {name}");
        assert_eq!(fs::read(written).expect("read sketch"), bytes);
    }

    #[test]
    fn non_png_is_rejected_and_nothing_written() {
        let dir = tempfile::tempdir().expect("create temp directory");
        let root = dir.path().to_string_lossy().into_owned();

        let error = save_sketch(&root, &encode(b"GIF89a not a png")).expect_err("non-PNG is rejected");

        assert!(error.contains("not a PNG"), "unexpected error {error}");
        assert!(sketch_files(dir.path()).is_empty());
    }

    #[test]
    fn over_limit_is_rejected_and_nothing_written() {
        let dir = tempfile::tempdir().expect("create temp directory");
        let root = dir.path().to_string_lossy().into_owned();

        let error = save_sketch(&root, &encode(&png_bytes(MAX_SKETCH_BYTES + 1)))
            .expect_err("over-limit sketch is rejected");

        assert!(error.contains("too large"), "unexpected error {error}");
        assert!(sketch_files(dir.path()).is_empty());
    }
}
