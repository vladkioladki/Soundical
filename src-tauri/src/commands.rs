use crate::audio::dsp::DspConfig;
use crate::audio::AudioEngine;
use crate::converter::{convert_tracks, ConversionOptions, ConversionReport};
use crate::db::Database;
use crate::error::AppResult;
use crate::lyrics::{fetch_online_lyrics_multi, load_local_lrc, load_lrc_file, LyricsResult};
use crate::models::{
    LibraryBackup, PlaybackState, PlaybackTick, Release, ReleaseDetail, ReleaseFilter, ScanReport,
    Shelf, Sticker,
};
use crate::scanner::{scan_library, short_hash};
use crate::scraper::{
    cleanup_old_release_images, download_cover_to_cache, search_all, search_deezer, search_discogs,
    search_itunes, search_musicbrainz, ScrapedRelease,
};
use base64::Engine as _;
use crate::tagger::{
    apply_tag_patches, preview_auto_number, preview_filename_to_tags, preview_find_replace,
    ApplyTagsReport, TagDiffRow, TagPatch,
};
use chrono::Utc;
use std::path::PathBuf;
use tauri::{Emitter, Manager, State};

pub const YTM_COOKIE_SETTING_KEY: &str = "ytm_cookie_header";
pub const YTM_PAGE_ID_SETTING_KEY: &str = "ytm_page_id";

pub struct AppState {
    pub db: Database,
    pub audio: AudioEngine,
    pub cover_cache_dir: PathBuf,
    pub media_controls: crate::media_controls::OsMediaControls,
    pub app_handle: tauri::AppHandle,
}

pub fn ytm_cookies_file_path(cover_cache_dir: &std::path::Path) -> PathBuf {
    cover_cache_dir.join("ytm_cookies.txt")
}

pub fn load_stored_ytm_cookie(db: &Database) -> Option<String> {
    db.get_setting(YTM_COOKIE_SETTING_KEY)
        .ok()
        .flatten()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn sync_os_media(state: &AppState, playback: &PlaybackState) {
    let mut album_title: Option<String> = None;
    let mut cover_url: Option<String> = None;
    if let Some(ref tr) = playback.current_track {
        if !tr.release_id.starts_with("ytm-rel-") {
            if let Ok(Some(det)) = state.db.get_release_detail(&tr.release_id) {
                album_title = Some(det.release.title);
                if let Some(p) = det.release.cover_path {
                    cover_url = Some(format!("file://{p}"));
                }
            }
        }
    }
    state
        .media_controls
        .sync(playback, album_title.as_deref(), cover_url.as_deref());
    let _ = state.app_handle.emit("playback-state", playback);
}

fn load_library_folders(db: &Database) -> Vec<String> {
    if let Ok(Some(raw)) = db.get_setting("library_folders") {
        if let Ok(list) = serde_json::from_str::<Vec<String>>(&raw) {
            return list;
        }
    }
    if let Ok(Some(last)) = db.get_setting("last_library_path") {
        let trimmed = last.trim().to_string();
        if !trimmed.is_empty() {
            return vec![trimmed];
        }
    }
    Vec::new()
}

fn save_library_folders(db: &Database, folders: &[String]) -> AppResult<()> {
    let json = serde_json::to_string(folders)?;
    db.set_setting("library_folders", &json)
}

#[tauri::command]
pub async fn scan_folder(state: State<'_, AppState>, path: String) -> AppResult<ScanReport> {
    let db = state.db.clone();
    let cache_dir = state.cover_cache_dir.clone();
    let root = PathBuf::from(&path);
    let _ = db.set_setting("last_library_path", &path);
    let mut folders = load_library_folders(&db);
    if !folders.iter().any(|f| f == &path) {
        folders.push(path.clone());
        let _ = save_library_folders(&db, &folders);
    }
    tauri::async_runtime::spawn_blocking(move || scan_library(&db, &root, &cache_dir))
        .await
        .map_err(|e| crate::error::AppError::Audio(format!("Scan task failed: {e}")))?
}

#[tauri::command]
pub fn list_library_folders(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    Ok(load_library_folders(&state.db))
}

#[tauri::command]
pub async fn add_library_folder(state: State<'_, AppState>, path: String) -> AppResult<ScanReport> {
    scan_folder(state, path).await
}

fn load_ignored_folders(db: &Database) -> Vec<String> {
    if let Ok(Some(raw)) = db.get_setting("ignored_folders") {
        if let Ok(list) = serde_json::from_str::<Vec<String>>(&raw) {
            return list;
        }
    }
    Vec::new()
}

fn save_ignored_folders(db: &Database, folders: &[String]) -> AppResult<()> {
    let json = serde_json::to_string(folders)?;
    db.set_setting("ignored_folders", &json)
}

#[tauri::command]
pub fn list_ignored_folders(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    Ok(load_ignored_folders(&state.db))
}

#[tauri::command]
pub fn add_ignored_folder(state: State<'_, AppState>, path: String) -> AppResult<Vec<String>> {
    let trimmed = path.trim().to_string();
    if trimmed.is_empty() {
        return Ok(load_ignored_folders(&state.db));
    }
    let mut folders = load_ignored_folders(&state.db);
    if !folders.iter().any(|f| f == &trimmed) {
        folders.push(trimmed.clone());
        save_ignored_folders(&state.db, &folders)?;
    }
    let _ = state.db.remove_tracks_under_folder(&trimmed);
    Ok(folders)
}

#[tauri::command]
pub fn list_directory_subdirs(path: String) -> AppResult<Vec<String>> {
    let dir = PathBuf::from(path.trim());
    let mut subdirs = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                    if !name.starts_with('.') {
                        subdirs.push(p.to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    subdirs.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(subdirs)
}

#[tauri::command]
pub fn remove_ignored_folder(state: State<'_, AppState>, path: String) -> AppResult<Vec<String>> {
    let mut folders = load_ignored_folders(&state.db);
    folders.retain(|f| f != &path);
    save_ignored_folders(&state.db, &folders)?;
    Ok(folders)
}

#[tauri::command]
pub fn remove_library_folder(
    state: State<'_, AppState>,
    path: String,
    remove_tracks: Option<bool>,
) -> AppResult<Vec<String>> {
    let mut folders = load_library_folders(&state.db);
    folders.retain(|f| f != &path);
    save_library_folders(&state.db, &folders)?;
    if remove_tracks.unwrap_or(true) {
        let _ = state.db.remove_tracks_under_folder(&path);
    }
    Ok(folders)
}

#[tauri::command]
pub async fn rescan_folder(state: State<'_, AppState>, path: String) -> AppResult<ScanReport> {
    let db = state.db.clone();
    let cache_dir = state.cover_cache_dir.clone();
    let root = PathBuf::from(&path);
    let path_clone = path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _ = db.prune_missing_tracks(Some(&path_clone));
        scan_library(&db, &root, &cache_dir)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("Rescan failed: {e}")))?
}

#[tauri::command]
pub async fn rescan_all_folders(state: State<'_, AppState>) -> AppResult<ScanReport> {
    let db = state.db.clone();
    let cache_dir = state.cover_cache_dir.clone();
    let folders = load_library_folders(&db);
    tauri::async_runtime::spawn_blocking(move || {
        let started = std::time::Instant::now();
        let _ = db.prune_missing_tracks(None);
        let mut total_files = 0usize;
        let mut total_tracks = 0usize;
        let mut total_releases = 0usize;
        let mut total_errors = 0usize;
        for f in &folders {
            let p = PathBuf::from(f);
            if p.exists() {
                match scan_library(&db, &p, &cache_dir) {
                    Ok(rep) => {
                        total_files += rep.files_found;
                        total_tracks += rep.tracks_indexed;
                        total_releases += rep.releases_indexed;
                        total_errors += rep.errors;
                    }
                    Err(_) => total_errors += 1,
                }
            } else {
                total_errors += 1;
            }
        }
        Ok(ScanReport {
            root_path: format!("{} folders", folders.len()),
            files_found: total_files,
            tracks_indexed: total_tracks,
            releases_indexed: total_releases,
            errors: total_errors,
            elapsed_ms: started.elapsed().as_millis() as u64,
        })
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("Rescan all failed: {e}")))?
}

#[tauri::command]
pub fn get_last_library_path(state: State<'_, AppState>) -> AppResult<Option<String>> {
    state.db.get_setting("last_library_path")
}

#[tauri::command]
pub fn get_app_setting(state: State<'_, AppState>, key: String) -> AppResult<Option<String>> {
    state.db.get_setting(&key)
}

#[tauri::command]
pub fn set_app_setting(state: State<'_, AppState>, key: String, value: String) -> AppResult<()> {
    state.db.set_setting(&key, &value)
}

#[tauri::command]
pub async fn ytmusic_search(
    query: String,
    filter: Option<String>,
    provider: String,
    piped_instance: String,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<Vec<crate::ytmusic::YtMusicItem>> {
    crate::ytmusic::search_ytmusic(
        &query,
        filter.as_deref().unwrap_or("songs"),
        &provider,
        &piped_instance,
        auth,
    )
    .await
}

#[tauri::command]
pub async fn ytmusic_resolve_stream(
    state: State<'_, AppState>,
    video_id: String,
    provider: String,
    piped_instance: String,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<crate::ytmusic::YtStreamInfo> {
    let cookie = load_stored_ytm_cookie(&state.db);
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);
    crate::ytmusic::resolve_ytmusic_stream_full(
        &video_id,
        &provider,
        &piped_instance,
        cookie.as_deref(),
        auth,
        Some(&cf),
    )
    .await
}

#[tauri::command]
pub async fn ytmusic_check_auth(
    state: State<'_, AppState>,
    auth: crate::ytmusic::YtAuthConfig,
) -> AppResult<crate::ytmusic::YtAuthStatus> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::check_account_session(cookie.as_deref(), Some(&auth)).await
}

#[tauri::command]
pub async fn ytmusic_get_auth_status(
    state: State<'_, AppState>,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<crate::ytmusic::YtAuthStatus> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::check_account_session(cookie.as_deref(), auth.as_ref()).await
}

#[tauri::command]
pub fn ytmusic_open_login() -> AppResult<()> {
    crate::ytmusic::open_ytmusic_login_browser()
}

#[tauri::command]
pub async fn ytmusic_open_login_window(app: tauri::AppHandle) -> AppResult<()> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        return crate::ytmusic::open_ytmusic_login_browser();
    }
    #[cfg(not(target_os = "android"))]
    {
        if let Some(existing) = app.get_webview_window("ytm-login") {
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        let login_url: tauri::Url =
            "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F"
                .parse()
                .map_err(|e| crate::error::AppError::Audio(format!("URL error: {e}")))?;
        let ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
        tauri::WebviewWindowBuilder::new(&app, "ytm-login", tauri::WebviewUrl::External(login_url))
            .title("Вхід у YouTube Music — Soundical")
            .inner_size(520.0, 720.0)
            .user_agent(ua)
            .focused(true)
            .build()
            .map_err(|e| {
                crate::error::AppError::Audio(format!("Не вдалося відкрити вікно входу: {e}"))
            })?;
        Ok(())
    }
}

#[tauri::command]
pub async fn ytmusic_finish_login_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> AppResult<crate::ytmusic::YtAuthStatus> {
    #[cfg(target_os = "android")]
    {
        let _ = (app, state);
        return Err(crate::error::AppError::Audio(
            "Використайте вставку cookies на Android.".to_string(),
        ));
    }
    #[cfg(not(target_os = "android"))]
    {
        let Some(win) = app.get_webview_window("ytm-login") else {
            return Err(crate::error::AppError::Audio(
                "Вікно входу не відкрите. Натисніть «Відкрити вікно входу».".to_string(),
            ));
        };
        let mut pairs: Vec<(String, String)> = Vec::new();
        for url_str in ["https://music.youtube.com", "https://youtube.com"] {
            if let Ok(url) = url_str.parse::<tauri::Url>() {
                if let Ok(cookies) = win.cookies_for_url(url) {
                    for c in cookies {
                        let name = c.name().to_string();
                        let val = c.value().to_string();
                        if !pairs.iter().any(|(k, _)| k == &name) {
                            pairs.push((name, val));
                        }
                    }
                }
            }
        }
        let header = pairs
            .into_iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ");
        if crate::ytmusic::extract_sapisid(&header).is_none() && !header.contains("SID=") {
            return Err(crate::error::AppError::Audio(
                "Схоже, вхід ще не завершено. Увійдіть у Google / YouTube Music у вікні й натисніть ще раз."
                    .to_string(),
            ));
        }

        state.db.set_setting(YTM_COOKIE_SETTING_KEY, &header)?;
        let cf = ytm_cookies_file_path(&state.cover_cache_dir);
        let _ = crate::ytmusic::export_netscape_cookies_file(&header, &cf);
        let _ = win.close();
        crate::ytmusic::check_account_session(Some(&header), None).await
    }
}

#[tauri::command]
pub async fn ytmusic_save_cookie_auth(
    state: State<'_, AppState>,
    raw_cookie: String,
) -> AppResult<crate::ytmusic::YtAuthStatus> {
    let trimmed = raw_cookie.trim();
    let content = if trimmed.len() < 512 && std::path::Path::new(trimmed).exists() {
        std::fs::read_to_string(trimmed)?
    } else {
        trimmed.to_string()
    };
    let Some(header) = crate::ytmusic::parse_cookie_input(&content) else {
        return Err(crate::error::AppError::Audio(
            "Не знайдено коректних YouTube cookies (SAPISID / SID). Вставте заголовок Cookie або вміст cookies.txt."
                .to_string(),
        ));
    };
    state.db.set_setting(YTM_COOKIE_SETTING_KEY, &header)?;
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);
    let _ = crate::ytmusic::export_netscape_cookies_file(&header, &cf);
    crate::ytmusic::check_account_session(Some(&header), None).await
}

#[tauri::command]
pub async fn ytmusic_logout(app: tauri::AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let _ = state.db.set_setting(YTM_COOKIE_SETTING_KEY, "");
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);
    if cf.exists() {
        let _ = std::fs::remove_file(cf);
    }
    #[cfg(not(target_os = "android"))]
    if let Some(win) = app.get_webview_window("ytm-login") {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn ytmusic_home(state: State<'_, AppState>) -> AppResult<crate::ytmusic::YtmBrowsePage> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::fetch_home(cookie.as_deref()).await
}

#[tauri::command]
pub async fn ytmusic_explore(
    state: State<'_, AppState>,
) -> AppResult<crate::ytmusic::YtmBrowsePage> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::fetch_explore_and_charts(cookie.as_deref()).await
}

#[tauri::command]
pub async fn ytmusic_library(
    state: State<'_, AppState>,
    section: String,
) -> AppResult<crate::ytmusic::YtmBrowsePage> {
    let Some(cookie) = load_stored_ytm_cookie(&state.db) else {
        return Err(crate::error::AppError::Audio(
            "Потрібен вхід у YouTube Music.".to_string(),
        ));
    };
    crate::ytmusic::fetch_library(&section, &cookie).await
}

#[tauri::command]
pub async fn ytmusic_browse(
    state: State<'_, AppState>,
    browse_id: String,
) -> AppResult<crate::ytmusic::YtmBrowsePage> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::browse_page(&browse_id, cookie.as_deref()).await
}

#[tauri::command]
pub async fn ytmusic_search_rich(
    state: State<'_, AppState>,
    query: String,
    filter: Option<String>,
) -> AppResult<crate::ytmusic::YtmBrowsePage> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::search_rich(
        &query,
        filter.as_deref().unwrap_or("all"),
        cookie.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn ytmusic_suggestions(
    state: State<'_, AppState>,
    query: String,
) -> AppResult<Vec<String>> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::get_search_suggestions(&query, cookie.as_deref()).await
}

#[tauri::command]
pub async fn ytmusic_radio(
    state: State<'_, AppState>,
    video_id: String,
    playlist_id: Option<String>,
) -> AppResult<Vec<crate::ytmusic::YtmItem>> {
    let cookie = load_stored_ytm_cookie(&state.db);
    crate::ytmusic::fetch_radio_queue(&video_id, playlist_id.as_deref(), cookie.as_deref()).await
}

#[tauri::command]
pub async fn ytmusic_set_like(
    state: State<'_, AppState>,
    video_id: String,
    liked: bool,
) -> AppResult<()> {
    let Some(cookie) = load_stored_ytm_cookie(&state.db) else {
        return Err(crate::error::AppError::Audio(
            "Увійдіть у YouTube Music, щоб зберігати вподобані треки.".to_string(),
        ));
    };
    crate::ytmusic::set_like_status(&video_id, liked, &cookie).await
}

#[tauri::command]
pub async fn ytmusic_download_track(
    state: State<'_, AppState>,
    video_id: String,
    output_dir: String,
    bitrate_kbps: u32,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<String> {
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);
    let saved_path = crate::ytmusic::download_ytmusic_track(
        &video_id,
        &output_dir,
        bitrate_kbps,
        auth,
        if cf.exists() { Some(cf) } else { None },
    )
    .await?;
    let db = state.db.clone();
    let cache_dir = state.cover_cache_dir.clone();
    let dir = PathBuf::from(&output_dir);
    let mut folders = load_library_folders(&db);
    if !folders.iter().any(|f| f == &output_dir) {
        folders.push(output_dir.clone());
        let _ = save_library_folders(&db, &folders);
    }
    let _ = tauri::async_runtime::spawn_blocking(move || scan_library(&db, &dir, &cache_dir)).await;
    Ok(saved_path)
}

#[tauri::command]
pub async fn play_ytmusic_track(
    state: State<'_, AppState>,
    video_id: String,
    title: String,
    artist: String,
    duration_ms: Option<u64>,
    provider: String,
    piped_instance: String,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<PlaybackState> {
    let vid = crate::ytmusic::validate_video_id(&video_id)?.to_string();
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);

    #[cfg(not(target_os = "android"))]
    let (file_path, dur, resolved_title, resolved_artist, br) = {
        let _ = (&provider, &piped_instance, &auth, &cf);
        let target = format!("ytm://{vid}");
        state.audio.set_stream_opts(target.clone(), None, None, None);
        let d = duration_ms.filter(|&x| x > 0).unwrap_or(0) as i64;
        (target, d, title, artist, Some(160))
    };

    #[cfg(target_os = "android")]
    let (file_path, dur, resolved_title, resolved_artist, br) = {
        let cookie = load_stored_ytm_cookie(&state.db);
        let info = crate::ytmusic::resolve_ytmusic_stream_full(
            &vid,
            &provider,
            &piped_instance,
            cookie.as_deref(),
            auth,
            Some(&cf),
        )
        .await?;
        state.audio.set_stream_opts(
            info.stream_url.clone(),
            info.user_agent.clone(),
            info.http_headers.clone(),
            None,
        );
        let d = duration_ms.filter(|&x| x > 0).unwrap_or(info.duration_ms) as i64;
        (
            info.stream_url,
            d,
            if title.trim().is_empty() { info.title } else { title },
            if artist.trim().is_empty() { info.artist } else { artist },
            info.bitrate_kbps.map(|b| b as i32).or(Some(160)),
        )
    };

    let track = crate::models::Track {
        id: format!("ytm-{vid}"),
        release_id: format!("ytm-rel-{vid}"),
        file_path,
        disc_number: 1,
        track_number: Some(1),
        title: resolved_title,
        artist: Some(resolved_artist),
        duration_ms: if dur > 0 { Some(dur) } else { None },
        format: Some("ytmusic".to_string()),
        bitrate_kbps: br,
        replaygain_track: None,
        replaygain_album: None,
        rating: 0,
    };
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("play_ytmusic_track", 200);
        audio_clone.play_queue(vec![track], 0)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("play_ytmusic_track task failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub async fn play_ytmusic_queue(
    state: State<'_, AppState>,
    items: Vec<crate::ytmusic::YtMusicItem>,
    start_index: usize,
    auto_radio: Option<bool>,
    provider: String,
    piped_instance: String,
    auth: Option<crate::ytmusic::YtAuthConfig>,
) -> AppResult<PlaybackState> {
    if items.is_empty() {
        return Ok(state.audio.state());
    }
    let idx = start_index.min(items.len() - 1);
    let first = &items[idx];
    let first_vid = crate::ytmusic::validate_video_id(&first.video_id)?.to_string();
    let cookie = load_stored_ytm_cookie(&state.db);
    let cf = ytm_cookies_file_path(&state.cover_cache_dir);

    #[cfg(not(target_os = "android"))]
    let start_override: Option<(String, u64, Option<i32>)> = {
        let _ = (&provider, &piped_instance, &auth, &cf);
        for it in &items {
            if let Ok(v) = crate::ytmusic::validate_video_id(&it.video_id) {
                state
                    .audio
                    .set_stream_opts(format!("ytm://{v}"), None, None, None);
            }
        }
        None
    };

    #[cfg(target_os = "android")]
    let start_override: Option<(String, u64, Option<i32>)> = {
        let info = crate::ytmusic::resolve_ytmusic_stream_full(
            &first_vid,
            &provider,
            &piped_instance,
            cookie.as_deref(),
            auth,
            Some(&cf),
        )
        .await?;
        state.audio.set_stream_opts(
            info.stream_url.clone(),
            info.user_agent.clone(),
            info.http_headers.clone(),
            None,
        );
        Some((
            info.stream_url,
            info.duration_ms,
            info.bitrate_kbps.map(|b| b as i32),
        ))
    };

    let queue_tracks: Vec<crate::models::Track> = items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let is_start = i == idx;
            let (fp, dur, br) = if is_start {
                if let Some((ref u, d, b)) = start_override {
                    (
                        u.clone(),
                        it.duration_ms.filter(|&x| x > 0).unwrap_or(d) as i64,
                        b.or(Some(160)),
                    )
                } else {
                    (
                        format!("ytm://{}", it.video_id),
                        it.duration_ms.unwrap_or(0) as i64,
                        Some(160),
                    )
                }
            } else {
                (
                    format!("ytm://{}", it.video_id),
                    it.duration_ms.unwrap_or(0) as i64,
                    Some(160),
                )
            };
            crate::models::Track {
                id: format!("ytm-{}", it.video_id),
                release_id: format!("ytm-rel-{}", it.video_id),
                file_path: fp,
                disc_number: 1,
                track_number: Some((i + 1) as i32),
                title: it.title.clone(),
                artist: Some(it.artist.clone()),
                duration_ms: if dur > 0 { Some(dur) } else { None },
                format: Some("ytmusic".to_string()),
                bitrate_kbps: br,
                replaygain_track: None,
                replaygain_album: None,
                rating: 0,
            }
        })
        .collect();

    // Start playback IMMEDIATELY without waiting for radio HTTP round-trip!
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("play_ytmusic_queue", 200);
        audio_clone.play_queue(queue_tracks, idx)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("play_ytmusic_queue task failed: {e}")))??;
    sync_os_media(&state, &pb);

    // Auto-populate native YT Music Radio in the background after playback begins
    if items.len() == 1 && auto_radio.unwrap_or(true) {
        let audio_bg = state.audio.clone();
        let expected_ver = state.audio.current_queue_version();
        let bg_vid = first_vid.clone();
        let bg_cookie = cookie;
        let _ = cf;
        tauri::async_runtime::spawn(async move {
            if let Ok(radio) =
                crate::ytmusic::fetch_radio_queue(&bg_vid, None, bg_cookie.as_deref()).await
            {
                let mut extra_tracks = Vec::new();
                for (i, r) in radio.into_iter().take(25).enumerate() {
                    let Some(vid) = r.video_id else { continue };
                    if vid == bg_vid {
                        continue;
                    }
                    let fp = format!("ytm://{vid}");
                    audio_bg.set_stream_opts(fp.clone(), None, None, None);
                    extra_tracks.push(crate::models::Track {
                        id: format!("ytm-{vid}"),
                        release_id: format!("ytm-rel-{vid}"),
                        file_path: fp,
                        disc_number: 1,
                        track_number: Some((i + 2) as i32),
                        title: r.title,
                        artist: Some(r.artist),
                        duration_ms: r.duration_ms.map(|d| d as i64),
                        format: Some("ytmusic".to_string()),
                        bitrate_kbps: Some(160),
                        replaygain_track: None,
                        replaygain_album: None,
                        rating: 0,
                    });
                }
                audio_bg.append_radio_tracks(expected_ver, extra_tracks);
            }
        });
    }

    Ok(pb)
}

#[tauri::command]
pub async fn enqueue_ytmusic_track(
    state: State<'_, AppState>,
    item: crate::ytmusic::YtMusicItem,
    play_next: bool,
) -> AppResult<PlaybackState> {
    let vid = crate::ytmusic::validate_video_id(&item.video_id)?.to_string();
    let fp = format!("ytm://{vid}");
    state.audio.set_stream_opts(fp.clone(), None, None, None);
    let track = crate::models::Track {
        id: format!("ytm-{vid}"),
        release_id: format!("ytm-rel-{vid}"),
        file_path: fp,
        disc_number: 1,
        track_number: Some(1),
        title: item.title,
        artist: Some(item.artist),
        duration_ms: item.duration_ms.map(|d| d as i64),
        format: Some("ytmusic".to_string()),
        bitrate_kbps: Some(160),
        replaygain_track: None,
        replaygain_album: None,
        rating: 0,
    };
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        if play_next {
            audio_clone.enqueue_next(track)
        } else {
            audio_clone.enqueue_back(track)
        }
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("enqueue_ytmusic_track task failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub fn get_playback_tick(state: State<'_, AppState>) -> PlaybackTick {
    state.audio.tick()
}

#[tauri::command]
pub fn hide_to_tray(window: tauri::Window) -> AppResult<()> {
    window
        .hide()
        .map_err(|e| crate::error::AppError::Audio(format!("Hide failed: {e}")))
}

#[tauri::command]
pub async fn convert_tracks_to_opus(
    state: State<'_, AppState>,
    track_ids: Vec<String>,
    bitrate_kbps: u32,
    output_dir: String,
    preserve_metadata: bool,
) -> AppResult<ConversionReport> {
    let tracks = state.db.get_tracks_by_ids(&track_ids)?;
    let opts = ConversionOptions {
        target_format: "opus".to_string(),
        bitrate_kbps: bitrate_kbps.clamp(32, 256),
        output_dir,
        preserve_metadata,
    };
    tauri::async_runtime::spawn_blocking(move || convert_tracks(&tracks, &opts))
        .await
        .map_err(|e| crate::error::AppError::Audio(format!("Opus conversion failed: {e}")))?
}

#[tauri::command]
pub async fn replace_tracks_with_opus(
    state: State<'_, AppState>,
    track_ids: Vec<String>,
    bitrate_kbps: u32,
    preserve_metadata: bool,
) -> AppResult<ConversionReport> {
    let tracks = state.db.get_tracks_by_ids(&track_ids)?;
    let br = bitrate_kbps.clamp(32, 256);
    let (report, updated) = tauri::async_runtime::spawn_blocking(move || {
        crate::converter::convert_tracks_to_opus_in_place(&tracks, br, preserve_metadata)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("In-place Opus conversion failed: {e}")))??;

    for (tid, new_path) in updated {
        let _ = state
            .db
            .update_track_file_after_convert(&tid, &new_path, "opus", br as i32);
    }
    Ok(report)
}

#[tauri::command]
pub fn list_releases(state: State<'_, AppState>, search: Option<String>) -> AppResult<Vec<Release>> {
    state.db.list_releases(search.as_deref())
}

#[tauri::command]
pub fn list_releases_filtered(
    state: State<'_, AppState>,
    search: Option<String>,
    media_type: Option<String>,
    shelf_id: Option<String>,
    sticker_id: Option<String>,
) -> AppResult<Vec<Release>> {
    state.db.list_releases_filtered(&ReleaseFilter {
        search,
        media_type,
        shelf_id,
        sticker_id,
    })
}

#[tauri::command]
pub fn get_release_detail(
    state: State<'_, AppState>,
    release_id: String,
) -> AppResult<Option<ReleaseDetail>> {
    state.db.get_release_detail(&release_id)
}

#[tauri::command]
pub fn list_all_tracks(
    state: State<'_, AppState>,
    search: Option<String>,
) -> AppResult<Vec<crate::models::Track>> {
    state.db.list_all_tracks(search.as_deref())
}

#[tauri::command]
pub fn set_release_rating(
    state: State<'_, AppState>,
    release_id: String,
    rating: i32,
) -> AppResult<()> {
    state.db.set_release_rating(&release_id, rating)
}

#[tauri::command]
pub fn set_track_rating(
    state: State<'_, AppState>,
    track_id: String,
    rating: i32,
) -> AppResult<()> {
    state.db.set_track_rating(&track_id, rating)
}

#[tauri::command]
pub fn update_release_media_type(
    state: State<'_, AppState>,
    release_id: String,
    media_type: String,
) -> AppResult<()> {
    state.db.update_release_media_type(&release_id, &media_type)
}

#[tauri::command]
pub fn update_release_shelf(
    state: State<'_, AppState>,
    release_id: String,
    shelf_id: Option<String>,
) -> AppResult<()> {
    state
        .db
        .update_release_shelf(&release_id, shelf_id.as_deref())
}

#[tauri::command]
pub fn update_release_edition(
    state: State<'_, AppState>,
    release_id: String,
    edition: Option<String>,
) -> AppResult<()> {
    state
        .db
        .update_release_edition(&release_id, edition.as_deref())
}

#[tauri::command]
pub fn update_release_metadata(
    state: State<'_, AppState>,
    release_id: String,
    title: Option<String>,
    artist: Option<String>,
    year: Option<i32>,
    edition: Option<String>,
    write_to_files: bool,
) -> AppResult<ApplyTagsReport> {
    crate::tagger::apply_release_metadata(
        &state.db,
        &release_id,
        title.as_deref(),
        artist.as_deref(),
        year,
        edition.as_deref(),
        write_to_files,
    )
}

#[tauri::command]
pub fn create_boxset(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    year: Option<i32>,
) -> AppResult<String> {
    let id = format!(
        "box-{}",
        short_hash(&format!("{artist}::{title}::{}", Utc::now().timestamp_nanos_opt().unwrap_or(0)))
    );
    state.db.create_boxset(&id, &title, &artist, year)?;
    Ok(id)
}

#[tauri::command]
pub fn set_release_parent_boxset(
    state: State<'_, AppState>,
    release_id: String,
    parent_boxset_id: Option<String>,
) -> AppResult<()> {
    state
        .db
        .set_release_parent_boxset(&release_id, parent_boxset_id.as_deref())
}

#[tauri::command]
pub fn update_release_extras(
    state: State<'_, AppState>,
    release_id: String,
    custom_extras_json: Option<String>,
) -> AppResult<()> {
    state
        .db
        .update_release_extras(&release_id, custom_extras_json.as_deref())
}

#[tauri::command]
pub fn list_shelves(state: State<'_, AppState>) -> AppResult<Vec<Shelf>> {
    state.db.list_shelves()
}

#[tauri::command]
pub fn create_shelf(state: State<'_, AppState>, name: String) -> AppResult<Shelf> {
    let id = format!(
        "shelf-{}",
        short_hash(&format!("{name}::{}", Utc::now().timestamp_nanos_opt().unwrap_or(0)))
    );
    state.db.create_shelf(&id, name.trim())
}

#[tauri::command]
pub fn delete_shelf(state: State<'_, AppState>, shelf_id: String) -> AppResult<()> {
    state.db.delete_shelf(&shelf_id)
}

#[tauri::command]
pub fn list_stickers(state: State<'_, AppState>) -> AppResult<Vec<Sticker>> {
    state.db.list_stickers()
}

#[tauri::command]
pub fn create_sticker(
    state: State<'_, AppState>,
    label: String,
    color_hex: String,
    style: Option<String>,
) -> AppResult<Sticker> {
    let id = format!(
        "stk-{}",
        short_hash(&format!("{label}::{}", Utc::now().timestamp_nanos_opt().unwrap_or(0)))
    );
    state
        .db
        .create_sticker(&id, label.trim(), &color_hex, style.as_deref())
}

#[tauri::command]
pub fn delete_sticker(state: State<'_, AppState>, sticker_id: String) -> AppResult<()> {
    state.db.delete_sticker(&sticker_id)
}

#[tauri::command]
pub fn attach_release_sticker(
    state: State<'_, AppState>,
    release_id: String,
    sticker_id: String,
    pos_x: f64,
    pos_y: f64,
    rotation_deg: f64,
) -> AppResult<()> {
    state
        .db
        .attach_release_sticker(&release_id, &sticker_id, pos_x, pos_y, rotation_deg)
}

#[tauri::command]
pub fn remove_release_sticker(
    state: State<'_, AppState>,
    release_id: String,
    sticker_id: String,
) -> AppResult<()> {
    state.db.remove_release_sticker(&release_id, &sticker_id)
}

#[tauri::command]
pub fn clear_library(state: State<'_, AppState>) -> AppResult<()> {
    state.db.clear_library()
}

#[tauri::command]
pub fn export_backup_json(state: State<'_, AppState>, target_path: String) -> AppResult<String> {
    let backup = state.db.export_backup()?;
    let json = serde_json::to_string_pretty(&backup)?;
    std::fs::write(&target_path, &json)?;
    Ok(target_path)
}

#[tauri::command]
pub fn import_backup_json(state: State<'_, AppState>, source_path: String) -> AppResult<usize> {
    let content = std::fs::read_to_string(&source_path)?;
    let backup: LibraryBackup = serde_json::from_str(&content)?;
    let count = backup.releases.len();
    state.db.import_backup(&backup)?;
    Ok(count)
}

#[tauri::command]
pub async fn play_release(
    state: State<'_, AppState>,
    release_id: String,
    start_track_index: usize,
) -> AppResult<PlaybackState> {
    let detail = state
        .db
        .get_release_detail(&release_id)?
        .ok_or_else(|| crate::error::AppError::NotFound(format!("Release {release_id}")))?;
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("play_release", 200);
        audio_clone.play_queue(detail.tracks, start_track_index)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("play_release failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub async fn play_tracks(
    state: State<'_, AppState>,
    track_ids: Vec<String>,
    start_index: usize,
) -> AppResult<PlaybackState> {
    let tracks = state.db.get_tracks_by_ids(&track_ids)?;
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("play_tracks", 200);
        audio_clone.play_queue(tracks, start_index)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("play_tracks failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub fn pause_playback(state: State<'_, AppState>) -> PlaybackState {
    let pb = state.audio.pause();
    sync_os_media(&state, &pb);
    pb
}

#[tauri::command]
pub fn resume_playback(state: State<'_, AppState>) -> PlaybackState {
    let pb = state.audio.resume();
    sync_os_media(&state, &pb);
    pb
}

#[tauri::command]
pub fn stop_playback(state: State<'_, AppState>) -> PlaybackState {
    let pb = state.audio.stop();
    sync_os_media(&state, &pb);
    pb
}

#[tauri::command]
pub async fn next_track(state: State<'_, AppState>) -> AppResult<PlaybackState> {
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("next_track", 200);
        audio_clone.next()
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("next_track failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub async fn prev_track(state: State<'_, AppState>) -> AppResult<PlaybackState> {
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("prev_track", 200);
        audio_clone.prev()
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("prev_track failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub async fn seek_track(state: State<'_, AppState>, position_ms: u64) -> AppResult<PlaybackState> {
    let audio_clone = state.audio.clone();
    let pb = tauri::async_runtime::spawn_blocking(move || {
        let _t = crate::logger::ScopedTimer::new("seek_track", 200);
        audio_clone.seek_ms(position_ms)
    })
    .await
    .map_err(|e| crate::error::AppError::Audio(format!("seek_track failed: {e}")))??;
    sync_os_media(&state, &pb);
    Ok(pb)
}

#[tauri::command]
pub fn set_volume(state: State<'_, AppState>, volume: f32) -> PlaybackState {
    state.audio.set_volume(volume)
}

#[tauri::command]
pub fn set_varispeed(state: State<'_, AppState>, speed: f32) -> PlaybackState {
    state.audio.set_speed(speed)
}

#[tauri::command]
pub fn get_dsp_config(state: State<'_, AppState>) -> AppResult<DspConfig> {
    Ok(state.audio.get_dsp_config())
}

#[tauri::command]
pub fn set_dsp_config(state: State<'_, AppState>, config: DspConfig) -> AppResult<DspConfig> {
    Ok(state.audio.set_dsp_config(config))
}

#[tauri::command]
pub fn set_gapless(state: State<'_, AppState>, enabled: bool) -> PlaybackState {
    state.audio.set_gapless(enabled)
}

#[tauri::command]
pub fn set_shuffle(state: State<'_, AppState>, enabled: bool) -> PlaybackState {
    state.audio.set_shuffle(enabled)
}

#[tauri::command]
pub fn set_repeat_mode(state: State<'_, AppState>, mode: String) -> PlaybackState {
    state.audio.set_repeat_mode(mode)
}

#[tauri::command]
pub fn get_playback_state(state: State<'_, AppState>) -> PlaybackState {
    state.audio.state()
}

// --- Phase 3: Batch Tag Editor, Scrapers & Mass Converter ---

#[tauri::command]
pub fn preview_batch_auto_number(
    state: State<'_, AppState>,
    release_id: String,
    start: i32,
    disc_number: i32,
) -> AppResult<Vec<TagDiffRow>> {
    let detail = state
        .db
        .get_release_detail(&release_id)?
        .ok_or_else(|| crate::error::AppError::NotFound(release_id))?;
    Ok(preview_auto_number(&detail.tracks, start, disc_number))
}

#[tauri::command]
pub fn preview_batch_find_replace(
    state: State<'_, AppState>,
    release_id: String,
    field: String,
    find: String,
    replace: String,
    use_regex: bool,
) -> AppResult<Vec<TagDiffRow>> {
    let detail = state
        .db
        .get_release_detail(&release_id)?
        .ok_or_else(|| crate::error::AppError::NotFound(release_id))?;
    preview_find_replace(&detail.tracks, &field, &find, &replace, use_regex)
}

#[tauri::command]
pub fn preview_batch_filename_tags(
    state: State<'_, AppState>,
    release_id: String,
    pattern: String,
) -> AppResult<Vec<TagDiffRow>> {
    let detail = state
        .db
        .get_release_detail(&release_id)?
        .ok_or_else(|| crate::error::AppError::NotFound(release_id))?;
    preview_filename_to_tags(&detail.tracks, &pattern)
}

#[tauri::command]
pub fn apply_batch_tags(
    state: State<'_, AppState>,
    patches: Vec<TagPatch>,
    write_to_files: bool,
) -> AppResult<ApplyTagsReport> {
    apply_tag_patches(&state.db, &patches, write_to_files)
}

#[tauri::command]
pub async fn scrape_metadata(
    source: String,
    artist: String,
    title: String,
    discogs_token: Option<String>,
) -> AppResult<Vec<ScrapedRelease>> {
    match source.as_str() {
        "itunes" => search_itunes(&artist, &title).await,
        "deezer" => search_deezer(&artist, &title).await,
        "discogs" => search_discogs(&artist, &title, discogs_token.as_deref()).await,
        "musicbrainz" => search_musicbrainz(&artist, &title, 12).await,
        "ytmusic" => crate::scraper::search_ytmusic_releases(&artist, &title).await,
        _ => search_all(&artist, &title).await,
    }
}

#[tauri::command]
pub async fn apply_scraped_cover(
    state: State<'_, AppState>,
    release_id: String,
    cover_url: String,
) -> AppResult<String> {
    let path = download_cover_to_cache(&release_id, &cover_url, &state.cover_cache_dir).await?;
    state.db.update_release_cover_path(&release_id, &path)?;
    Ok(path)
}

pub fn save_release_image_data_url_impl(
    db: &Database,
    cache_dir: &std::path::Path,
    release_id: &str,
    target: &str,
    data_url: &str,
) -> AppResult<String> {
    let normalized_target = match target {
        "cover" | "spine" | "back" => target,
        other => {
            return Err(crate::error::AppError::Audio(format!(
                "Невідомий тип зображення: {other}"
            )))
        }
    };

    let b64_part = data_url
        .split_once(",")
        .map(|(_, rest)| rest)
        .unwrap_or(data_url)
        .trim();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_part)
        .map_err(|e| crate::error::AppError::Audio(format!("Помилка декодування base64: {e}")))?;

    let img = image::load_from_memory(&bytes)
        .map_err(|e| crate::error::AppError::Audio(format!("Некоректне зображення: {e}")))?;
    let final_img = if img.width() > 1024 || img.height() > 1024 {
        img.resize(1024, 1024, image::imageops::FilterType::Triangle)
    } else {
        img
    };

    std::fs::create_dir_all(cache_dir)?;
    cleanup_old_release_images(cache_dir, release_id, normalized_target);
    let ts = Utc::now().timestamp_millis();
    let out_path = cache_dir.join(format!("{release_id}_{normalized_target}_{ts}.png"));
    final_img
        .save_with_format(&out_path, image::ImageFormat::Png)
        .map_err(|e| crate::error::AppError::Audio(format!("Помилка збереження PNG: {e}")))?;
    let saved_path = out_path.to_string_lossy().to_string();

    if normalized_target == "cover" {
        db.update_release_cover_path(release_id, &saved_path)?;
    } else {
        let existing_json = db
            .get_release_detail(release_id)?
            .and_then(|d| d.release.custom_extras_json);
        let mut map = existing_json
            .as_deref()
            .and_then(|s| serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(s).ok())
            .unwrap_or_default();
        let key = if normalized_target == "spine" {
            "spine"
        } else {
            "back_cover"
        };
        map.insert(key.to_string(), serde_json::Value::String(saved_path.clone()));
        let serialized = serde_json::to_string(&map)?;
        db.update_release_extras(release_id, Some(&serialized))?;
    }

    Ok(saved_path)
}

#[tauri::command]
pub fn save_release_image_data_url(
    state: State<'_, AppState>,
    release_id: String,
    target: String,
    data_url: String,
) -> AppResult<String> {
    save_release_image_data_url_impl(
        &state.db,
        &state.cover_cache_dir,
        &release_id,
        &target,
        &data_url,
    )
}

#[tauri::command]
pub fn set_release_cover_file(
    state: State<'_, AppState>,
    release_id: String,
    source_path: String,
) -> AppResult<String> {
    let bytes = std::fs::read(&source_path)?;
    let img = image::load_from_memory(&bytes)
        .map_err(|e| crate::error::AppError::Audio(format!("Не вдалося відкрити зображення: {e}")))?;
    let final_img = if img.width() > 1024 || img.height() > 1024 {
        img.resize(1024, 1024, image::imageops::FilterType::Triangle)
    } else {
        img
    };

    std::fs::create_dir_all(&state.cover_cache_dir)?;
    cleanup_old_release_images(&state.cover_cache_dir, &release_id, "cover");
    let ts = Utc::now().timestamp_millis();
    let out_path = state.cover_cache_dir.join(format!("{release_id}_cover_{ts}.jpg"));
    final_img
        .save_with_format(&out_path, image::ImageFormat::Jpeg)
        .map_err(|e| crate::error::AppError::Audio(format!("Помилка збереження обкладинки: {e}")))?;
    let saved_path = out_path.to_string_lossy().to_string();
    state.db.update_release_cover_path(&release_id, &saved_path)?;
    Ok(saved_path)
}

pub fn read_image_data_url_impl(path: &str) -> AppResult<String> {
    let bytes = std::fs::read(path)?;
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "png",
        "webp" => "webp",
        "gif" => "gif",
        _ => "jpeg",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:image/{mime};base64,{b64}"))
}

#[tauri::command]
pub async fn read_image_data_url(path: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || read_image_data_url_impl(&path))
        .await
        .map_err(|e| crate::error::AppError::Audio(format!("read_image_data_url failed: {e}")))?
}

fn read_cover_cached_impl(
    cache_dir: &std::path::Path,
    path: &str,
    thumb: bool,
) -> AppResult<String> {
    let src_path = std::path::Path::new(path);
    let src_meta = std::fs::metadata(src_path)?;
    let src_mtime = src_meta.modified().ok();
    let src_len = src_meta.len();
    let ext = src_path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    // Small JPEG cover already fits nicely without re-encoding for non-thumb view
    if !thumb && matches!(ext.as_str(), "jpg" | "jpeg") && src_len <= 220 * 1024 {
        return read_image_data_url_impl(path);
    }

    let (sub_dir, max_dim) = if thumb { ("thumbs", 180u32) } else { ("web", 640u32) };
    let target_dir = cache_dir.join(sub_dir);
    let _ = std::fs::create_dir_all(&target_dir);
    let key = short_hash(&format!("{path}:{src_len}"));
    let cached_path = target_dir.join(format!("{key}.jpg"));

    let cache_fresh = std::fs::metadata(&cached_path)
        .ok()
        .map(|cm| match (cm.modified().ok(), src_mtime) {
            (Some(c), Some(s)) => c >= s,
            _ => cm.len() > 0,
        })
        .unwrap_or(false);

    if !cache_fresh {
        let bytes = std::fs::read(src_path)?;
        let img = image::load_from_memory(&bytes)
            .map_err(|e| crate::error::AppError::Audio(format!("Помилка декодування обкладинки: {e}")))?;
        let resized = if img.width() > max_dim || img.height() > max_dim {
            img.resize(max_dim, max_dim, image::imageops::FilterType::Triangle)
        } else {
            img
        };
        // Encode JPEG cleanly with 85 quality (tiny ~6 KB thumbs, ~40-65 KB web covers)
        let mut out_bytes = Vec::new();
        let mut cursor = std::io::Cursor::new(&mut out_bytes);
        let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cursor, 85);
        resized
            .write_with_encoder(encoder)
            .map_err(|e| crate::error::AppError::Audio(format!("Помилка кодування обкладинки: {e}")))?;
        let _ = std::fs::write(&cached_path, &out_bytes);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&out_bytes);
        return Ok(format!("data:image/jpeg;base64,{b64}"));
    }

    read_image_data_url_impl(&cached_path.to_string_lossy())
}

#[tauri::command]
pub async fn read_cover_cached(
    state: State<'_, AppState>,
    path: String,
    thumb: bool,
) -> AppResult<String> {
    let cache_dir = state.cover_cache_dir.clone();
    tauri::async_runtime::spawn_blocking(move || read_cover_cached_impl(&cache_dir, &path, thumb))
        .await
        .map_err(|e| crate::error::AppError::Audio(format!("read_cover_cached failed: {e}")))?
}

#[tauri::command]
pub async fn ytmusic_list_channels(
    state: State<'_, AppState>,
) -> AppResult<Vec<crate::ytmusic::YtmChannel>> {
    let Some(cookie) = load_stored_ytm_cookie(&state.db) else {
        return Ok(Vec::new());
    };
    crate::ytmusic::list_account_channels(&cookie).await
}

#[tauri::command]
pub async fn ytmusic_select_channel(
    state: State<'_, AppState>,
    page_id: Option<String>,
) -> AppResult<crate::ytmusic::YtAuthStatus> {
    let clean = page_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let _ = state
        .db
        .set_setting(YTM_PAGE_ID_SETTING_KEY, clean.as_deref().unwrap_or(""));
    crate::ytmusic::set_active_page_id(clean);
    if let Some(cookie) = load_stored_ytm_cookie(&state.db) {
        crate::ytmusic::verify_cookie_header_session(&cookie).await
    } else {
        Ok(crate::ytmusic::YtAuthStatus {
            authenticated: false,
            premium_audio: false,
            detail: "Не авторизовано".to_string(),
            ..Default::default()
        })
    }
}

#[tauri::command]
pub fn log_frontend_event(level: String, source: String, message: String) {
    crate::logger::log_line(&level, &format!("ui:{source}"), &message);
}

#[tauri::command]
pub fn get_recent_logs(max_lines: Option<usize>) -> String {
    crate::logger::read_recent_logs(max_lines.unwrap_or(120))
}

#[tauri::command]
pub fn get_log_file_path() -> String {
    crate::logger::log_path_string()
}

#[tauri::command]
pub fn set_logging_enabled(state: State<'_, AppState>, enabled: bool) -> AppResult<()> {
    crate::logger::set_enabled(enabled);
    state
        .db
        .set_setting("logging_enabled", if enabled { "true" } else { "false" })?;
    Ok(())
}

#[tauri::command]
pub fn clear_logs() {
    crate::logger::clear_logs();
}

#[derive(serde::Serialize)]
pub struct CacheStats {
    pub total_bytes: u64,
    pub thumb_bytes: u64,
    pub file_count: usize,
}

fn dir_files_with_meta(dir: &std::path::Path) -> Vec<(PathBuf, u64, std::time::SystemTime)> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Ok(m) = entry.metadata() {
                let mt = m.modified().unwrap_or(std::time::UNIX_EPOCH);
                out.push((p, m.len(), mt));
            }
        }
    }
    out
}

pub fn enforce_cover_cache_limit(cache_dir: &std::path::Path, max_bytes: u64) -> u64 {
    let mut files = dir_files_with_meta(&cache_dir.join("thumbs"));
    files.extend(dir_files_with_meta(&cache_dir.join("web")));
    let mut total: u64 = files.iter().map(|(_, sz, _)| *sz).sum();
    if total <= max_bytes {
        return 0;
    }
    files.sort_by_key(|(_, _, mt)| *mt); // oldest first
    let mut freed = 0u64;
    for (path, sz, _) in files {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(sz);
            freed += sz;
        }
    }
    freed
}

#[tauri::command]
pub fn get_cover_cache_stats(state: State<'_, AppState>) -> CacheStats {
    let root_files = dir_files_with_meta(&state.cover_cache_dir);
    let thumb_files = dir_files_with_meta(&state.cover_cache_dir.join("thumbs"));
    let web_files = dir_files_with_meta(&state.cover_cache_dir.join("web"));
    let thumb_bytes: u64 = thumb_files
        .iter()
        .chain(web_files.iter())
        .map(|(_, sz, _)| *sz)
        .sum();
    let root_bytes: u64 = root_files
        .iter()
        .filter(|(p, _, _)| p.file_name().and_then(|n| n.to_str()) != Some("ytm_cookies.txt"))
        .map(|(_, sz, _)| *sz)
        .sum();
    CacheStats {
        total_bytes: root_bytes + thumb_bytes,
        thumb_bytes,
        file_count: root_files.len() + thumb_files.len() + web_files.len(),
    }
}

#[tauri::command]
pub fn clear_cover_thumb_cache(state: State<'_, AppState>) -> u64 {
    enforce_cover_cache_limit(&state.cover_cache_dir, 0)
}

#[tauri::command]
pub fn set_cover_cache_limit_mb(state: State<'_, AppState>, limit_mb: u64) -> AppResult<u64> {
    let clamped = limit_mb.clamp(25, 2048);
    state
        .db
        .set_setting("cover_cache_limit_mb", &clamped.to_string())?;
    let freed = enforce_cover_cache_limit(&state.cover_cache_dir, clamped * 1024 * 1024);
    Ok(freed)
}

#[tauri::command]
pub async fn convert_release_audio(
    state: State<'_, AppState>,
    release_id: String,
    target_format: String,
    bitrate_kbps: u32,
    output_dir: String,
    preserve_metadata: bool,
) -> AppResult<ConversionReport> {
    let detail = state
        .db
        .get_release_detail(&release_id)?
        .ok_or_else(|| crate::error::AppError::NotFound(release_id))?;
    let opts = ConversionOptions {
        target_format,
        bitrate_kbps,
        output_dir,
        preserve_metadata,
    };
    tauri::async_runtime::spawn_blocking(move || convert_tracks(&detail.tracks, &opts))
        .await
        .map_err(|e| crate::error::AppError::Audio(format!("Convert task failed: {e}")))?
}

// --- Phase 4: Toggleable Lyrics Engine ---

#[tauri::command]
pub fn get_local_lyrics(audio_path: String) -> Option<LyricsResult> {
    load_local_lrc(std::path::Path::new(&audio_path))
}

#[tauri::command]
pub fn load_lrc_lyrics(lrc_path: String) -> AppResult<LyricsResult> {
    load_lrc_file(std::path::Path::new(&lrc_path))
}

#[tauri::command]
pub async fn fetch_online_lyrics(
    artist: String,
    title: String,
    source: Option<String>,
    video_id: Option<String>,
) -> AppResult<LyricsResult> {
    fetch_online_lyrics_multi(&artist, &title, source.as_deref(), video_id.as_deref()).await
}

#[tauri::command]
pub fn delete_releases(state: State<'_, AppState>, release_ids: Vec<String>) -> AppResult<usize> {
    state.db.delete_releases(&release_ids)
}

#[tauri::command]
pub fn merge_artists(
    state: State<'_, AppState>,
    source_artists: Vec<String>,
    target_artist: String,
) -> AppResult<usize> {
    state.db.merge_artists(&source_artists, &target_artist)
}

#[tauri::command]
pub fn bulk_set_releases_artist(
    state: State<'_, AppState>,
    release_ids: Vec<String>,
    artist: String,
) -> AppResult<usize> {
    state.db.bulk_set_releases_artist(&release_ids, &artist)
}

#[tauri::command]
pub fn import_ytmusic_release(
    state: State<'_, AppState>,
    title: String,
    artist: String,
    cover_url: Option<String>,
    year: Option<i32>,
    media_type: Option<String>,
    items: Vec<crate::ytmusic::YtMusicItem>,
) -> AppResult<String> {
    let mut tracks: Vec<(String, String, String, Option<i64>)> = Vec::with_capacity(items.len());
    for it in items {
        if let Ok(vid) = crate::ytmusic::validate_video_id(&it.video_id) {
            tracks.push((
                vid.to_string(),
                it.title,
                it.artist,
                it.duration_ms.map(|d| d as i64),
            ));
        }
    }
    if tracks.is_empty() {
        return Err(crate::error::AppError::Audio(
            "У цьому альбомі/плейлисті немає треків для імпорту.".to_string(),
        ));
    }
    state.db.import_ytmusic_release(
        &title,
        &artist,
        cover_url.as_deref(),
        year,
        media_type.as_deref().unwrap_or("cd"),
        &tracks,
    )
}
