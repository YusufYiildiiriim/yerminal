use super::*;
use crate::terminal::test_support::collect_reader_events;

#[test]
fn output_reader_emits_output_then_exit_while_active() {
    let gate = OutputGate::new();
    let output = SessionOutput::new("s1");
    let events = collect_reader_events(&mut std::io::Cursor::new(b"hi".to_vec()), &output, &gate);
    assert_eq!(events, vec!["output:hi".to_owned(), "exited".to_owned()]);
}

fn decode_in_chunks(bytes: &[u8], split_at: &[usize]) -> String {
    let mut decoder = Utf8ChunkDecoder::default();
    let mut output = String::new();
    let mut start = 0;
    for &end in split_at.iter().chain(std::iter::once(&bytes.len())) {
        output.push_str(&decoder.decode(&bytes[start..end]));
        start = end;
    }
    output.push_str(&decoder.finish());
    output
}

#[test]
fn utf8_decoder_joins_characters_split_across_chunks() {
    let text = "aş ğ 🚀 ü";
    let bytes = text.as_bytes();
    // Every possible single split point, including inside each multi-byte char.
    for split in 0..=bytes.len() {
        assert_eq!(decode_in_chunks(bytes, &[split]), text, "split at {split}");
    }
    // The 4-byte emoji delivered one byte per read.
    let emoji = "🚀".as_bytes();
    assert_eq!(decode_in_chunks(emoji, &[1, 2, 3]), "🚀");

    let mut decoder = Utf8ChunkDecoder::default();
    assert_eq!(decoder.decode(&"ş".as_bytes()[..1]), "");
    assert_eq!(decoder.decode(&"ş".as_bytes()[1..]), "ş");
}

#[test]
fn utf8_decoder_replaces_invalid_and_truncated_bytes() {
    // A lone continuation byte and an invalid lead are replaced in place.
    assert_eq!(decode_in_chunks(b"a\x80b\xFFc", &[]), "a\u{FFFD}b\u{FFFD}c");
    // An invalid byte after a carried prefix does not swallow the next char.
    assert_eq!(decode_in_chunks(b"x\xC5", &[]), "x\u{FFFD}");
    assert_eq!(
        decode_in_chunks(&[b'x', 0xC5, b'y'], &[2]),
        "x\u{FFFD}y"
    );
    // A stream ending mid-character flushes a replacement on finish.
    let mut decoder = Utf8ChunkDecoder::default();
    assert_eq!(decoder.decode(&"ğ".as_bytes()[..1]), "");
    assert_eq!(decoder.finish(), "\u{FFFD}");
    assert_eq!(decoder.finish(), "");
}

