use super::*;

#[test]
fn icon_sources_try_the_window_before_the_class_and_the_executable_last() {
    let mut tried = Vec::new();
    let found: Option<&str> = first_icon(|source| {
        tried.push(source);
        None
    });
    assert_eq!(found, None);
    assert_eq!(
        tried,
        vec![
            IconSource::WindowBig,
            IconSource::WindowSmall2,
            IconSource::WindowSmall,
            IconSource::ClassBig,
            IconSource::ClassSmall,
            IconSource::Executable,
        ]
    );
}

#[test]
fn first_icon_stops_at_the_first_source_that_has_one() {
    let mut tried = Vec::new();
    let found = first_icon(|source| {
        tried.push(source);
        (source == IconSource::WindowSmall || source == IconSource::Executable).then_some(source)
    });
    // A browser app window's own icon wins over the browser executable's.
    assert_eq!(found, Some(IconSource::WindowSmall));
    assert!(!tried.contains(&IconSource::Executable));
}

#[test]
fn icon_rgba_swaps_bgra_and_keeps_the_alpha_of_an_alpha_icon() {
    // Two pixels: blue opaque, red half transparent. The mask is ignored when color has alpha.
    let color = [255, 0, 0, 255, 0, 0, 255, 128];
    let mask = [255, 255, 255, 0, 255, 255, 255, 0];
    let rgba = icon_rgba(2, 1, &color, Some(&mask)).expect("visible icon");
    assert_eq!(rgba, vec![0, 0, 255, 255, 255, 0, 0, 128]);
}

#[test]
fn icon_rgba_takes_transparency_from_the_mask_when_color_has_no_alpha() {
    // Old-style icon: alpha all zero; a white mask pixel is transparent, a black one opaque.
    let color = [10, 20, 30, 0, 40, 50, 60, 0];
    let mask = [255, 255, 255, 0, 0, 0, 0, 0];
    let rgba = icon_rgba(2, 1, &color, Some(&mask)).expect("visible icon");
    assert_eq!(rgba, vec![30, 20, 10, 0, 60, 50, 40, 255]);
    // Without a mask every pixel is opaque.
    assert_eq!(
        icon_rgba(2, 1, &color, None).expect("visible icon"),
        vec![30, 20, 10, 255, 60, 50, 40, 255]
    );
}

#[test]
fn icon_rgba_rejects_a_blank_or_mismatched_icon() {
    let color = [1, 2, 3, 0];
    let all_masked = [255, 255, 255, 0];
    assert_eq!(icon_rgba(1, 1, &color, Some(&all_masked)), None);
    assert_eq!(icon_rgba(2, 1, &color, None), None);
    assert_eq!(icon_rgba(1, 1, &color, Some(&[0, 0, 0, 0, 0])), None);
    assert_eq!(icon_rgba(0, 1, &[], None), None);
    let side = (MAX_ICON_SIDE + 1) as usize;
    assert_eq!(
        icon_rgba(MAX_ICON_SIDE + 1, 1, &vec![255; side * 4], None),
        None
    );
}

#[test]
fn icon_data_url_is_a_png_of_the_icon_size() {
    let color = vec![200u8; 16 * 16 * 4];
    let url = icon_data_url(16, 16, &color, None).expect("data url");
    let payload = url
        .strip_prefix("data:image/png;base64,")
        .expect("png data url");
    use base64::Engine;
    let png = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .expect("base64");
    assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
    // IHDR: width and height are big-endian u32 right after the chunk type.
    assert_eq!(&png[12..16], b"IHDR");
    assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 16);
    assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 16);
    // Color type 6: RGBA, 8 bits per channel.
    assert_eq!((png[24], png[25]), (8, 6));
}

#[test]
fn encode_png_round_trips_the_pixels() {
    let rgba = [1u8, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
    let bytes = encode_png(2, 2, &rgba).expect("png");
    let decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    let mut reader = decoder.read_info().expect("header");
    let mut out = vec![0; reader.output_buffer_size().expect("size")];
    let info = reader.next_frame(&mut out).expect("frame");
    assert_eq!((info.width, info.height), (2, 2));
    assert_eq!(&out[..info.buffer_size()], &rgba);
    assert_eq!(encode_png(2, 2, &rgba[..12]), None);
}
