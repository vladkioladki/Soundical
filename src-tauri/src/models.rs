use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub edition: Option<String>,
    pub year: Option<i32>,
    pub media_type: String,
    pub parent_boxset_id: Option<String>,
    pub shelf_id: Option<String>,
    pub sort_order: i32,
    pub custom_extras_json: Option<String>,
    pub cover_path: Option<String>,
    pub rating: i32,
    pub track_count: usize,
    pub total_duration_ms: i64,
    #[serde(default)]
    pub stickers: Vec<PlacedSticker>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Track {
    pub id: String,
    pub release_id: String,
    pub file_path: String,
    pub disc_number: i32,
    pub track_number: Option<i32>,
    pub title: String,
    pub artist: Option<String>,
    pub duration_ms: Option<i64>,
    pub format: Option<String>,
    pub bitrate_kbps: Option<i32>,
    pub replaygain_track: Option<f64>,
    pub replaygain_album: Option<f64>,
    pub rating: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sticker {
    pub id: String,
    pub label: String,
    pub color_hex: String,
    pub style: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlacedSticker {
    pub sticker_id: String,
    pub label: String,
    pub color_hex: String,
    pub style: Option<String>,
    pub pos_x: f64,
    pub pos_y: f64,
    pub rotation_deg: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseSticker {
    pub release_id: String,
    pub sticker_id: String,
    pub pos_x: f64,
    pub pos_y: f64,
    pub rotation_deg: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Shelf {
    pub id: String,
    pub name: String,
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ReleaseFilter {
    pub search: Option<String>,
    pub media_type: Option<String>,
    pub shelf_id: Option<String>,
    pub sticker_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseDetail {
    pub release: Release,
    pub tracks: Vec<Track>,
    pub stickers: Vec<PlacedSticker>,
    pub child_releases: Vec<Release>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanReport {
    pub root_path: String,
    pub files_found: usize,
    pub tracks_indexed: usize,
    pub releases_indexed: usize,
    pub errors: usize,
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryBackup {
    pub version: u32,
    pub exported_at: String,
    pub releases: Vec<ReleaseBackupRow>,
    pub tracks: Vec<TrackBackupRow>,
    pub stickers: Vec<Sticker>,
    pub release_stickers: Vec<ReleaseSticker>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReleaseBackupRow {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub edition: Option<String>,
    pub year: Option<i32>,
    pub media_type: String,
    pub parent_boxset_id: Option<String>,
    pub shelf_id: Option<String>,
    pub sort_order: i32,
    pub custom_extras_json: Option<String>,
    pub cover_path: Option<String>,
    pub rating: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackBackupRow {
    pub id: String,
    pub release_id: String,
    pub file_path: String,
    pub disc_number: i32,
    pub track_number: Option<i32>,
    pub title: String,
    pub artist: Option<String>,
    pub duration_ms: Option<i64>,
    pub format: Option<String>,
    pub bitrate_kbps: Option<i32>,
    pub replaygain_track: Option<f64>,
    pub replaygain_album: Option<f64>,
    pub rating: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackState {
    pub status: String, // "stopped" | "playing" | "paused"
    pub current_track: Option<Track>,
    pub next_track: Option<Track>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub volume: f32,
    pub speed: f32,
    pub gapless: bool,
    pub queue_index: usize,
    pub queue_len: usize,
    pub audio_backend: String,
    pub error: Option<String>,
    #[serde(default)]
    pub shuffle: bool,
    #[serde(default)]
    pub repeat_mode: String,
    #[serde(default)]
    pub queue: Vec<Track>,
}

/// Lightweight playback progress snapshot used for low-CPU polling without cloning `queue`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaybackTick {
    pub status: String,
    pub current_track_id: Option<String>,
    pub position_ms: u64,
    pub duration_ms: u64,
    pub queue_index: usize,
    pub queue_len: usize,
    pub queue_version: u64,
    pub volume: f32,
    pub speed: f32,
    pub shuffle: bool,
    pub repeat_mode: String,
    pub error: Option<String>,
}
