use super::*;

#[test]
fn sync_reads_only_new_complete_lines_and_waits_for_a_partial_line() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-a.jsonl");
    let now = Utc::now();
    let first = codex_line(now, 100);
    let second = codex_line(now, 250);
    let (head, tail) = second.split_at(20);
    append(&path, &format!("{first}\n{head}"));

    let mut cache = AgentUsageCache::default();
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    let today = now.date_naive();
    assert_eq!(cache.files[&path].codex.daily[&today].total, 100);
    assert_eq!(cache.files[&path].offset, (first.len() + 1) as u64);

    append(&path, &format!("{tail}\n"));
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    assert_eq!(cache.files[&path].codex.daily[&today].total, 250);

    let opens = cache.opens;
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    assert_eq!(cache.opens, opens, "unchanged file must not be opened again");
}

#[test]
fn sync_starts_over_when_the_file_shrinks() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-b.jsonl");
    let now = Utc::now();
    append(&path, &format!("{}\n{}\n", codex_line(now, 100), codex_line(now, 900)));
    let mut cache = AgentUsageCache::default();
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();

    fs::write(&path, format!("{}\n", codex_line(now, 40))).unwrap();
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    assert_eq!(cache.files[&path].codex.daily[&now.date_naive()].total, 40);
}

#[test]
fn last_rate_is_found_across_small_chunk_boundaries() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-c.jsonl");
    let now = Utc::now();
    let filler = r#"{"type":"response_item","payload":{"type":"message"}}"#;
    let text = format!(
        "{}\n{filler}\n{filler}\n{}\n{filler}\n",
        codex_rate_line(now, 10.0),
        codex_rate_line(now, 30.0)
    );
    fs::write(&path, text).unwrap();
    let event = last_rate_in_file(&path, 7, 10_000).unwrap().expect("rate line");
    assert_eq!(event.rate.unwrap().primary.unwrap().used_percent, 30.0);
}

#[test]
fn last_rate_scan_stops_at_the_byte_budget() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-d.jsonl");
    let now = Utc::now();
    let filler = format!("{}\n", r#"{"type":"response_item","payload":{"type":"message","text":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}}"#.repeat(4));
    fs::write(&path, format!("{}\n{filler}", codex_rate_line(now, 55.0))).unwrap();
    assert!(last_rate_in_file(&path, 64, 50).unwrap().is_none());
}

#[test]
fn overlong_line_is_skipped_and_the_following_line_still_counts() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-long.jsonl");
    let now = Utc::now();
    // A valid token_count padded past MAX_LINE_BYTES must not be parsed or buffered.
    let oversized = format!("{}{}", codex_line(now, 5000), " ".repeat(MAX_LINE_BYTES));
    append(&path, &format!("{oversized}\n{}\n", codex_line(now, 250)));
    let mut cache = AgentUsageCache::default();
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    assert_eq!(cache.files[&path].codex.daily[&now.date_naive()].total, 250);
    assert_eq!(cache.files[&path].offset, fs::metadata(&path).unwrap().len());
}

#[test]
fn overlong_partial_line_at_end_of_file_waits_for_its_newline() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("rollout-tail.jsonl");
    let now = Utc::now();
    let oversized = format!("{}{}", codex_line(now, 5000), " ".repeat(MAX_LINE_BYTES));
    append(&path, &oversized);
    let mut cache = AgentUsageCache::default();
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    // Still unterminated: nothing consumed, nothing counted.
    assert_eq!(cache.files.get(&path).map_or(0, |file| file.offset), 0);
    assert!(cache.files.get(&path).map_or(true, |file| file.codex.daily.is_empty()));

    append(&path, &format!("\n{}\n", codex_line(now, 250)));
    sync_file(&mut cache, &path, Source::Codex, &Utc).unwrap();
    assert_eq!(cache.files[&path].codex.daily[&now.date_naive()].total, 250);
    assert_eq!(cache.files[&path].offset, fs::metadata(&path).unwrap().len());
}

