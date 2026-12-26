use soundical_lib::audio::decoder::open_decoder;
use soundical_lib::audio::VarispeedMixer;
use soundical_lib::db::Database;
use soundical_lib::scanner::scan_library;
use std::path::Path;
use std::process::Command;

fn temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("soundical_test_{}_{}", name, std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn phase1_scan_22_albums_and_backup_roundtrip() {
    let root = temp_dir("scan");
    let lib_dir = root.join("Music");
    let cache_dir = root.join("covers");
    std::fs::create_dir_all(&lib_dir).unwrap();

    // Generate two tiny seed audio files (FLAC and Opus) via ffmpeg and copy into 22 albums.
    let seed_flac = root.join("seed.flac");
    let seed_opus = root.join("seed.opus");

    let s1 = Command::new("ffmpeg")
        .args([
            "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.4",
            "-y", seed_flac.to_str().unwrap(),
        ])
        .status()
        .expect("ffmpeg required for test");
    assert!(s1.success());

    let s2 = Command::new("ffmpeg")
        .args([
            "-v", "error", "-f", "lavfi", "-i", "sine=frequency=554:duration=0.4",
            "-c:a", "libopus", "-b:a", "160k", "-y", seed_opus.to_str().unwrap(),
        ])
        .status()
        .expect("ffmpeg libopus required for test");
    assert!(s2.success());

    for i in 1..=22 {
        let album_dir = lib_dir.join(format!("Artist {i:02}")).join(format!("Album {i:02}"));
        std::fs::create_dir_all(&album_dir).unwrap();
        let seed = if i % 2 == 0 { &seed_flac } else { &seed_opus };
        let ext = if i % 2 == 0 { "flac" } else { "opus" };
        std::fs::copy(seed, album_dir.join(format!("01 Track One.{ext}"))).unwrap();
        std::fs::copy(seed, album_dir.join(format!("02 Track Two.{ext}"))).unwrap();
    }

    let db = Database::open_in_memory().unwrap();
    let report = scan_library(&db, &lib_dir, &cache_dir).unwrap();

    assert_eq!(report.files_found, 44);
    assert_eq!(report.tracks_indexed, 44);
    assert_eq!(report.releases_indexed, 22);
    assert_eq!(report.errors, 0);
    assert!(
        report.elapsed_ms < 2000,
        "Expected scan < 2000ms, got {}ms",
        report.elapsed_ms
    );

    let releases = db.list_releases(None).unwrap();
    assert_eq!(releases.len(), 22);

    // Verify rating + JSON backup round-trip
    db.set_release_rating(&releases[0].id, 5).unwrap();
    let backup = db.export_backup().unwrap();
    let json = serde_json::to_string(&backup).unwrap();
    let parsed = serde_json::from_str(&json).unwrap();

    let db2 = Database::open_in_memory().unwrap();
    db2.import_backup(&parsed).unwrap();
    let imported = db2.list_releases(None).unwrap();
    assert_eq!(imported.len(), 22);
    assert_eq!(
        imported.iter().find(|r| r.id == releases[0].id).unwrap().rating,
        5
    );

    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn phase1_gapless_seek_and_varispeed() {
    let root = temp_dir("audio");
    let t1 = root.join("track1.flac");
    let t2 = root.join("track2.opus");

    let s1 = Command::new("ffmpeg")
        .args([
            "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.35",
            "-ar", "48000", "-ac", "2", "-y", t1.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(s1.success());

    let s2 = Command::new("ffmpeg")
        .args([
            "-v", "error", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.35",
            "-c:a", "libopus", "-b:a", "160k", "-y", t2.to_str().unwrap(),
        ])
        .status()
        .unwrap();
    assert!(s2.success());

    let mut d1 = open_decoder(Path::new(&t1), 350).unwrap();
    d1.seek_ms(120).unwrap();
    assert!(d1.position_ms() >= 100);

    let d2 = open_decoder(Path::new(&t2), 350).unwrap();

    let mut mixer = VarispeedMixer::new(48_000);
    mixer.set_current(d1);
    mixer.set_next(Some(d2));

    let mut block = vec![0.0f32; 1024 * 2];
    let mut saw_gapless_advance = false;
    let mut non_zero_samples = 0usize;

    // Render at 1.5x varispeed to confirm accelerated pitch-linked playback advances through t1 -> t2.
    for _ in 0..40 {
        let advanced = mixer.render_stereo(&mut block, 1024, 1.0, 1.5, true);
        if advanced {
            saw_gapless_advance = true;
        }
        non_zero_samples += block.iter().filter(|s| s.abs() > 1e-4).count();
    }

    assert!(saw_gapless_advance, "Expected gapless transition from track1 to track2");
    assert!(non_zero_samples > 1000, "Expected non-silent decoded audio");

    let _ = std::fs::remove_dir_all(&root);
}
