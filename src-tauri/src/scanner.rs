use crate::db::Database;
use crate::error::AppResult;
use crate::models::{ReleaseBackupRow, ScanReport, TrackBackupRow};
use image::imageops::FilterType;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::prelude::{Accessor, ItemKey};
use lofty::probe::Probe;
use rayon::prelude::*;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Instant;
use walkdir::WalkDir;

const SUPPORTED_EXTS: &[&str] = &[
    "opus", "flac", "mp3", "m4a", "alac", "wav", "ogg", "aac", "aiff", "aif",
];

const FOLDER_COVER_NAMES: &[&str] = &[
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "cover.webp",
    "folder.jpg",
    "folder.jpeg",
    "folder.png",
    "front.jpg",
    "front.png",
];

struct ScannedFile {
    track: TrackBackupRow,
    release_id: String,
    release_title: String,
    release_artist: String,
    year: Option<i32>,
    cover_bytes: Option<Vec<u8>>,
    dir: PathBuf,
}

fn load_ignored_paths(db: &Database) -> Vec<PathBuf> {
    let raw = match db.get_setting("ignored_folders") {
        Ok(Some(v)) => v,
        _ => return Vec::new(),
    };
    let list: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
    let mut out = Vec::new();
    for s in list {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            continue;
        }
        let p = PathBuf::from(trimmed);
        if let Ok(canon) = std::fs::canonicalize(&p) {
            out.push(canon);
        }
        out.push(p);
    }
    out
}

fn is_path_ignored(path: &Path, ignored: &[PathBuf]) -> bool {
    if ignored.is_empty() {
        return false;
    }
    if ignored.iter().any(|ig| path.starts_with(ig)) {
        return true;
    }
    if let Ok(canon) = std::fs::canonicalize(path) {
        if ignored.iter().any(|ig| canon.starts_with(ig)) {
            return true;
        }
    }
    false
}

pub fn scan_library(db: &Database, root_path: &Path, cover_cache_dir: &Path) -> AppResult<ScanReport> {
    let started = Instant::now();
    std::fs::create_dir_all(cover_cache_dir)?;
    let ignored_paths = load_ignored_paths(db);

    if is_path_ignored(root_path, &ignored_paths) {
        return Ok(ScanReport {
            root_path: root_path.to_string_lossy().to_string(),
            files_found: 0,
            tracks_indexed: 0,
            releases_indexed: 0,
            errors: 0,
            elapsed_ms: started.elapsed().as_millis() as u64,
        });
    }

    let audio_files: Vec<PathBuf> = WalkDir::new(root_path)
        .follow_links(true)
        .into_iter()
        .filter_entry(|e| !is_path_ignored(e.path(), &ignored_paths))
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| e.into_path())
        .filter(|p| {
            p.extension()
                .and_then(|s| s.to_str())
                .map(|ext| SUPPORTED_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
                .unwrap_or(false)
        })
        .collect();

    let files_found = audio_files.len();

    let results: Vec<Result<ScannedFile, ()>> = audio_files
        .par_iter()
        .map(|path| scan_single_file(path, root_path).map_err(|_| ()))
        .collect();

    let mut errors = 0usize;
    let mut releases_map: HashMap<String, (ReleaseBackupRow, Option<Vec<u8>>, PathBuf)> =
        HashMap::new();
    let mut tracks: Vec<TrackBackupRow> = Vec::with_capacity(files_found);

    for res in results {
        match res {
            Ok(item) => {
                releases_map
                    .entry(item.release_id.clone())
                    .and_modify(|entry| {
                        if entry.0.year.is_none() {
                            entry.0.year = item.year;
                        }
                        if entry.1.is_none() && item.cover_bytes.is_some() {
                            entry.1 = item.cover_bytes.clone();
                        }
                    })
                    .or_insert_with(|| {
                        (
                            ReleaseBackupRow {
                                id: item.release_id,
                                title: item.release_title,
                                artist: item.release_artist,
                                edition: None,
                                year: item.year,
                                media_type: "cd".to_string(),
                                parent_boxset_id: None,
                                shelf_id: None,
                                sort_order: 0,
                                custom_extras_json: None,
                                cover_path: None,
                                rating: 0,
                            },
                            item.cover_bytes,
                            item.dir,
                        )
                    });
                tracks.push(item.track);
            }
            Err(_) => {
                errors += 1;
            }
        }
    }

    let mut releases: Vec<ReleaseBackupRow> = releases_map
        .into_par_iter()
        .map(|(release_id, (mut row, cover_bytes, dir))| {
            let cached = cache_cover_art(&release_id, cover_bytes.as_deref(), &dir, cover_cache_dir);
            row.cover_path = cached;
            row
        })
        .collect();

    releases.sort_by(|a, b| a.artist.cmp(&b.artist).then(a.title.cmp(&b.title)));

    let tracks_indexed = tracks.len();
    let releases_indexed = releases.len();

    db.upsert_scanned_batch(&releases, &tracks)?;

    Ok(ScanReport {
        root_path: root_path.to_string_lossy().to_string(),
        files_found,
        tracks_indexed,
        releases_indexed,
        errors,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

fn scan_single_file(path: &Path, root_path: &Path) -> Result<ScannedFile, Box<dyn std::error::Error + Send + Sync>> {
    let parse_opts = ParseOptions::new().read_cover_art(true).read_properties(true);
    let tagged_file = Probe::open(path)?.options(parse_opts).read()?;

    let properties = tagged_file.properties();
    let duration_ms = {
        let ms = properties.duration().as_millis();
        if ms > 0 { Some(ms as i64) } else { None }
    };
    let bitrate_kbps = properties.audio_bitrate().map(|b| b as i32);

    let tag = tagged_file.primary_tag().or_else(|| tagged_file.first_tag());

    let (fallback_artist, fallback_album, fallback_title) = infer_from_path(path, root_path);

    let title = tag
        .and_then(|t| t.title().map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback_title);

    let artist = tag
        .and_then(|t| t.artist().map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| fallback_artist.clone());

    let album_artist = tag
        .and_then(|t| t.get_string(&ItemKey::AlbumArtist).map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| artist.clone());

    let album = tag
        .and_then(|t| t.album().map(|s| s.to_string()))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fallback_album);

    let year = tag.and_then(|t| t.year().map(|y| y as i32));
    let track_number = tag.and_then(|t| t.track().map(|n| n as i32));
    let disc_number = tag.and_then(|t| t.disk().map(|n| n as i32)).unwrap_or(1);

    let replaygain_track = tag
        .and_then(|t| t.get_string(&ItemKey::ReplayGainTrackGain))
        .and_then(parse_replaygain_db);
    let replaygain_album = tag
        .and_then(|t| t.get_string(&ItemKey::ReplayGainAlbumGain))
        .and_then(parse_replaygain_db);

    let cover_bytes = tag
        .and_then(|t| t.pictures().first())
        .map(|p| p.data().to_vec());

    let format = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    let file_path_str = path.to_string_lossy().to_string();
    let release_id = short_hash(&format!(
        "{}::{}",
        album_artist.to_ascii_lowercase(),
        album.to_ascii_lowercase()
    ));
    let track_id = short_hash(&file_path_str);

    Ok(ScannedFile {
        track: TrackBackupRow {
            id: track_id,
            release_id: release_id.clone(),
            file_path: file_path_str,
            disc_number,
            track_number,
            title,
            artist: Some(artist),
            duration_ms,
            format,
            bitrate_kbps,
            replaygain_track,
            replaygain_album,
            rating: 0,
        },
        release_id,
        release_title: album,
        release_artist: album_artist,
        year,
        cover_bytes,
        dir: path.parent().map(Path::to_path_buf).unwrap_or_default(),
    })
}

fn infer_from_path(path: &Path, root_path: &Path) -> (String, String, String) {
    let rel = path.strip_prefix(root_path).unwrap_or(path);
    let components: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();

    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Unknown Track".to_string());

    match components.len() {
        n if n >= 3 => (
            components[n - 3].clone(),
            components[n - 2].clone(),
            stem,
        ),
        2 => ("Unknown Artist".to_string(), components[0].clone(), stem),
        _ => ("Unknown Artist".to_string(), "Unknown Album".to_string(), stem),
    }
}

fn parse_replaygain_db(raw: &str) -> Option<f64> {
    let cleaned = raw.trim().trim_end_matches("dB").trim_end_matches("db").trim();
    cleaned.parse::<f64>().ok()
}

fn cache_cover_art(
    release_id: &str,
    embedded: Option<&[u8]>,
    dir: &Path,
    cache_dir: &Path,
) -> Option<String> {
    let out_path = cache_dir.join(format!("{release_id}.jpg"));
    if out_path.exists() {
        return Some(out_path.to_string_lossy().to_string());
    }

    let raw_bytes = embedded.map(|b| b.to_vec()).or_else(|| {
        for name in FOLDER_COVER_NAMES {
            let candidate = dir.join(name);
            if candidate.exists() {
                if let Ok(bytes) = std::fs::read(&candidate) {
                    return Some(bytes);
                }
            }
        }
        None
    })?;

    let img = image::load_from_memory(&raw_bytes).ok()?;
    let thumb = img.resize(512, 512, FilterType::Triangle);
    thumb.save_with_format(&out_path, image::ImageFormat::Jpeg).ok()?;
    Some(out_path.to_string_lossy().to_string())
}

pub fn short_hash(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    hex::encode(&digest[..12])
}
