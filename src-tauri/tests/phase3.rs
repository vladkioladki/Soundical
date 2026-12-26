use lofty::prelude::Accessor;
use lofty::probe::Probe;
use lofty::file::TaggedFileExt;
use soundical_lib::converter::{convert_tracks, ConversionOptions};
use soundical_lib::db::Database;
use soundical_lib::scanner::scan_library;
use soundical_lib::tagger::{
    apply_tag_patches, preview_auto_number, preview_filename_to_tags, preview_find_replace,
    TagPatch,
};
use std::process::Command;

#[test]
fn phase3_batch_tagger_write_modes_and_flac_to_opus() {
    let root = std::env::temp_dir().join(format!("soundical_p3_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let lib = root.join("Music/Test Artist/Test Album");
    let out = root.join("OpusOut");
    let covers = root.join("covers");
    std::fs::create_dir_all(&lib).unwrap();

    let flac_path = lib.join("01 - Hello World.flac");
    let status = Command::new("ffmpeg")
        .args([
            "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.4",
            "-metadata", "title=Hello World (Remastered 2009)",
            "-metadata", "artist=Test Artist",
            "-metadata", "album=Test Album",
            "-y", flac_path.to_str().unwrap(),
        ])
        .status()
        .expect("ffmpeg required");
    assert!(status.success());

    let db = Database::open_in_memory().unwrap();
    scan_library(&db, &root.join("Music"), &covers).unwrap();
    let releases = db.list_releases(None).unwrap();
    assert_eq!(releases.len(), 1);
    let detail = db.get_release_detail(&releases[0].id).unwrap().unwrap();
    assert_eq!(detail.tracks.len(), 1);

    // 1. Regex Find & Replace preview
    let diff = preview_find_replace(
        &detail.tracks,
        "title",
        r"\s*\(Remastered \d{4}\)",
        "",
        true,
    )
    .unwrap();
    assert!(diff[0].changed);
    assert_eq!(diff[0].new_title, "Hello World");

    // 2. Auto-Numbering preview
    let num_diff = preview_auto_number(&detail.tracks, 1, 2);
    assert_eq!(num_diff[0].new_track_number, Some(1));
    assert_eq!(num_diff[0].new_disc_number, 2);

    // 3. Filename -> Tag template preview
    let fn_diff = preview_filename_to_tags(&detail.tracks, "{track} - {title}").unwrap();
    assert_eq!(fn_diff[0].new_track_number, Some(1));
    assert_eq!(fn_diff[0].new_title, "Hello World");

    // 4. DB-only mode (non-destructive) should NOT touch file tags
    let report_db = apply_tag_patches(
        &db,
        &[TagPatch {
            track_id: detail.tracks[0].id.clone(),
            title: Some("DB Only Title".into()),
            artist: None,
            track_number: Some(1),
            disc_number: Some(1),
        }],
        false,
    )
    .unwrap();
    assert_eq!(report_db.updated_db, 1);
    assert_eq!(report_db.written_files, 0);

    let on_disk_before = Probe::open(&flac_path).unwrap().read().unwrap();
    assert_eq!(
        on_disk_before.primary_tag().unwrap().title().as_deref(),
        Some("Hello World (Remastered 2009)")
    );

    // 5. Direct write mode SHOULD update FLAC tag on disk
    let report_write = apply_tag_patches(
        &db,
        &[TagPatch {
            track_id: detail.tracks[0].id.clone(),
            title: Some("Hello World".into()),
            artist: Some("Test Artist".into()),
            track_number: Some(1),
            disc_number: Some(1),
        }],
        true,
    )
    .unwrap();
    assert_eq!(report_write.written_files, 1);
    assert!(report_write.file_errors.is_empty());

    let on_disk_after = Probe::open(&flac_path).unwrap().read().unwrap();
    assert_eq!(
        on_disk_after.primary_tag().unwrap().title().as_deref(),
        Some("Hello World")
    );

    // 6. Mass convert FLAC -> Opus 160 kbps preserving tags
    let updated_detail = db.get_release_detail(&releases[0].id).unwrap().unwrap();
    let conv = convert_tracks(
        &updated_detail.tracks,
        &ConversionOptions {
            target_format: "opus".into(),
            bitrate_kbps: 160,
            output_dir: out.to_string_lossy().to_string(),
            preserve_metadata: true,
        },
    )
    .unwrap();
    assert_eq!(conv.converted, 1);
    assert_eq!(conv.failed, 0);

    let opus_path = &conv.output_files[0];
    let opus_tagged = Probe::open(opus_path).unwrap().read().unwrap();
    assert_eq!(
        opus_tagged.primary_tag().unwrap().title().as_deref(),
        Some("Hello World")
    );
    assert_eq!(
        opus_tagged.primary_tag().unwrap().artist().as_deref(),
        Some("Test Artist")
    );

    let _ = std::fs::remove_dir_all(&root);
}
