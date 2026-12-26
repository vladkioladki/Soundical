use soundical_lib::audio::decoder::open_decoder;
use soundical_lib::audio::VarispeedMixer;
use soundical_lib::db::Database;
use soundical_lib::scanner::scan_library;
use std::path::Path;

#[test]
fn real_music_folder_scan_and_playback_smoke() {
    let music_dir = Path::new("/home/vladki/Desktop/Stuff/AI/Soundical/Music");
    if !music_dir.exists() {
        eprintln!("Music folder not found, skipping");
        return;
    }

    let cache_dir = std::env::temp_dir().join(format!("soundical_real_covers_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&cache_dir);
    let db = Database::open_in_memory().unwrap();

    let report = scan_library(&db, music_dir, &cache_dir).unwrap();
    println!(
        "SCAN REPORT: files={}, tracks={}, releases={}, errors={}, elapsed={}ms",
        report.files_found,
        report.tracks_indexed,
        report.releases_indexed,
        report.errors,
        report.elapsed_ms
    );

    let releases = db.list_releases(None).unwrap();
    for r in &releases {
        println!(
            "  RELEASE: {} — {} ({:?}) | {} tracks | cover={}",
            r.artist,
            r.title,
            r.year,
            r.track_count,
            r.cover_path.as_deref().unwrap_or("NONE")
        );
    }

    assert!(report.files_found >= 48);
    assert_eq!(report.tracks_indexed, report.files_found);
    assert_eq!(report.errors, 0);
    assert!(report.releases_indexed >= 4);

    // Smoke-test decoding + seek + varispeed + gapless transition on real tracks (Opus + FLAC)
    let mut tested_opus = false;
    let mut tested_flac = false;

    for r in &releases {
        let detail = db.get_release_detail(&r.id).unwrap().unwrap();
        if detail.tracks.len() < 2 {
            continue;
        }
        let first = &detail.tracks[0];
        let second = &detail.tracks[1];
        let ext = first.format.as_deref().unwrap_or("");
        if ext == "opus" && !tested_opus {
            let mut d1 = open_decoder(Path::new(&first.file_path), first.duration_ms.unwrap_or(0) as u64).unwrap();
            let d2 = open_decoder(Path::new(&second.file_path), second.duration_ms.unwrap_or(0) as u64).unwrap();
            d1.seek_ms(10_000).unwrap();
            let mut mixer = VarispeedMixer::new(48_000);
            mixer.set_current(d1);
            mixer.set_next(Some(d2));
            let mut buf = vec![0.0f32; 1024 * 2];
            mixer.render_stereo(&mut buf, 1024, 1.0, 1.15, true);
            let nonzero = buf.iter().filter(|s| s.abs() > 1e-4).count();
            println!("  OPUS DECODE/SEEK/VARISPEED OK: {} (nonzero={})", first.title, nonzero);
            assert!(nonzero > 100);
            tested_opus = true;
        } else if ext == "flac" && !tested_flac {
            let mut d1 = open_decoder(Path::new(&first.file_path), first.duration_ms.unwrap_or(0) as u64).unwrap();
            let d2 = open_decoder(Path::new(&second.file_path), second.duration_ms.unwrap_or(0) as u64).unwrap();
            d1.seek_ms(10_000).unwrap();
            let mut mixer = VarispeedMixer::new(48_000);
            mixer.set_current(d1);
            mixer.set_next(Some(d2));
            let mut buf = vec![0.0f32; 1024 * 2];
            mixer.render_stereo(&mut buf, 1024, 1.0, 1.15, true);
            let nonzero = buf.iter().filter(|s| s.abs() > 1e-4).count();
            println!("  FLAC DECODE/SEEK/VARISPEED OK: {} (nonzero={})", first.title, nonzero);
            assert!(nonzero > 100);
            tested_flac = true;
        }
    }

    assert!(tested_opus, "Expected to test real .opus track");
    assert!(tested_flac, "Expected to test real .flac track");
    let _ = std::fs::remove_dir_all(&cache_dir);
}
