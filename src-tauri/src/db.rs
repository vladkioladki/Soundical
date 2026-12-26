use crate::error::AppResult;
use crate::models::{
    LibraryBackup, PlacedSticker, Release, ReleaseBackupRow, ReleaseDetail, ReleaseFilter,
    ReleaseSticker, Shelf, Sticker, Track, TrackBackupRow,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.init_schema()?;
        Ok(db)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS releases (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                edition TEXT,
                year INTEGER,
                media_type TEXT NOT NULL DEFAULT 'cd',
                parent_boxset_id TEXT,
                shelf_id TEXT,
                sort_order INTEGER DEFAULT 0,
                custom_extras_json TEXT,
                cover_path TEXT,
                rating INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY,
                release_id TEXT NOT NULL,
                file_path TEXT UNIQUE NOT NULL,
                disc_number INTEGER DEFAULT 1,
                track_number INTEGER,
                title TEXT NOT NULL,
                artist TEXT,
                duration_ms INTEGER,
                format TEXT,
                bitrate_kbps INTEGER,
                replaygain_track REAL,
                replaygain_album REAL,
                rating INTEGER DEFAULT 0,
                FOREIGN KEY (release_id) REFERENCES releases(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS shelves (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                sort_order INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS stickers (
                id TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                color_hex TEXT NOT NULL,
                style TEXT
            );

            CREATE TABLE IF NOT EXISTS release_stickers (
                release_id TEXT NOT NULL,
                sticker_id TEXT NOT NULL,
                pos_x REAL DEFAULT 0.75,
                pos_y REAL DEFAULT 0.15,
                rotation_deg REAL DEFAULT -8.0,
                PRIMARY KEY (release_id, sticker_id),
                FOREIGN KEY (release_id) REFERENCES releases(id) ON DELETE CASCADE,
                FOREIGN KEY (sticker_id) REFERENCES stickers(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_tracks_release ON tracks(release_id);
            CREATE INDEX IF NOT EXISTS idx_releases_artist_title ON releases(artist, title);
            "#,
        )?;

        // Seed starter stickers once if empty so the 3D sticker tray is immediately useful.
        let sticker_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM stickers", [], |r| r.get(0))?;
        if sticker_count == 0 {
            let defaults = [
                ("stk-favorites", "Favorites", "#eb5e28", "round"),
                ("stk-mono", "Mono", "#2a9d8f", "hype"),
                ("stk-90s", "90s", "#e9c46a", "tape"),
                ("stk-roadtrip", "Roadtrip", "#457b9d", "tape"),
                ("stk-hires", "Hi-Res", "#9b5de5", "round"),
                ("stk-late-night", "Late Night", "#e76f51", "hype"),
            ];
            for (id, label, color, style) in defaults {
                conn.execute(
                    "INSERT OR IGNORE INTO stickers (id, label, color_hex, style) VALUES (?1, ?2, ?3, ?4)",
                    params![id, label, color, style],
                )?;
            }
        }

        // Remove previously auto-seeded starter playlists if empty so users only see playlists they create.
        let cleaned_shelves: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'default_shelves_cleaned_v1'",
                [],
                |r| r.get(0),
            )
            .ok();
        if cleaned_shelves.is_none() {
            for id in ["shelf-heavy-rotation", "shelf-weekend", "shelf-archive"] {
                let used: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM releases WHERE shelf_id = ?1",
                    params![id],
                    |r| r.get(0),
                )?;
                if used == 0 {
                    conn.execute("DELETE FROM shelves WHERE id = ?1", params![id])?;
                }
            }
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('default_shelves_cleaned_v1', '1')",
                [],
            )?;
        }

        Ok(())
    }

    pub fn upsert_scanned_batch(
        &self,
        releases: &[ReleaseBackupRow],
        tracks: &[TrackBackupRow],
    ) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        {
            let mut stmt_release = tx.prepare(
                r#"
                INSERT INTO releases (
                    id, title, artist, edition, year, media_type,
                    parent_boxset_id, shelf_id, sort_order, custom_extras_json, cover_path, rating
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    artist = excluded.artist,
                    year = COALESCE(excluded.year, releases.year),
                    cover_path = COALESCE(excluded.cover_path, releases.cover_path)
                "#,
            )?;
            for r in releases {
                stmt_release.execute(params![
                    r.id,
                    r.title,
                    r.artist,
                    r.edition,
                    r.year,
                    r.media_type,
                    r.parent_boxset_id,
                    r.shelf_id,
                    r.sort_order,
                    r.custom_extras_json,
                    r.cover_path,
                    r.rating
                ])?;
            }
        }

        {
            let mut stmt_track = tx.prepare(
                r#"
                INSERT INTO tracks (
                    id, release_id, file_path, disc_number, track_number,
                    title, artist, duration_ms, format, bitrate_kbps,
                    replaygain_track, replaygain_album, rating
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                ON CONFLICT(file_path) DO UPDATE SET
                    release_id = excluded.release_id,
                    disc_number = excluded.disc_number,
                    track_number = excluded.track_number,
                    title = excluded.title,
                    artist = excluded.artist,
                    duration_ms = excluded.duration_ms,
                    format = excluded.format,
                    bitrate_kbps = excluded.bitrate_kbps,
                    replaygain_track = COALESCE(excluded.replaygain_track, tracks.replaygain_track),
                    replaygain_album = COALESCE(excluded.replaygain_album, tracks.replaygain_album)
                "#,
            )?;
            for t in tracks {
                stmt_track.execute(params![
                    t.id,
                    t.release_id,
                    t.file_path,
                    t.disc_number,
                    t.track_number,
                    t.title,
                    t.artist,
                    t.duration_ms,
                    t.format,
                    t.bitrate_kbps,
                    t.replaygain_track,
                    t.replaygain_album,
                    t.rating
                ])?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    fn load_stickers_by_release(conn: &Connection) -> AppResult<HashMap<String, Vec<PlacedSticker>>> {
        let mut stmt = conn.prepare(
            r#"
            SELECT rs.release_id, s.id, s.label, s.color_hex, s.style,
                   rs.pos_x, rs.pos_y, rs.rotation_deg
            FROM release_stickers rs
            INNER JOIN stickers s ON s.id = rs.sticker_id
            ORDER BY s.label COLLATE NOCASE
            "#,
        )?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                PlacedSticker {
                    sticker_id: row.get(1)?,
                    label: row.get(2)?,
                    color_hex: row.get(3)?,
                    style: row.get(4)?,
                    pos_x: row.get(5)?,
                    pos_y: row.get(6)?,
                    rotation_deg: row.get(7)?,
                },
            ))
        })?;

        let mut map: HashMap<String, Vec<PlacedSticker>> = HashMap::new();
        for item in rows {
            let (release_id, placed) = item?;
            map.entry(release_id).or_default().push(placed);
        }
        Ok(map)
    }

    pub fn list_releases(&self, search: Option<&str>) -> AppResult<Vec<Release>> {
        self.list_releases_filtered(&ReleaseFilter {
            search: search.map(str::to_string),
            ..Default::default()
        })
    }

    pub fn list_releases_filtered(&self, filter: &ReleaseFilter) -> AppResult<Vec<Release>> {
        let conn = self.conn.lock().unwrap();
        let search_pattern = filter
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{s}%"));
        let media_type = filter
            .media_type
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "all")
            .map(str::to_string);
        let shelf_id = filter
            .shelf_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let sticker_id = filter
            .sticker_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let sql = r#"
            SELECT
                r.id, r.title, r.artist, r.edition, r.year, r.media_type,
                r.parent_boxset_id, r.shelf_id, r.sort_order, r.custom_extras_json,
                r.cover_path, r.rating,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(t.duration_ms), 0) AS total_duration_ms
            FROM releases r
            LEFT JOIN tracks t ON t.release_id = r.id
            WHERE (?1 IS NULL OR r.title LIKE ?1 OR r.artist LIKE ?1 OR r.edition LIKE ?1)
              AND (?2 IS NULL OR r.media_type = ?2)
              AND (?3 IS NULL OR r.shelf_id = ?3)
              AND (?4 IS NULL OR EXISTS (
                  SELECT 1 FROM release_stickers rs
                  WHERE rs.release_id = r.id AND rs.sticker_id = ?4
              ))
            GROUP BY r.id
            ORDER BY r.artist COLLATE NOCASE, r.year, r.title COLLATE NOCASE
        "#;

        let mut stickers_map = Self::load_stickers_by_release(&conn)?;
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map(
            params![search_pattern, media_type, shelf_id, sticker_id],
            |row| {
                let id: String = row.get(0)?;
                Ok(Release {
                    id,
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    edition: row.get(3)?,
                    year: row.get(4)?,
                    media_type: row.get(5)?,
                    parent_boxset_id: row.get(6)?,
                    shelf_id: row.get(7)?,
                    sort_order: row.get(8)?,
                    custom_extras_json: row.get(9)?,
                    cover_path: row.get(10)?,
                    rating: row.get(11)?,
                    track_count: row.get::<_, i64>(12)? as usize,
                    total_duration_ms: row.get(13)?,
                    stickers: Vec::new(),
                })
            },
        )?;

        let mut result = Vec::new();
        for r in rows {
            let mut release = r?;
            if let Some(stks) = stickers_map.remove(&release.id) {
                release.stickers = stks;
            }
            result.push(release);
        }
        Ok(result)
    }

    pub fn get_release_detail(&self, release_id: &str) -> AppResult<Option<ReleaseDetail>> {
        let conn = self.conn.lock().unwrap();
        let mut release = conn
            .query_row(
                r#"
                SELECT
                    r.id, r.title, r.artist, r.edition, r.year, r.media_type,
                    r.parent_boxset_id, r.shelf_id, r.sort_order, r.custom_extras_json,
                    r.cover_path, r.rating,
                    COUNT(t.id) AS track_count,
                    COALESCE(SUM(t.duration_ms), 0) AS total_duration_ms
                FROM releases r
                LEFT JOIN tracks t ON t.release_id = r.id
                WHERE r.id = ?1
                GROUP BY r.id
                "#,
                params![release_id],
                |row| {
                    Ok(Release {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        artist: row.get(2)?,
                        edition: row.get(3)?,
                        year: row.get(4)?,
                        media_type: row.get(5)?,
                        parent_boxset_id: row.get(6)?,
                        shelf_id: row.get(7)?,
                        sort_order: row.get(8)?,
                        custom_extras_json: row.get(9)?,
                        cover_path: row.get(10)?,
                        rating: row.get(11)?,
                        track_count: row.get::<_, i64>(12)? as usize,
                        total_duration_ms: row.get(13)?,
                        stickers: Vec::new(),
                    })
                },
            )
            .optional()?;

        let Some(ref mut rel) = release else {
            return Ok(None);
        };

        let mut stmt = conn.prepare(
            r#"
            SELECT id, release_id, file_path, disc_number, track_number,
                   title, artist, duration_ms, format, bitrate_kbps,
                   replaygain_track, replaygain_album, rating
            FROM tracks
            WHERE release_id = ?1
            ORDER BY disc_number, COALESCE(track_number, 9999), title COLLATE NOCASE
            "#,
        )?;
        let tracks = stmt
            .query_map(params![release_id], map_track)?
            .collect::<Result<Vec<_>, _>>()?;

        let mut sticker_stmt = conn.prepare(
            r#"
            SELECT s.id, s.label, s.color_hex, s.style, rs.pos_x, rs.pos_y, rs.rotation_deg
            FROM stickers s
            INNER JOIN release_stickers rs ON rs.sticker_id = s.id
            WHERE rs.release_id = ?1
            ORDER BY s.label COLLATE NOCASE
            "#,
        )?;
        let stickers = sticker_stmt
            .query_map(params![release_id], |row| {
                Ok(PlacedSticker {
                    sticker_id: row.get(0)?,
                    label: row.get(1)?,
                    color_hex: row.get(2)?,
                    style: row.get(3)?,
                    pos_x: row.get(4)?,
                    pos_y: row.get(5)?,
                    rotation_deg: row.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        rel.stickers = stickers.clone();

        let mut child_stmt = conn.prepare(
            r#"
            SELECT
                r.id, r.title, r.artist, r.edition, r.year, r.media_type,
                r.parent_boxset_id, r.shelf_id, r.sort_order, r.custom_extras_json,
                r.cover_path, r.rating,
                COUNT(t.id) AS track_count,
                COALESCE(SUM(t.duration_ms), 0) AS total_duration_ms
            FROM releases r
            LEFT JOIN tracks t ON t.release_id = r.id
            WHERE r.parent_boxset_id = ?1
            GROUP BY r.id
            ORDER BY r.year, r.title COLLATE NOCASE
            "#,
        )?;
        let child_releases = child_stmt
            .query_map(params![release_id], |row| {
                Ok(Release {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    edition: row.get(3)?,
                    year: row.get(4)?,
                    media_type: row.get(5)?,
                    parent_boxset_id: row.get(6)?,
                    shelf_id: row.get(7)?,
                    sort_order: row.get(8)?,
                    custom_extras_json: row.get(9)?,
                    cover_path: row.get(10)?,
                    rating: row.get(11)?,
                    track_count: row.get::<_, i64>(12)? as usize,
                    total_duration_ms: row.get(13)?,
                    stickers: Vec::new(),
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(Some(ReleaseDetail {
            release: rel.clone(),
            tracks,
            stickers,
            child_releases,
        }))
    }

    pub fn list_all_tracks(&self, search: Option<&str>) -> AppResult<Vec<Track>> {
        let conn = self.conn.lock().unwrap();
        let trimmed = search.map(str::trim).filter(|s| !s.is_empty());
        if let Some(q) = trimmed {
            let pattern = format!("%{}%", q.to_lowercase());
            let mut stmt = conn.prepare(
                r#"
                SELECT t.id, t.release_id, t.file_path, t.disc_number, t.track_number,
                       t.title, t.artist, t.duration_ms, t.format, t.bitrate_kbps,
                       t.replaygain_track, t.replaygain_album, t.rating
                FROM tracks t
                LEFT JOIN releases r ON r.id = t.release_id
                WHERE LOWER(t.title) LIKE ?1
                   OR LOWER(COALESCE(t.artist, '')) LIKE ?1
                   OR LOWER(COALESCE(r.title, '')) LIKE ?1
                   OR LOWER(COALESCE(r.artist, '')) LIKE ?1
                ORDER BY t.release_id, t.disc_number, COALESCE(t.track_number, 9999), t.title COLLATE NOCASE
                "#,
            )?;
            let rows = stmt
                .query_map(params![pattern], map_track)?
                .collect::<Result<Vec<_>, _>>()?;
            return Ok(rows);
        }

        let mut stmt = conn.prepare(
            r#"
            SELECT t.id, t.release_id, t.file_path, t.disc_number, t.track_number,
                   t.title, t.artist, t.duration_ms, t.format, t.bitrate_kbps,
                   t.replaygain_track, t.replaygain_album, t.rating
            FROM tracks t
            ORDER BY t.release_id, t.disc_number, COALESCE(t.track_number, 9999), t.title COLLATE NOCASE
            "#,
        )?;
        let rows = stmt
            .query_map([], map_track)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn get_tracks_by_ids(&self, ids: &[String]) -> AppResult<Vec<Track>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let conn = self.conn.lock().unwrap();
        let placeholders = ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let sql = format!(
            r#"
            SELECT id, release_id, file_path, disc_number, track_number,
                   title, artist, duration_ms, format, bitrate_kbps,
                   replaygain_track, replaygain_album, rating
            FROM tracks
            WHERE id IN ({placeholders})
            "#
        );
        let mut stmt = conn.prepare(&sql)?;
        let param_refs: Vec<&dyn rusqlite::ToSql> =
            ids.iter().map(|id| id as &dyn rusqlite::ToSql).collect();
        let found = stmt
            .query_map(param_refs.as_slice(), map_track)?
            .collect::<Result<Vec<_>, _>>()?;
        let mut by_id: HashMap<String, Track> = found.into_iter().map(|t| (t.id.clone(), t)).collect();
        Ok(ids.iter().filter_map(|id| by_id.remove(id)).collect())
    }

    pub fn set_release_rating(&self, release_id: &str, rating: i32) -> AppResult<()> {
        let clamped = rating.clamp(0, 5);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET rating = ?1 WHERE id = ?2",
            params![clamped, release_id],
        )?;
        Ok(())
    }

    pub fn set_track_rating(&self, track_id: &str, rating: i32) -> AppResult<()> {
        let clamped = rating.clamp(0, 5);
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE tracks SET rating = ?1 WHERE id = ?2",
            params![clamped, track_id],
        )?;
        Ok(())
    }

    pub fn update_track_file_after_convert(
        &self,
        track_id: &str,
        new_path: &str,
        new_format: &str,
        new_bitrate_kbps: i32,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE tracks SET file_path = ?1, format = ?2, bitrate_kbps = ?3 WHERE id = ?4",
            params![new_path, new_format, new_bitrate_kbps, track_id],
        )?;
        Ok(())
    }

    pub fn update_track_tags(
        &self,
        track_id: &str,
        title: Option<&str>,
        artist: Option<&str>,
        track_number: Option<i32>,
        disc_number: Option<i32>,
    ) -> AppResult<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let file_path: Option<String> = conn
            .query_row(
                "SELECT file_path FROM tracks WHERE id = ?1",
                params![track_id],
                |r| r.get(0),
            )
            .optional()?;
        if file_path.is_some() {
            conn.execute(
                r#"
                UPDATE tracks SET
                    title = COALESCE(?1, title),
                    artist = COALESCE(?2, artist),
                    track_number = COALESCE(?3, track_number),
                    disc_number = COALESCE(?4, disc_number)
                WHERE id = ?5
                "#,
                params![title, artist, track_number, disc_number, track_id],
            )?;
        }
        Ok(file_path)
    }

    pub fn update_release_cover_path(&self, release_id: &str, cover_path: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET cover_path = ?1 WHERE id = ?2",
            params![cover_path, release_id],
        )?;
        Ok(())
    }

    pub fn update_release_media_type(&self, release_id: &str, media_type: &str) -> AppResult<()> {
        let normalized = match media_type {
            "cd" | "vinyl" | "cassette" | "boxset" => media_type,
            _ => "cd",
        };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET media_type = ?1 WHERE id = ?2",
            params![normalized, release_id],
        )?;
        Ok(())
    }

    pub fn update_release_shelf(&self, release_id: &str, shelf_id: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET shelf_id = ?1 WHERE id = ?2",
            params![shelf_id, release_id],
        )?;
        Ok(())
    }

    pub fn update_release_edition(&self, release_id: &str, edition: Option<&str>) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET edition = ?1 WHERE id = ?2",
            params![edition, release_id],
        )?;
        Ok(())
    }

    pub fn update_release_metadata(
        &self,
        release_id: &str,
        title: Option<&str>,
        artist: Option<&str>,
        year: Option<i32>,
        edition: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        if let Some(t) = title {
            conn.execute(
                "UPDATE releases SET title = ?1 WHERE id = ?2",
                params![t, release_id],
            )?;
        }
        if let Some(a) = artist {
            conn.execute(
                "UPDATE releases SET artist = ?1 WHERE id = ?2",
                params![a, release_id],
            )?;
        }
        conn.execute(
            "UPDATE releases SET year = ?1, edition = ?2 WHERE id = ?3",
            params![year, edition, release_id],
        )?;
        Ok(())
    }

    pub fn set_release_parent_boxset(
        &self,
        release_id: &str,
        parent_boxset_id: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET parent_boxset_id = ?1 WHERE id = ?2",
            params![parent_boxset_id, release_id],
        )?;
        Ok(())
    }

    pub fn create_boxset(
        &self,
        id: &str,
        title: &str,
        artist: &str,
        year: Option<i32>,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            r#"
            INSERT INTO releases (id, title, artist, edition, year, media_type)
            VALUES (?1, ?2, ?3, 'Box Set', ?4, 'boxset')
            "#,
            params![id, title, artist, year],
        )?;
        Ok(())
    }

    pub fn update_release_extras(
        &self,
        release_id: &str,
        custom_extras_json: Option<&str>,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET custom_extras_json = ?1 WHERE id = ?2",
            params![custom_extras_json, release_id],
        )?;
        Ok(())
    }

    pub fn list_shelves(&self) -> AppResult<Vec<Shelf>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT id, name, sort_order FROM shelves ORDER BY sort_order, name COLLATE NOCASE")?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Shelf {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    sort_order: r.get(2)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_shelf(&self, id: &str, name: &str) -> AppResult<Shelf> {
        let conn = self.conn.lock().unwrap();
        let max_order: i32 = conn
            .query_row("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM shelves", [], |r| r.get(0))
            .unwrap_or(0);
        conn.execute(
            "INSERT INTO shelves (id, name, sort_order) VALUES (?1, ?2, ?3)",
            params![id, name, max_order],
        )?;
        Ok(Shelf {
            id: id.to_string(),
            name: name.to_string(),
            sort_order: max_order,
        })
    }

    pub fn delete_shelf(&self, shelf_id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE releases SET shelf_id = NULL WHERE shelf_id = ?1",
            params![shelf_id],
        )?;
        conn.execute("DELETE FROM shelves WHERE id = ?1", params![shelf_id])?;
        Ok(())
    }

    pub fn list_stickers(&self) -> AppResult<Vec<Sticker>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, label, color_hex, style FROM stickers ORDER BY label COLLATE NOCASE",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Sticker {
                    id: r.get(0)?,
                    label: r.get(1)?,
                    color_hex: r.get(2)?,
                    style: r.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn create_sticker(
        &self,
        id: &str,
        label: &str,
        color_hex: &str,
        style: Option<&str>,
    ) -> AppResult<Sticker> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO stickers (id, label, color_hex, style) VALUES (?1, ?2, ?3, ?4)",
            params![id, label, color_hex, style.unwrap_or("round")],
        )?;
        Ok(Sticker {
            id: id.to_string(),
            label: label.to_string(),
            color_hex: color_hex.to_string(),
            style: Some(style.unwrap_or("round").to_string()),
        })
    }

    pub fn delete_sticker(&self, sticker_id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM stickers WHERE id = ?1", params![sticker_id])?;
        Ok(())
    }

    pub fn attach_release_sticker(
        &self,
        release_id: &str,
        sticker_id: &str,
        pos_x: f64,
        pos_y: f64,
        rotation_deg: f64,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            r#"
            INSERT INTO release_stickers (release_id, sticker_id, pos_x, pos_y, rotation_deg)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(release_id, sticker_id) DO UPDATE SET
                pos_x = excluded.pos_x,
                pos_y = excluded.pos_y,
                rotation_deg = excluded.rotation_deg
            "#,
            params![
                release_id,
                sticker_id,
                pos_x.clamp(0.05, 0.95),
                pos_y.clamp(0.05, 0.95),
                rotation_deg.clamp(-45.0, 45.0)
            ],
        )?;
        Ok(())
    }

    pub fn remove_release_sticker(&self, release_id: &str, sticker_id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM release_stickers WHERE release_id = ?1 AND sticker_id = ?2",
            params![release_id, sticker_id],
        )?;
        Ok(())
    }

    pub fn export_backup(&self) -> AppResult<LibraryBackup> {
        let conn = self.conn.lock().unwrap();

        let mut stmt = conn.prepare(
            r#"
            SELECT id, title, artist, edition, year, media_type,
                   parent_boxset_id, shelf_id, sort_order, custom_extras_json, cover_path, rating
            FROM releases
            ORDER BY artist, title
            "#,
        )?;
        let releases = stmt
            .query_map([], |row| {
                Ok(ReleaseBackupRow {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    artist: row.get(2)?,
                    edition: row.get(3)?,
                    year: row.get(4)?,
                    media_type: row.get(5)?,
                    parent_boxset_id: row.get(6)?,
                    shelf_id: row.get(7)?,
                    sort_order: row.get(8)?,
                    custom_extras_json: row.get(9)?,
                    cover_path: row.get(10)?,
                    rating: row.get(11)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut tstmt = conn.prepare(
            r#"
            SELECT id, release_id, file_path, disc_number, track_number,
                   title, artist, duration_ms, format, bitrate_kbps,
                   replaygain_track, replaygain_album, rating
            FROM tracks
            ORDER BY release_id, disc_number, track_number
            "#,
        )?;
        let tracks = tstmt
            .query_map([], |row| {
                Ok(TrackBackupRow {
                    id: row.get(0)?,
                    release_id: row.get(1)?,
                    file_path: row.get(2)?,
                    disc_number: row.get(3)?,
                    track_number: row.get(4)?,
                    title: row.get(5)?,
                    artist: row.get(6)?,
                    duration_ms: row.get(7)?,
                    format: row.get(8)?,
                    bitrate_kbps: row.get(9)?,
                    replaygain_track: row.get(10)?,
                    replaygain_album: row.get(11)?,
                    rating: row.get(12)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut sstmt = conn.prepare("SELECT id, label, color_hex, style FROM stickers")?;
        let stickers = sstmt
            .query_map([], |row| {
                Ok(Sticker {
                    id: row.get(0)?,
                    label: row.get(1)?,
                    color_hex: row.get(2)?,
                    style: row.get(3)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        let mut rs_stmt = conn.prepare(
            "SELECT release_id, sticker_id, pos_x, pos_y, rotation_deg FROM release_stickers",
        )?;
        let release_stickers = rs_stmt
            .query_map([], |row| {
                Ok(ReleaseSticker {
                    release_id: row.get(0)?,
                    sticker_id: row.get(1)?,
                    pos_x: row.get(2)?,
                    pos_y: row.get(3)?,
                    rotation_deg: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;

        Ok(LibraryBackup {
            version: 1,
            exported_at: Utc::now().to_rfc3339(),
            releases,
            tracks,
            stickers,
            release_stickers,
        })
    }

    pub fn import_backup(&self, backup: &LibraryBackup) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO releases (
                    id, title, artist, edition, year, media_type,
                    parent_boxset_id, shelf_id, sort_order, custom_extras_json, cover_path, rating
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    artist = excluded.artist,
                    edition = excluded.edition,
                    year = excluded.year,
                    media_type = excluded.media_type,
                    parent_boxset_id = excluded.parent_boxset_id,
                    shelf_id = excluded.shelf_id,
                    sort_order = excluded.sort_order,
                    custom_extras_json = excluded.custom_extras_json,
                    cover_path = excluded.cover_path,
                    rating = excluded.rating
                "#,
            )?;
            for r in &backup.releases {
                stmt.execute(params![
                    r.id,
                    r.title,
                    r.artist,
                    r.edition,
                    r.year,
                    r.media_type,
                    r.parent_boxset_id,
                    r.shelf_id,
                    r.sort_order,
                    r.custom_extras_json,
                    r.cover_path,
                    r.rating
                ])?;
            }
        }

        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO tracks (
                    id, release_id, file_path, disc_number, track_number,
                    title, artist, duration_ms, format, bitrate_kbps,
                    replaygain_track, replaygain_album, rating
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                ON CONFLICT(file_path) DO UPDATE SET
                    release_id = excluded.release_id,
                    disc_number = excluded.disc_number,
                    track_number = excluded.track_number,
                    title = excluded.title,
                    artist = excluded.artist,
                    duration_ms = excluded.duration_ms,
                    format = excluded.format,
                    bitrate_kbps = excluded.bitrate_kbps,
                    replaygain_track = excluded.replaygain_track,
                    replaygain_album = excluded.replaygain_album,
                    rating = excluded.rating
                "#,
            )?;
            for t in &backup.tracks {
                stmt.execute(params![
                    t.id,
                    t.release_id,
                    t.file_path,
                    t.disc_number,
                    t.track_number,
                    t.title,
                    t.artist,
                    t.duration_ms,
                    t.format,
                    t.bitrate_kbps,
                    t.replaygain_track,
                    t.replaygain_album,
                    t.rating
                ])?;
            }
        }

        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO stickers (id, label, color_hex, style)
                VALUES (?1, ?2, ?3, ?4)
                ON CONFLICT(id) DO UPDATE SET
                    label = excluded.label,
                    color_hex = excluded.color_hex,
                    style = excluded.style
                "#,
            )?;
            for s in &backup.stickers {
                stmt.execute(params![s.id, s.label, s.color_hex, s.style])?;
            }
        }

        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO release_stickers (release_id, sticker_id, pos_x, pos_y, rotation_deg)
                VALUES (?1, ?2, ?3, ?4, ?5)
                ON CONFLICT(release_id, sticker_id) DO UPDATE SET
                    pos_x = excluded.pos_x,
                    pos_y = excluded.pos_y,
                    rotation_deg = excluded.rotation_deg
                "#,
            )?;
            for rs in &backup.release_stickers {
                stmt.execute(params![
                    rs.release_id,
                    rs.sticker_id,
                    rs.pos_x,
                    rs.pos_y,
                    rs.rotation_deg
                ])?;
            }
        }

        tx.commit()?;
        Ok(())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let conn = self.conn.lock().unwrap();
        let val = conn
            .query_row(
                "SELECT value FROM settings WHERE key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?;
        Ok(val)
    }

    pub fn clear_library(&self) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch("DELETE FROM tracks; DELETE FROM releases;")?;
        Ok(())
    }

    pub fn remove_tracks_under_folder(&self, folder: &str) -> AppResult<usize> {
        let normalized = folder.trim().trim_end_matches(['/', '\\']);
        if normalized.is_empty() {
            return Ok(0);
        }
        let prefix_unix = format!("{normalized}/%");
        let prefix_win = format!("{normalized}\\%");
        let conn = self.conn.lock().unwrap();
        let removed = conn.execute(
            "DELETE FROM tracks WHERE file_path = ?1 OR file_path LIKE ?2 OR file_path LIKE ?3",
            params![normalized, prefix_unix, prefix_win],
        )?;
        conn.execute(
            "DELETE FROM releases WHERE parent_boxset_id IS NULL AND id NOT IN (SELECT DISTINCT release_id FROM tracks) AND media_type != 'boxset'",
            [],
        )?;
        Ok(removed)
    }

    pub fn prune_missing_tracks(&self, folder: Option<&str>) -> AppResult<usize> {
        let norm_folder = folder
            .map(|f| f.trim().trim_end_matches(['/', '\\']).to_string())
            .filter(|f| !f.is_empty());
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id, file_path FROM tracks")?;
        let rows: Vec<(String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut removed = 0usize;
        for (id, path) in rows {
            if path.starts_with("http://") || path.starts_with("https://") || path.starts_with("ytm://") {
                continue;
            }
            if let Some(ref base) = norm_folder {
                let inside = path == *base
                    || path.starts_with(&format!("{base}/"))
                    || path.starts_with(&format!("{base}\\"));
                if !inside {
                    continue;
                }
            }
            if !Path::new(&path).exists() {
                removed += conn.execute("DELETE FROM tracks WHERE id = ?1", params![id])?;
            }
        }
        if removed > 0 {
            conn.execute(
                "DELETE FROM releases WHERE parent_boxset_id IS NULL AND id NOT IN (SELECT DISTINCT release_id FROM tracks) AND media_type != 'boxset'",
                [],
            )?;
        }
        Ok(removed)
    }

    pub fn delete_releases(&self, release_ids: &[String]) -> AppResult<usize> {
        if release_ids.is_empty() {
            return Ok(0);
        }
        let conn = self.conn.lock().unwrap();
        let mut deleted = 0usize;
        for id in release_ids {
            conn.execute("DELETE FROM tracks WHERE release_id = ?1", params![id])?;
            conn.execute("DELETE FROM release_stickers WHERE release_id = ?1", params![id])?;
            deleted += conn.execute("DELETE FROM releases WHERE id = ?1", params![id])?;
        }
        Ok(deleted)
    }

    pub fn merge_artists(&self, source_artists: &[String], target_artist: &str) -> AppResult<usize> {
        let target = target_artist.trim();
        if target.is_empty() || source_artists.is_empty() {
            return Ok(0);
        }
        let conn = self.conn.lock().unwrap();
        let mut updated = 0usize;
        for src in source_artists {
            let s = src.trim();
            if s.is_empty() || s == target {
                continue;
            }
            updated += conn.execute(
                "UPDATE releases SET artist = ?1 WHERE artist = ?2",
                params![target, s],
            )?;
            conn.execute(
                "UPDATE tracks SET artist = ?1 WHERE artist = ?2",
                params![target, s],
            )?;
        }
        Ok(updated)
    }

    pub fn bulk_set_releases_artist(&self, release_ids: &[String], artist: &str) -> AppResult<usize> {
        let target = artist.trim();
        if target.is_empty() || release_ids.is_empty() {
            return Ok(0);
        }
        let conn = self.conn.lock().unwrap();
        let mut updated = 0usize;
        for id in release_ids {
            updated += conn.execute(
                "UPDATE releases SET artist = ?1 WHERE id = ?2",
                params![target, id],
            )?;
            conn.execute(
                "UPDATE tracks SET artist = ?1 WHERE release_id = ?2",
                params![target, id],
            )?;
        }
        Ok(updated)
    }

    pub fn import_ytmusic_release(
        &self,
        title: &str,
        artist: &str,
        cover_url: Option<&str>,
        year: Option<i32>,
        media_type: &str,
        tracks: &[(String, String, String, Option<i64>)],
    ) -> AppResult<String> {
        let clean_title = title.trim();
        let clean_artist = if artist.trim().is_empty() { "YouTube Music" } else { artist.trim() };
        let rel_id = {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            clean_title.hash(&mut h);
            clean_artist.hash(&mut h);
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
                .hash(&mut h);
            format!("ytm-col-{:012x}", h.finish() & 0xffff_ffff_ffff)
        };
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            r#"
            INSERT INTO releases (
                id, title, artist, edition, year, media_type,
                parent_boxset_id, shelf_id, sort_order, custom_extras_json, cover_path, rating
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, NULL, 0, NULL, ?7, 0)
            "#,
            params![rel_id, clean_title, clean_artist, "YT Music", year, media_type, cover_url],
        )?;
        for (idx, (vid, tr_title, tr_artist, dur_ms)) in tracks.iter().enumerate() {
            let tr_id = format!("{rel_id}-t{:03}", idx + 1);
            let fp = format!("ytm://{vid}");
            tx.execute(
                r#"
                INSERT INTO tracks (
                    id, release_id, file_path, disc_number, track_number,
                    title, artist, duration_ms, format, bitrate_kbps,
                    replaygain_track, replaygain_album, rating
                ) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6, ?7, 'ytmusic', 160, NULL, NULL, 0)
                "#,
                params![tr_id, rel_id, fp, (idx + 1) as i32, tr_title, tr_artist, dur_ms],
            )?;
        }
        tx.commit()?;
        Ok(rel_id)
    }
}

fn map_track(row: &rusqlite::Row<'_>) -> rusqlite::Result<Track> {
    Ok(Track {
        id: row.get(0)?,
        release_id: row.get(1)?,
        file_path: row.get(2)?,
        disc_number: row.get(3)?,
        track_number: row.get(4)?,
        title: row.get(5)?,
        artist: row.get(6)?,
        duration_ms: row.get(7)?,
        format: row.get(8)?,
        bitrate_kbps: row.get(9)?,
        replaygain_track: row.get(10)?,
        replaygain_album: row.get(11)?,
        rating: row.get(12)?,
    })
}
