use soundical_lib::db::Database;
use soundical_lib::models::{ReleaseBackupRow, ReleaseFilter};

#[test]
fn phase2_crates_stickers_boxsets_and_extras() {
    let db = Database::open_in_memory().unwrap();

    // Seed two editions of the same album.
    db.upsert_scanned_batch(
        &[
            ReleaseBackupRow {
                id: "rel-mono".into(),
                title: "Rubber Soul".into(),
                artist: "The Beatles".into(),
                edition: Some("2009 Mono".into()),
                year: Some(1965),
                media_type: "cd".into(),
                parent_boxset_id: None,
                shelf_id: None,
                sort_order: 0,
                custom_extras_json: None,
                cover_path: None,
                rating: 0,
            },
            ReleaseBackupRow {
                id: "rel-deluxe".into(),
                title: "Rubber Soul".into(),
                artist: "The Beatles".into(),
                edition: Some("Super Deluxe".into()),
                year: Some(1965),
                media_type: "cd".into(),
                parent_boxset_id: None,
                shelf_id: None,
                sort_order: 1,
                custom_extras_json: None,
                cover_path: None,
                rating: 0,
            },
        ],
        &[],
    )
    .unwrap();

    // Drag one release into the Vinyl crate.
    db.update_release_media_type("rel-mono", "vinyl").unwrap();
    let vinyl = db
        .list_releases_filtered(&ReleaseFilter {
            media_type: Some("vinyl".into()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(vinyl.len(), 1);
    assert_eq!(vinyl[0].id, "rel-mono");

    // Create a custom shelf and assign.
    let shelf = db.create_shelf("shelf-turntable", "By The Turntable").unwrap();
    db.update_release_shelf("rel-mono", Some(&shelf.id)).unwrap();
    let on_shelf = db
        .list_releases_filtered(&ReleaseFilter {
            shelf_id: Some(shelf.id.clone()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(on_shelf.len(), 1);

    // Attach starter "Mono" sticker in 3D space and filter by it.
    db.attach_release_sticker("rel-mono", "stk-mono", 0.82, 0.16, -12.0)
        .unwrap();
    let tagged = db
        .list_releases_filtered(&ReleaseFilter {
            sticker_id: Some("stk-mono".into()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(tagged.len(), 1);
    assert_eq!(tagged[0].stickers.len(), 1);
    assert_eq!(tagged[0].stickers[0].label, "Mono");

    // Group both editions under a Box Set.
    db.create_boxset("box-rs", "Rubber Soul Collection", "The Beatles", Some(1965))
        .unwrap();
    db.set_release_parent_boxset("rel-mono", Some("box-rs")).unwrap();
    db.set_release_parent_boxset("rel-deluxe", Some("box-rs")).unwrap();

    let box_detail = db.get_release_detail("box-rs").unwrap().unwrap();
    assert_eq!(box_detail.child_releases.len(), 2);

    // Attach custom physical extras.
    let extras = r#"{"back_cover":"/art/back.jpg","obi_strip":"/art/obi.png"}"#;
    db.update_release_extras("rel-mono", Some(extras)).unwrap();
    let mono_detail = db.get_release_detail("rel-mono").unwrap().unwrap();
    assert_eq!(
        mono_detail.release.custom_extras_json.as_deref(),
        Some(extras)
    );

    // Remove sticker and confirm filter clears.
    db.remove_release_sticker("rel-mono", "stk-mono").unwrap();
    let after_rm = db
        .list_releases_filtered(&ReleaseFilter {
            sticker_id: Some("stk-mono".into()),
            ..Default::default()
        })
        .unwrap();
    assert!(after_rm.is_empty());
}
