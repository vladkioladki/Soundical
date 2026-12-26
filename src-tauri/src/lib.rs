pub mod audio;
pub mod commands;
pub mod converter;
pub mod db;
pub mod error;
pub mod lyrics;
pub mod logger;
pub mod media_controls;
pub mod models;
pub mod scanner;
pub mod scraper;
pub mod tagger;
pub mod ytmusic;

use audio::AudioEngine;
use commands::AppState;
use db::Database;
use media_controls::OsMediaControls;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
            let db_path = app_data_dir.join("soundical.db");
            let cover_cache_dir = app_data_dir.join("covers");
            logger::init(&app_data_dir);

            let crash_log_path = app_data_dir.join("soundical-crash.log");
            let prev_hook = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                let msg = format!("PANIC: {info}");
                logger::log_line("ERROR", "panic", &msg);
                let _ = std::fs::write(&crash_log_path, format!("{msg}\n"));
                prev_hook(info);
            }));

            let db = Database::open(&db_path)
                .map_err(|e| {
                    logger::log_line("ERROR", "db", &format!("failed to open sqlite database: {e}"));
                    format!("failed to open sqlite database: {e}")
                })?;
            if let Ok(Some(v)) = db.get_setting("logging_enabled") {
                logger::set_enabled(v != "false");
            }
            if let Ok(Some(lim)) = db.get_setting("cover_cache_limit_mb") {
                if let Ok(mb) = lim.parse::<u64>() {
                    let _ = commands::enforce_cover_cache_limit(
                        &cover_cache_dir,
                        mb.clamp(25, 2048) * 1024 * 1024,
                    );
                }
            }
            if let Ok(Some(pid)) = db.get_setting(commands::YTM_PAGE_ID_SETTING_KEY) {
                ytmusic::set_active_page_id(Some(pid));
            }
            let audio = AudioEngine::new();
            audio.set_stream_resolver(std::sync::Arc::new(move |vid: &str| {
                // Anonymous fast VISIONOS + visitor_id path (cookies stay strictly for WEB_REMIX API calls)
                ytmusic::resolve_ytmusic_stream_blocking(vid, None, None)
            }));
            let media_controls = OsMediaControls::new(audio.clone(), None);

            app.manage(AppState {
                db,
                audio: audio.clone(),
                cover_cache_dir,
                media_controls,
                app_handle: app.handle().clone(),
            });

            #[cfg(not(target_os = "android"))]
            {
                use tauri::menu::{Menu, MenuItem};
                use tauri::tray::{TrayIconBuilder, TrayIconEvent};
                if let (Ok(show_i), Ok(toggle_i), Ok(next_i), Ok(prev_i), Ok(quit_i)) = (
                    MenuItem::with_id(app, "show", "Відкрити Soundical", true, None::<&str>),
                    MenuItem::with_id(app, "toggle", "Пуск / Пауза", true, None::<&str>),
                    MenuItem::with_id(app, "next", "Наступний трек", true, None::<&str>),
                    MenuItem::with_id(app, "prev", "Попередній трек", true, None::<&str>),
                    MenuItem::with_id(app, "quit", "Вийти", true, None::<&str>),
                ) {
                    if let Ok(menu) = Menu::with_items(app, &[&show_i, &toggle_i, &next_i, &prev_i, &quit_i]) {
                        let audio_menu = audio.clone();
                        let mut builder = TrayIconBuilder::new()
                            .menu(&menu)
                            .tooltip("Soundical")
                            .on_menu_event(move |app_handle, event| match event.id().as_ref() {
                                "show" => {
                                    if let Some(win) = app_handle.get_webview_window("main") {
                                        let _ = win.show();
                                        let _ = win.set_focus();
                                    }
                                }
                                "toggle" => {
                                    let st = audio_menu.state();
                                    if st.status == "playing" {
                                        audio_menu.pause();
                                    } else {
                                        audio_menu.resume();
                                    }
                                }
                                "next" => {
                                    let _ = audio_menu.next();
                                }
                                "prev" => {
                                    let _ = audio_menu.prev();
                                }
                                "quit" => {
                                    app_handle.exit(0);
                                }
                                _ => {}
                            })
                            .on_tray_icon_event(|tray, event| {
                                if let TrayIconEvent::Click { .. } = event {
                                    let app_handle = tray.app_handle();
                                    if let Some(win) = app_handle.get_webview_window("main") {
                                        if win.is_visible().unwrap_or(false) {
                                            let _ = win.hide();
                                        } else {
                                            let _ = win.show();
                                            let _ = win.set_focus();
                                        }
                                    }
                                }
                            });
                        if let Some(icon) = app.default_window_icon() {
                            builder = builder.icon(icon.clone());
                        }
                        let _ = builder.build(app);
                    }
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(not(target_os = "android"))]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let min_to_tray = state
                    .db
                    .get_setting("minimize_to_tray")
                    .ok()
                    .flatten()
                    .map(|v| v == "true")
                    .unwrap_or(false);
                if min_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_folder,
            commands::list_library_folders,
            commands::add_library_folder,
            commands::remove_library_folder,
            commands::list_ignored_folders,
            commands::add_ignored_folder,
            commands::remove_ignored_folder,
            commands::list_directory_subdirs,
            commands::rescan_folder,
            commands::rescan_all_folders,
            commands::get_last_library_path,
            commands::get_app_setting,
            commands::set_app_setting,
            commands::ytmusic_search,
            commands::ytmusic_search_rich,
            commands::ytmusic_suggestions,
            commands::ytmusic_home,
            commands::ytmusic_explore,
            commands::ytmusic_library,
            commands::ytmusic_browse,
            commands::ytmusic_radio,
            commands::ytmusic_set_like,
            commands::ytmusic_resolve_stream,
            commands::ytmusic_check_auth,
            commands::ytmusic_get_auth_status,
            commands::ytmusic_open_login,
            commands::ytmusic_open_login_window,
            commands::ytmusic_finish_login_window,
            commands::ytmusic_save_cookie_auth,
            commands::ytmusic_logout,
            commands::ytmusic_list_channels,
            commands::ytmusic_select_channel,
            commands::ytmusic_download_track,
            commands::play_ytmusic_track,
            commands::play_ytmusic_queue,
            commands::get_playback_tick,
            commands::hide_to_tray,
            commands::convert_tracks_to_opus,
            commands::replace_tracks_with_opus,
            commands::list_releases,
            commands::list_releases_filtered,
            commands::get_release_detail,
            commands::list_all_tracks,
            commands::set_release_rating,
            commands::set_track_rating,
            commands::update_release_media_type,
            commands::update_release_shelf,
            commands::update_release_edition,
            commands::update_release_metadata,
            commands::create_boxset,
            commands::set_release_parent_boxset,
            commands::update_release_extras,
            commands::list_shelves,
            commands::create_shelf,
            commands::delete_shelf,
            commands::list_stickers,
            commands::create_sticker,
            commands::delete_sticker,
            commands::attach_release_sticker,
            commands::remove_release_sticker,
            commands::clear_library,
            commands::export_backup_json,
            commands::import_backup_json,
            commands::play_release,
            commands::play_tracks,
            commands::pause_playback,
            commands::resume_playback,
            commands::stop_playback,
            commands::next_track,
            commands::prev_track,
            commands::seek_track,
            commands::set_volume,
            commands::set_varispeed,
            commands::get_dsp_config,
            commands::set_dsp_config,
            commands::set_gapless,
            commands::set_shuffle,
            commands::set_repeat_mode,
            commands::get_playback_state,
            commands::preview_batch_auto_number,
            commands::preview_batch_find_replace,
            commands::preview_batch_filename_tags,
            commands::apply_batch_tags,
            commands::scrape_metadata,
            commands::apply_scraped_cover,
            commands::save_release_image_data_url,
            commands::set_release_cover_file,
            commands::read_image_data_url,
            commands::read_cover_cached,
            commands::convert_release_audio,
            commands::get_local_lyrics,
            commands::load_lrc_lyrics,
            commands::fetch_online_lyrics,
            commands::delete_releases,
            commands::merge_artists,
            commands::bulk_set_releases_artist,
            commands::import_ytmusic_release,
            commands::enqueue_ytmusic_track,
            commands::log_frontend_event,
            commands::get_recent_logs,
            commands::get_log_file_path,
            commands::set_logging_enabled,
            commands::clear_logs,
            commands::get_cover_cache_stats,
            commands::clear_cover_thumb_cache,
            commands::set_cover_cache_limit_mb,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Soundical");
}
