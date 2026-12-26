use soundical_lib::lyrics::{load_local_lrc, parse_lrc};

#[test]
fn phase4_lrc_parsing_and_sibling_discovery() {
    let sample = r#"
[ar:The Beatles]
[ti:In My Life]
[00:12.50] There are places I'll remember
[00:16.20][01:02.10] All my life, though some have changed
[00:20.00] Some forever, not for better
"#;

    let parsed = parse_lrc(sample, "local_lrc");
    assert!(parsed.synced);
    assert_eq!(parsed.lines.len(), 4);
    assert_eq!(parsed.lines[0].time_ms, 12_500);
    assert_eq!(parsed.lines[0].text, "There are places I'll remember");
    assert_eq!(parsed.lines[1].time_ms, 16_200);
    assert_eq!(parsed.lines[2].time_ms, 20_000);
    assert_eq!(parsed.lines[3].time_ms, 62_100);
    assert_eq!(parsed.lines[3].text, "All my life, though some have changed");

    // Verify automatic sibling .lrc lookup
    let root = std::env::temp_dir().join(format!("soundical_p4_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let audio = root.join("01 Track.opus");
    let lrc = root.join("01 Track.lrc");
    std::fs::write(&audio, b"").unwrap();
    std::fs::write(&lrc, "[00:01.00] Hello lyrics\n").unwrap();

    let found = load_local_lrc(&audio).expect("expected sibling .lrc");
    assert_eq!(found.source, "local_lrc");
    assert_eq!(found.lines.len(), 1);
    assert_eq!(found.lines[0].time_ms, 1_000);

    let _ = std::fs::remove_dir_all(&root);
}
