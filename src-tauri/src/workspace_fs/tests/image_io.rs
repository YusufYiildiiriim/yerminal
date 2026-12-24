use super::*;
use crate::workspace_fs::image_io::{read_image_file, MAX_IMAGE_BYTES};

#[test]
fn read_image_file_returns_raw_bytes_for_every_supported_extension() {
    let (dir, root) = temp_root();
    let bytes = [0x89, b'P', b'N', b'G', 0, 0xFF];
    for name in ["a.png", "b.jpg", "c.jpeg", "d.gif", "e.webp", "f.svg", "g.ico", "H.PNG", "i.JpEg"] {
        add_bytes(dir.path(), name, &bytes);
        let read = read_image_file(&root, &fixture_path(&dir, name)).expect(name);
        assert_eq!(read, bytes, "{name}");
    }
}

#[test]
fn read_image_file_rejects_other_files_and_directories() {
    let (dir, root) = temp_root();
    add_file(dir.path(), "notes.txt", "hello");
    add_file(dir.path(), "png", "no extension");
    fs::create_dir_all(dir.path().join("folder.png")).expect("create fixture directory");

    for name in ["notes.txt", "png"] {
        let error = read_image_file(&root, &fixture_path(&dir, name)).unwrap_err();
        assert!(error.contains("not a supported image"), "{error}");
    }
    let error = read_image_file(&root, &fixture_path(&dir, "folder.png")).unwrap_err();
    assert!(error.contains("not a file"), "{error}");
}

#[test]
fn read_image_file_rejects_paths_outside_root() {
    let (dir, root) = temp_root();
    let outside = tempfile::tempdir().expect("create outside temp directory");
    add_file(outside.path(), "secret.png", "sneaky");
    let outside_file = fixture_path(&outside, "secret.png");

    let error = read_image_file(&root, &outside_file).unwrap_err();
    assert!(error.contains("outside the included folder"), "{error}");

    if try_symlink(outside.path(), &dir.path().join("link"), true) {
        let linked = fixture_path(&dir, "link/secret.png");
        let error = read_image_file(&root, &linked).unwrap_err();
        assert!(error.contains("outside the included folder"), "{error}");
    }
}

#[test]
fn read_image_file_enforces_the_size_limit() {
    let (dir, root) = temp_root();
    let file = fs::File::create(dir.path().join("big.png")).expect("create fixture file");

    file.set_len(MAX_IMAGE_BYTES).expect("size fixture file");
    let read = read_image_file(&root, &fixture_path(&dir, "big.png")).expect("read at the limit");
    assert_eq!(read.len() as u64, MAX_IMAGE_BYTES);

    file.set_len(MAX_IMAGE_BYTES + 1).expect("size fixture file");
    let error = read_image_file(&root, &fixture_path(&dir, "big.png")).unwrap_err();
    assert!(error.contains("too large to preview"), "{error}");
}
