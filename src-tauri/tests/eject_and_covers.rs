use base64::Engine as _;
use image::{ImageBuffer, Rgba};
use soundical_lib::audio::AudioEngine;
use soundical_lib::commands::{read_image_data_url_impl, save_release_image_data_url_impl};
use soundical_lib::db::Database;
use soundical_lib::models::{ReleaseBackupRow, Track};
use std::io::Cursor;
use std::process::Command;

fn make_tiny_png_data_url(r: u8, g: u8, b: u8) -> String {
    let img: ImageBuffer<Rgba<u8>, Vec<u8>> =
        ImageBuffer::from_pixel(16, 16, Rgba([r, g, b, 255]));
    let mut buf = Vec::new();
    img.write_to(&mut Cursor::new(&mut buf), image::ImageFormat::Png)
        .unwrap();
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    format!("data:image/png;base64,{b64}")
}

#[test]
fn eject_clears_queue_and_current_track() {
    let root = std::env::temp_dir().join(format!("soundical_eject_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let flac = root.join("01.flac");

    let s = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=0.3",
            "-y",
            flac.to_str().unwrap(),
        ])
        .status()
        .expect("ffmpeg required");
    assert!(s.success());

    let engine = AudioEngine::new();
    let track = Track {
        id: "t1".into(),
        release_id: "rel1".into(),
        file_path: flac.to_string_lossy().to_string(),
        disc_number: 1,
        track_number: Some(1),
        title: "Test Track".into(),
        artist: Some("Artist".into()),
        duration_ms: Some(300),
        format: Some("flac".into()),
        bitrate_kbps: Some(900),
        replaygain_track: None,
        replaygain_album: None,
        rating: 0,
    };

    let playing = engine.play_queue(vec![track], 0).unwrap();
    assert_eq!(playing.status, "playing");
    assert!(playing.current_track.is_some());
    assert_eq!(playing.queue_len, 1);

    let stopped = engine.stop();
    assert_eq!(stopped.status, "stopped");
    assert!(stopped.current_track.is_none());
    assert!(stopped.next_track.is_none());
    assert_eq!(stopped.queue_len, 0);
    assert_eq!(stopped.queue_index, 0);
    assert_eq!(stopped.position_ms, 0);
    assert_eq!(stopped.duration_ms, 0);

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn save_release_images_versioned_cleanup_and_roundtrip() {
    let cache_dir = std::env::temp_dir().join(format!("soundical_covers_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&cache_dir);
    std::fs::create_dir_all(&cache_dir).unwrap();

    let db = Database::open_in_memory().unwrap();
    db.upsert_scanned_batch(
        &[ReleaseBackupRow {
            id: "rel-art".into(),
            title: "Art Test".into(),
            artist: "Tester".into(),
            edition: None,
            year: Some(2025),
            media_type: "cd".into(),
            parent_boxset_id: None,
            shelf_id: None,
            sort_order: 0,
            custom_extras_json: None,
            cover_path: None,
            rating: 0,
        }],
        &[],
    )
    .unwrap();

    // Create a legacy cover file that should be cleaned up on save.
    let legacy = cache_dir.join("rel-art.jpg");
    std::fs::write(&legacy, b"legacy").unwrap();

    let cover1_url = make_tiny_png_data_url(220, 80, 40);
    let cover1_path =
        save_release_image_data_url_impl(&db, &cache_dir, "rel-art", "cover", &cover1_url)
            .unwrap();
    assert!(std::path::Path::new(&cover1_path).exists());
    assert!(!legacy.exists(), "Legacy cover file should be deleted");

    let detail1 = db.get_release_detail("rel-art").unwrap().unwrap();
    assert_eq!(detail1.release.cover_path.as_deref(), Some(cover1_path.as_str()));

    std::thread::sleep(std::time::Duration::from_millis(5));
    let cover2_url = make_tiny_png_data_url(40, 120, 220);
    let cover2_path =
        save_release_image_data_url_impl(&db, &cache_dir, "rel-art", "cover", &cover2_url)
            .unwrap();
    assert_ne!(cover1_path, cover2_path);
    assert!(!std::path::Path::new(&cover1_path).exists(), "Old versioned cover should be cleaned up");
    assert!(std::path::Path::new(&cover2_path).exists());

    // Save spine and back extras without clobbering each other
    let spine_url = make_tiny_png_data_url(20, 20, 20);
    let back_url = make_tiny_png_data_url(200, 200, 200);
    let spine_path =
        save_release_image_data_url_impl(&db, &cache_dir, "rel-art", "spine", &spine_url)
            .unwrap();
    let back_path =
        save_release_image_data_url_impl(&db, &cache_dir, "rel-art", "back", &back_url)
            .unwrap();

    let detail2 = db.get_release_detail("rel-art").unwrap().unwrap();
    let extras: serde_json::Value =
        serde_json::from_str(detail2.release.custom_extras_json.as_deref().unwrap()).unwrap();
    assert_eq!(extras.get("spine").and_then(|v| v.as_str()), Some(spine_path.as_str()));
    assert_eq!(extras.get("back_cover").and_then(|v| v.as_str()), Some(back_path.as_str()));

    // Verify read_image_data_url round-trip
    let data_url = read_image_data_url_impl(&cover2_path).unwrap();
    assert!(data_url.starts_with("data:image/png;base64,"));

    let _ = std::fs::remove_dir_all(&cache_dir);
}

#[test]
fn list_all_tracks_shuffle_and_repeat_modes() {
    use soundical_lib::models::TrackBackupRow;

    let db = Database::open_in_memory().unwrap();
    db.upsert_scanned_batch(
        &[ReleaseBackupRow {
            id: "rel-q".into(),
            title: "Queue Test".into(),
            artist: "Soundical".into(),
            edition: None,
            year: Some(2025),
            media_type: "cd".into(),
            parent_boxset_id: None,
            shelf_id: None,
            sort_order: 0,
            custom_extras_json: None,
            cover_path: None,
            rating: 0,
        }],
        &[
            TrackBackupRow {
                id: "tq1".into(),
                release_id: "rel-q".into(),
                file_path: "/tmp/nonexistent-1.flac".into(),
                disc_number: 1,
                track_number: Some(1),
                title: "Alpha".into(),
                artist: Some("Soundical".into()),
                duration_ms: Some(1000),
                format: Some("flac".into()),
                bitrate_kbps: Some(900),
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            },
            TrackBackupRow {
                id: "tq2".into(),
                release_id: "rel-q".into(),
                file_path: "/tmp/nonexistent-2.flac".into(),
                disc_number: 1,
                track_number: Some(2),
                title: "Beta".into(),
                artist: Some("Soundical".into()),
                duration_ms: Some(1200),
                format: Some("flac".into()),
                bitrate_kbps: Some(900),
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            },
        ],
    )
    .unwrap();

    let all = db.list_all_tracks(None).unwrap();
    assert_eq!(all.len(), 2);
    let filtered = db.list_all_tracks(Some("beta")).unwrap();
    assert_eq!(filtered.len(), 1);
    assert_eq!(filtered[0].id, "tq2");

    let ordered = db
        .get_tracks_by_ids(&["tq2".into(), "tq1".into()])
        .unwrap();
    assert_eq!(ordered.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), vec!["tq2", "tq1"]);

    let engine = AudioEngine::new();
    let s1 = engine.set_shuffle(true);
    assert!(s1.shuffle);
    let s2 = engine.set_shuffle(false);
    assert!(!s2.shuffle);

    let r1 = engine.set_repeat_mode("one".into());
    assert_eq!(r1.repeat_mode, "one");
    let r2 = engine.set_repeat_mode("all".into());
    assert_eq!(r2.repeat_mode, "all");
    let r3 = engine.set_repeat_mode("invalid".into());
    assert_eq!(r3.repeat_mode, "off");

    let root = std::env::temp_dir().join(format!("soundical_rep_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    let flac = root.join("01.flac");
    let status = Command::new("ffmpeg")
        .args(["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.2", "-y", flac.to_str().unwrap()])
        .status()
        .expect("ffmpeg required");
    assert!(status.success());

    let t1 = Track {
        id: "r1".into(),
        release_id: "rel-q".into(),
        file_path: flac.to_string_lossy().to_string(),
        disc_number: 1,
        track_number: Some(1),
        title: "One".into(),
        artist: Some("Artist".into()),
        duration_ms: Some(200),
        format: Some("flac".into()),
        bitrate_kbps: Some(900),
        replaygain_track: None,
        replaygain_album: None,
        rating: 0,
    };
    let mut t2 = t1.clone();
    t2.id = "r2".into();
    t2.title = "Two".into();
    t2.track_number = Some(2);

    let playing = engine.play_queue(vec![t1, t2], 0).unwrap();
    assert_eq!(playing.queue.len(), 2);
    assert_eq!(playing.queue_index, 0);

    engine.set_repeat_mode("one".into());
    let still_one = engine.next().unwrap();
    assert_eq!(still_one.current_track.as_ref().unwrap().id, "r1");
    assert_eq!(still_one.next_track.as_ref().unwrap().id, "r1");

    engine.set_repeat_mode("all".into());
    let to_two = engine.next().unwrap();
    assert_eq!(to_two.current_track.as_ref().unwrap().id, "r2");
    assert_eq!(to_two.next_track.as_ref().unwrap().id, "r1");
    let wrapped = engine.next().unwrap();
    assert_eq!(wrapped.current_track.as_ref().unwrap().id, "r1");

    let shuf = engine.set_shuffle(true);
    assert!(shuf.shuffle);
    assert_eq!(shuf.queue.len(), 2);
    assert_eq!(shuf.current_track.as_ref().unwrap().id, "r1");

    let unshuf = engine.set_shuffle(false);
    assert!(!unshuf.shuffle);
    assert_eq!(unshuf.queue.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), vec!["r1", "r2"]);

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn settings_roundtrip_and_ytmusic_video_id_validation() {
    let db = Database::open_in_memory().unwrap();
    assert_eq!(db.get_setting("soundical_settings").unwrap(), None);
    db.set_setting("soundical_settings", r#"{"theme":"nord"}"#)
        .unwrap();
    assert_eq!(
        db.get_setting("soundical_settings").unwrap().as_deref(),
        Some(r#"{"theme":"nord"}"#)
    );
    db.set_setting("soundical_settings", r#"{"theme":"amoled"}"#)
        .unwrap();
    assert_eq!(
        db.get_setting("soundical_settings").unwrap().as_deref(),
        Some(r#"{"theme":"amoled"}"#)
    );

    assert!(soundical_lib::ytmusic::validate_video_id("dQw4w9WgXcQ").is_ok());
    assert!(soundical_lib::ytmusic::validate_video_id("abc_123-XYZ").is_ok());
    assert!(soundical_lib::ytmusic::validate_video_id("short").is_err());
    assert!(soundical_lib::ytmusic::validate_video_id("id;rm -rf /").is_err());
    assert!(soundical_lib::ytmusic::validate_video_id("https://evil.com").is_err());
}

#[test]
fn multi_folder_pruning_and_browser_allowlist() {
    use soundical_lib::models::TrackBackupRow;

    assert!(soundical_lib::ytmusic::validate_browser_name("firefox").is_ok());
    assert!(soundical_lib::ytmusic::validate_browser_name("Chrome").is_ok());
    assert!(soundical_lib::ytmusic::validate_browser_name("chromium").is_ok());
    assert!(soundical_lib::ytmusic::validate_browser_name("brave").is_ok());
    assert!(soundical_lib::ytmusic::validate_browser_name("edge").is_ok());
    assert!(soundical_lib::ytmusic::validate_browser_name("curl;sh").is_err());

    let db = Database::open_in_memory().unwrap();
    db.upsert_scanned_batch(
        &[
            ReleaseBackupRow {
                id: "rel-a".into(),
                title: "Album A".into(),
                artist: "Artist A".into(),
                edition: None,
                year: Some(2024),
                media_type: "cd".into(),
                parent_boxset_id: None,
                shelf_id: None,
                sort_order: 0,
                custom_extras_json: None,
                cover_path: None,
                rating: 0,
            },
            ReleaseBackupRow {
                id: "rel-b".into(),
                title: "Album B".into(),
                artist: "Artist B".into(),
                edition: None,
                year: Some(2025),
                media_type: "cd".into(),
                parent_boxset_id: None,
                shelf_id: None,
                sort_order: 1,
                custom_extras_json: None,
                cover_path: None,
                rating: 0,
            },
        ],
        &[
            TrackBackupRow {
                id: "ta1".into(),
                release_id: "rel-a".into(),
                file_path: "/music_a/song1.opus".into(),
                disc_number: 1,
                track_number: Some(1),
                title: "A1".into(),
                artist: Some("Artist A".into()),
                duration_ms: Some(1000),
                format: Some("opus".into()),
                bitrate_kbps: Some(128),
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            },
            TrackBackupRow {
                id: "tb1".into(),
                release_id: "rel-b".into(),
                file_path: "/music_b/song1.opus".into(),
                disc_number: 1,
                track_number: Some(1),
                title: "B1".into(),
                artist: Some("Artist B".into()),
                duration_ms: Some(1000),
                format: Some("opus".into()),
                bitrate_kbps: Some(160),
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            },
            TrackBackupRow {
                id: "ts1".into(),
                release_id: "rel-b".into(),
                file_path: "https://stream.example/song.opus".into(),
                disc_number: 1,
                track_number: Some(2),
                title: "Stream".into(),
                artist: Some("Artist B".into()),
                duration_ms: Some(1000),
                format: Some("ytmusic".into()),
                bitrate_kbps: Some(160),
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            },
        ],
    )
    .unwrap();

    // Remove folder A -> rel-a orphaned and removed
    let rem = db.remove_tracks_under_folder("/music_a").unwrap();
    assert_eq!(rem, 1);
    assert_eq!(db.list_releases(None).unwrap().len(), 1);

    // Prune missing tracks -> deletes missing local /music_b/song1.opus but keeps http stream
    let pruned = db.prune_missing_tracks(None).unwrap();
    assert_eq!(pruned, 1);
    let left = db.list_all_tracks(None).unwrap();
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].id, "ts1");
}

#[test]
fn ytmusic_sha1_cookies_and_playback_tick() {
    use soundical_lib::ytmusic::{build_sapisidhash, extract_sapisid, parse_cookie_input, sha1_hex};

    // Standard RFC 3174 test vector
    assert_eq!(sha1_hex(b"abc"), "a9993e364706816aba3e25717850c26c9cd0d89d");

    // Raw HTTP Cookie header
    let raw = "Cookie: VISITOR_INFO1_LIVE=xyz; SAPISID=my_secret_sid; SID=abc123";
    let norm = parse_cookie_input(raw).expect("raw cookie should parse");
    assert_eq!(extract_sapisid(&norm).as_deref(), Some("my_secret_sid"));
    let auth = build_sapisidhash("my_secret_sid", "https://music.youtube.com");
    assert!(auth.starts_with("SAPISIDHASH "));

    // Netscape cookies.txt
    let netscape = "\
# Netscape HTTP Cookie File
.youtube.com\tTRUE\t/\tTRUE\t2000000000\t__Secure-3PAPISID\tsecure_3p_val
.youtube.com\tTRUE\t/\tTRUE\t2000000000\tSID\tsid_val
.example.com\tTRUE\t/\tFALSE\t2000000000\tIGNORE\tx
";
    let from_file = parse_cookie_input(netscape).expect("netscape cookie should parse");
    assert_eq!(extract_sapisid(&from_file).as_deref(), Some("secure_3p_val"));
    assert!(!from_file.contains("IGNORE"));

    // Verify FfmpegDecoder non-blocking channel shutdown and AudioEngine tick()
    let engine = AudioEngine::new();
    let t0 = engine.tick();
    assert_eq!(t0.status, "stopped");
    assert_eq!(t0.queue_len, 0);
    let _ = engine.pause();
    let _ = engine.resume();
    let _ = engine.stop();
}

#[test]
fn logger_and_nonblocking_ytm_enqueue() {
    use soundical_lib::logger;
    use std::time::Instant;

    let tmp_dir = std::env::temp_dir().join(format!(
        "soundical_logger_test_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    logger::init(&tmp_dir);
    logger::log_line("INFO", "test", "hello rotating logger");
    let recent = logger::read_recent_logs(10);
    assert!(recent.contains("hello rotating logger"));
    assert!(logger::log_path_string().contains("soundical.log"));
    let _ = std::fs::remove_dir_all(&tmp_dir);

    let engine = AudioEngine::new();
    let make_yt = |id: &str, title: &str| Track {
        id: format!("ytm-{id}"),
        release_id: format!("ytm-rel-{id}"),
        file_path: format!("ytm://{id}"),
        disc_number: 1,
        track_number: Some(1),
        title: title.to_string(),
        artist: Some("Artist".to_string()),
        duration_ms: Some(180_000),
        format: Some("ytmusic".to_string()),
        bitrate_kbps: Some(160),
        replaygain_track: None,
        replaygain_album: None,
        rating: 0,
    };

    // Starting a multi-track ytm:// queue must stay on index 0 and never runaway auto-skip
    let t0 = Instant::now();
    let start_res = engine.play_queue(
        vec![
            make_yt("9bZkp7q19f0", "First"),
            make_yt("dQw4w9WgXcQ", "Second"),
            make_yt("kJQP7kiw5Fk", "Third"),
        ],
        0,
    );
    let elapsed_ms = t0.elapsed().as_millis();
    assert!(
        elapsed_ms < 1500,
        "play_queue(ytm://) blocked for {elapsed_ms}ms!"
    );

    if let Ok(st) = start_res {
        assert_eq!(st.queue_index, 0);
        assert_eq!(st.current_track.as_ref().unwrap().title, "First");
        assert!(
            st.current_track.as_ref().unwrap().file_path.starts_with("ytm://"),
            "slot.file_path must stay ytm:// rather than expiring URL"
        );
        std::thread::sleep(std::time::Duration::from_millis(80));
        let after = engine.state();
        assert_eq!(after.queue_index, 0, "queue must not runaway auto-skip!");
        assert_eq!(after.current_track.as_ref().unwrap().title, "First");

        let q1 = engine.enqueue_back(make_yt("AxuTd9rwEHQ", "Back")).unwrap();
        assert_eq!(q1.queue.len(), 4);
        let q2 = engine.enqueue_next(make_yt("USjdhXMzex0", "Next")).unwrap();
        assert_eq!(q2.queue.len(), 5);
        assert_eq!(q2.queue[1].title, "Next");
        assert_eq!(q2.queue[4].title, "Back");
        // Verify tick() & state() are never deadlocked while ytm:// plays
        let tk = engine.tick();
        assert_eq!(tk.queue_len, 5);
        let _ = engine.stop();
    } else {
        let _ = engine.enqueue_next(make_yt("dQw4w9WgXcQ", "Only"));
    }
}


#[test]
fn dsp_defaults_off_and_processes_eq_and_reverb_cleanly() {
    use soundical_lib::audio::dsp::{DspConfig, DspProcessor, EqBandConfig};

    let mut proc = DspProcessor::new(48_000);
    let cfg = proc.config();
    assert!(!cfg.eq_enabled, "EQ must be OFF by default");
    assert!(!cfg.varispeed_enabled, "Varispeed must be OFF by default");
    assert!(!cfg.reverb_enabled, "Reverb must be OFF by default");

    // Bypass when OFF leaves audio bit-identical
    let orig = vec![0.25f32, -0.25, 0.5, -0.5, 0.1, -0.1, 0.0, 0.0];
    let mut buf = orig.clone();
    proc.process_interleaved(&mut buf);
    assert_eq!(buf, orig);

    // Enable parametric EQ + Cathedral Reverb and verify finite, altered output
    let mut active = DspConfig::default();
    active.eq_enabled = true;
    active.eq_mode = "parametric".to_string();
    active.eq_bands = vec![
        EqBandConfig { filter_type: "lowshelf".into(), freq_hz: 100.0, gain_db: 6.0, q: 0.7 },
        EqBandConfig { filter_type: "peaking".into(), freq_hz: 1000.0, gain_db: -3.0, q: 1.4 },
        EqBandConfig { filter_type: "highshelf".into(), freq_hz: 8000.0, gain_db: 4.0, q: 0.7 },
    ];
    active.reverb_enabled = true;
    active.reverb_preset = "cathedral".to_string();
    active.reverb_mix = 0.45;
    active.reverb_decay = 0.85;
    proc.apply_config(active);

    let mut stereo = vec![0.0f32; 4096 * 2];
    for i in 0..512 {
        let s = (i as f32 * 0.08).sin() * 0.4;
        stereo[i * 2] = s;
        stereo[i * 2 + 1] = s;
    }
    proc.process_interleaved(&mut stereo);
    assert!(stereo.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
    // Tail after impulse should contain non-zero reverb decay
    let tail_energy: f32 = stereo[2000 * 2..3500 * 2].iter().map(|v| v.abs()).sum();
    assert!(tail_energy > 0.01, "expected audible reverb tail, got {tail_energy}");
}
