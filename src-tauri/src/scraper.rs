use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const USER_AGENT: &str = "Soundical/0.1.0 (https://github.com/soundical-player)";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrapedRelease {
    pub source: String, // "itunes" | "deezer" | "musicbrainz" | "discogs"
    pub external_id: String,
    pub title: String,
    pub artist: String,
    pub year: Option<i32>,
    pub country: Option<String>,
    pub format: Option<String>,
    pub edition: Option<String>,
    pub catalog_number: Option<String>,
    pub cover_url: Option<String>,
}

fn http_client(timeout_secs: u64) -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| AppError::Audio(format!("HTTP client error: {e}")))
}

fn format_http_error(source: &str, err: reqwest::Error) -> AppError {
    if err.is_timeout() {
        AppError::Audio(format!("{source} перевищив час очікування."))
    } else if err.is_connect() {
        AppError::Audio(format!("Не вдалося підключитися до {source}."))
    } else {
        AppError::Audio(format!("Помилка запиту до {source}: {err}"))
    }
}

fn build_term(artist: &str, title: &str) -> AppResult<String> {
    let a = artist.trim();
    let t = title.trim();
    match (a.is_empty(), t.is_empty()) {
        (false, false) => Ok(format!("{a} {t}")),
        (false, true) => Ok(a.to_string()),
        (true, false) => Ok(t.to_string()),
        (true, true) => Err(AppError::Audio("Введіть виконавця або назву альбому.".to_string())),
    }
}

/// Fast, keyless Apple Music / iTunes Search API (returns crisp 1000x1000 artwork).
pub async fn search_itunes(artist: &str, title: &str) -> AppResult<Vec<ScrapedRelease>> {
    let term = build_term(artist, title)?;
    let client = http_client(8)?;
    let resp = client
        .get("https://itunes.apple.com/search")
        .query(&[
            ("term", term.as_str()),
            ("entity", "album"),
            ("media", "music"),
            ("limit", "10"),
        ])
        .send()
        .await
        .map_err(|e| format_http_error("iTunes / Apple Music", e))?;

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Помилка відповіді iTunes: {e}")))?;

    let mut out = Vec::new();
    if let Some(arr) = json.get("results").and_then(|v| v.as_array()) {
        for item in arr {
            let id = item
                .get("collectionId")
                .map(|v| v.to_string())
                .unwrap_or_default();
            let rtitle = item
                .get("collectionName")
                .and_then(|v| v.as_str())
                .unwrap_or(title)
                .to_string();
            let rartist = item
                .get("artistName")
                .and_then(|v| v.as_str())
                .unwrap_or(artist)
                .to_string();
            let year = item
                .get("releaseDate")
                .and_then(|v| v.as_str())
                .and_then(|d| d.get(0..4))
                .and_then(|y| y.parse::<i32>().ok());
            let country = item.get("country").and_then(|v| v.as_str()).map(str::to_string);
            let genre = item.get("primaryGenreName").and_then(|v| v.as_str()).map(str::to_string);
            let cover_url = item
                .get("artworkUrl100")
                .and_then(|v| v.as_str())
                .map(|u| u.replace("100x100bb", "1000x1000bb"));

            out.push(ScrapedRelease {
                source: "itunes".to_string(),
                external_id: id,
                title: rtitle,
                artist: rartist,
                year,
                country,
                format: genre.or_else(|| Some("Apple Music".to_string())),
                edition: None,
                catalog_number: None,
                cover_url,
            });
        }
    }

    Ok(out)
}

/// Fast, keyless Deezer Public API (returns crisp 1000x1000 cover_xl artwork).
pub async fn search_deezer(artist: &str, title: &str) -> AppResult<Vec<ScrapedRelease>> {
    let term = build_term(artist, title)?;
    let client = http_client(8)?;
    let resp = client
        .get("https://api.deezer.com/search/album")
        .query(&[("q", term.as_str()), ("limit", "10")])
        .send()
        .await
        .map_err(|e| format_http_error("Deezer", e))?;

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Помилка відповіді Deezer: {e}")))?;

    let mut out = Vec::new();
    if let Some(arr) = json.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            let id = item
                .get("id")
                .map(|v| v.to_string())
                .unwrap_or_default();
            let rtitle = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or(title)
                .to_string();
            let rartist = item
                .get("artist")
                .and_then(|a| a.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or(artist)
                .to_string();
            let nb_tracks = item.get("nb_tracks").and_then(|v| v.as_u64());
            let record_type = item
                .get("record_type")
                .and_then(|v| v.as_str())
                .map(|s| s.to_uppercase());
            let format = match (record_type, nb_tracks) {
                (Some(rt), Some(n)) => Some(format!("{rt} · {n} тр.")),
                (Some(rt), None) => Some(rt),
                _ => Some("Deezer".to_string()),
            };
            let cover_url = item
                .get("cover_xl")
                .or_else(|| item.get("cover_big"))
                .and_then(|v| v.as_str())
                .map(str::to_string);

            out.push(ScrapedRelease {
                source: "deezer".to_string(),
                external_id: id,
                title: rtitle,
                artist: rartist,
                year: None,
                country: None,
                format,
                edition: None,
                catalog_number: None,
                cover_url,
            });
        }
    }

    Ok(out)
}

pub async fn search_musicbrainz(artist: &str, title: &str, timeout_secs: u64) -> AppResult<Vec<ScrapedRelease>> {
    let artist = artist.trim();
    let title = title.trim();
    let query = match (artist.is_empty(), title.is_empty()) {
        (false, false) => format!("release:\"{title}\" AND artist:\"{artist}\""),
        (false, true) => format!("artist:\"{artist}\""),
        (true, false) => format!("release:\"{title}\""),
        (true, true) => {
            return Err(AppError::Audio("Введіть виконавця або назву альбому.".to_string()));
        }
    };

    let client = http_client(timeout_secs)?;
    let resp = client
        .get("https://musicbrainz.org/ws/2/release")
        .query(&[("query", query.as_str()), ("fmt", "json"), ("limit", "8")])
        .send()
        .await
        .map_err(|e| format_http_error("MusicBrainz", e))?;

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Помилка відповіді MusicBrainz: {e}")))?;

    let mut out = Vec::new();
    if let Some(arr) = json.get("releases").and_then(|v| v.as_array()) {
        for item in arr {
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let rtitle = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or(title)
                .to_string();
            let rartist = item
                .get("artist-credit")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|c| c.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or(artist)
                .to_string();
            let year = item
                .get("date")
                .and_then(|v| v.as_str())
                .and_then(|d| d.get(0..4))
                .and_then(|y| y.parse::<i32>().ok());
            let country = item.get("country").and_then(|v| v.as_str()).map(str::to_string);
            let edition = item
                .get("disambiguation")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let format = item
                .get("media")
                .and_then(|m| m.as_array())
                .and_then(|a| a.first())
                .and_then(|m| m.get("format"))
                .and_then(|f| f.as_str())
                .map(str::to_string);
            let catalog_number = item
                .get("label-info")
                .and_then(|l| l.as_array())
                .and_then(|a| a.first())
                .and_then(|li| li.get("catalog-number"))
                .and_then(|c| c.as_str())
                .map(str::to_string);
            let cover_url = if !id.is_empty() {
                Some(format!("https://coverartarchive.org/release/{id}/front-500"))
            } else {
                None
            };

            out.push(ScrapedRelease {
                source: "musicbrainz".to_string(),
                external_id: id,
                title: rtitle,
                artist: rartist,
                year,
                country,
                format,
                edition,
                catalog_number,
                cover_url,
            });
        }
    }

    Ok(out)
}

pub async fn search_discogs(
    artist: &str,
    title: &str,
    token: Option<&str>,
) -> AppResult<Vec<ScrapedRelease>> {
    let client = http_client(10)?;
    let mut req = client
        .get("https://api.discogs.com/database/search")
        .query(&[
            ("artist", artist),
            ("release_title", title),
            ("type", "release"),
            ("per_page", "8"),
        ]);
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        req = req.header("Authorization", format!("Discogs token={}", tok.trim()));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format_http_error("Discogs", e))?;

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Помилка відповіді Discogs: {e}")))?;

    let mut out = Vec::new();
    if let Some(arr) = json.get("results").and_then(|v| v.as_array()) {
        for item in arr {
            let id = item.get("id").map(|v| v.to_string()).unwrap_or_default();
            let raw_title = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or(title)
                .to_string();
            let year = item.get("year").and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<i32>().ok())
                    .or_else(|| v.as_i64().map(|n| n as i32))
            });
            let country = item.get("country").and_then(|v| v.as_str()).map(str::to_string);
            let format = item
                .get("format")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|f| f.as_str())
                .map(str::to_string);
            let catalog_number = item.get("catno").and_then(|v| v.as_str()).map(str::to_string);
            let cover_url = item.get("cover_image").and_then(|v| v.as_str()).map(str::to_string);

            out.push(ScrapedRelease {
                source: "discogs".to_string(),
                external_id: id,
                title: raw_title,
                artist: artist.to_string(),
                year,
                country,
                format,
                edition: None,
                catalog_number,
                cover_url,
            });
        }
    }

    Ok(out)
}

/// Parallel fast search across iTunes / Apple Music, Deezer, and MusicBrainz (short 4s timeout).
pub async fn search_all(artist: &str, title: &str) -> AppResult<Vec<ScrapedRelease>> {
    let (itunes_res, deezer_res, mb_res) = tokio::join!(
        search_itunes(artist, title),
        search_deezer(artist, title),
        search_musicbrainz(artist, title, 4),
    );

    let mut combined = Vec::new();
    if let Ok(mut v) = itunes_res {
        combined.append(&mut v);
    }
    if let Ok(mut v) = deezer_res {
        combined.append(&mut v);
    }
    if let Ok(mut v) = mb_res {
        combined.append(&mut v);
    }

    if combined.is_empty() {
        return Err(AppError::Audio(
            "Нічого не знайдено або джерела тимчасово недоступні.".to_string(),
        ));
    }

    Ok(combined)
}

pub fn cleanup_old_release_images(cache_dir: &std::path::Path, release_id: &str, target: &str) {
    let prefix = format!("{release_id}_{target}_");
    let legacy_cover = format!("{release_id}.jpg");
    if let Ok(entries) = std::fs::read_dir(cache_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix) || (target == "cover" && name == legacy_cover) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

pub async fn download_cover_to_cache(
    release_id: &str,
    url: &str,
    cache_dir: &std::path::Path,
) -> AppResult<String> {
    std::fs::create_dir_all(cache_dir)?;
    let client = http_client(12)?;
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format_http_error("Завантаження обкладинки", e))?;

    if !resp.status().is_success() {
        return Err(AppError::Audio(format!(
            "Сервер повернув помилку HTTP {} при завантаженні обкладинки.",
            resp.status().as_u16()
        )));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| AppError::Audio(format!("Помилка читання обкладинки: {e}")))?;

    let img = image::load_from_memory(&bytes)
        .map_err(|e| AppError::Audio(format!("Отримано пошкоджене або не-зображення: {e}")))?;
    let thumb = if img.width() > 1024 || img.height() > 1024 {
        img.resize(1024, 1024, image::imageops::FilterType::Triangle)
    } else {
        img
    };

    cleanup_old_release_images(cache_dir, release_id, "cover");
    let ts = chrono::Utc::now().timestamp_millis();
    let out_path = cache_dir.join(format!("{release_id}_cover_{ts}.jpg"));
    thumb
        .save_with_format(&out_path, image::ImageFormat::Jpeg)
        .map_err(|e| AppError::Audio(format!("Помилка збереження обкладинки: {e}")))?;
    Ok(out_path.to_string_lossy().to_string())
}

pub async fn search_ytmusic_releases(artist: &str, title: &str) -> AppResult<Vec<ScrapedRelease>> {
    let query = format!("{} {}", artist.trim(), title.trim()).trim().to_string();
    let items = crate::ytmusic::search_ytmusic(
        &query,
        "songs",
        "auto",
        crate::ytmusic::DEFAULT_PIPED_INSTANCE,
        None,
    )
    .await?;
    Ok(items
        .into_iter()
        .map(|it| ScrapedRelease {
            source: "ytmusic".to_string(),
            external_id: it.video_id,
            title: it.title,
            artist: it.artist,
            year: None,
            country: None,
            format: Some("YT Music".to_string()),
            edition: None,
            catalog_number: None,
            cover_url: it.thumbnail_url,
        })
        .collect())
}
