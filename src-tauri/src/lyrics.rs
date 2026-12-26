use crate::error::{AppError, AppResult};
use lofty::config::ParseOptions;
use lofty::file::TaggedFileExt;
use lofty::prelude::ItemKey;
use lofty::probe::Probe;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricLine {
    pub time_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LyricsResult {
    pub source: String, // "local_lrc" | "embedded" | "lrclib" | "lrclib_search" | "netease" | "lyrics_ovh" | "ytmusic" | "none"
    pub synced: bool,
    pub lines: Vec<LyricLine>,
    pub raw_text: String,
}

fn empty_lyrics() -> LyricsResult {
    LyricsResult {
        source: "none".to_string(),
        synced: false,
        lines: Vec::new(),
        raw_text: String::new(),
    }
}

/// Strip noisy edition/remaster tags like "(2019 Mix)", "[Super Deluxe]" for fuzzy online lookups.
fn clean_query_title(raw: &str) -> String {
    let re = Regex::new(r"(?i)\s*[\(\[](?:[^)\]]*(?:remaster|remix|mix|deluxe|edition|mono|stereo|live|bonus|version|edit|demo|feat\.?|ft\.?)[^)\]]*)[\)\]]").unwrap();
    let cleaned = re.replace_all(raw, "");
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        raw.trim().to_string()
    } else {
        trimmed.to_string()
    }
}

/// Loads a sibling `<track_stem>.lrc` or `.txt`, or embedded lyrics tag if present.
pub fn load_local_lrc(audio_path: &Path) -> Option<LyricsResult> {
    let lrc_path = audio_path.with_extension("lrc");
    if lrc_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&lrc_path) {
            if !content.trim().is_empty() {
                return Some(parse_lrc(&content, "local_lrc"));
            }
        }
    }

    let txt_path = audio_path.with_extension("txt");
    if txt_path.exists() {
        if let Ok(content) = std::fs::read_to_string(&txt_path) {
            if !content.trim().is_empty() {
                return Some(parse_lrc(&content, "local_txt"));
            }
        }
    }

    // Check embedded lyrics tag (ID3 USLT, Vorbis LYRICS, MP4 ©lyr)
    if audio_path.exists() {
        if let Ok(probe) = Probe::open(audio_path) {
            let opts = ParseOptions::new().read_cover_art(false).read_properties(false);
            if let Ok(tagged) = probe.options(opts).read() {
                for tag in tagged.tags() {
                    if let Some(val) = tag.get_string(&ItemKey::Lyrics) {
                        if !val.trim().is_empty() {
                            return Some(parse_lrc(val, "embedded"));
                        }
                    }
                }
            }
        }
    }

    None
}

pub fn load_lrc_file(lrc_path: &Path) -> AppResult<LyricsResult> {
    let content = std::fs::read_to_string(lrc_path)?;
    Ok(parse_lrc(&content, "local_lrc"))
}

pub fn parse_lrc(content: &str, source: &str) -> LyricsResult {
    let re = Regex::new(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]").unwrap();
    let mut lines: Vec<LyricLine> = Vec::new();
    let mut plain_lines: Vec<String> = Vec::new();

    for raw in content.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut timestamps = Vec::new();
        let mut last_end = 0usize;
        for cap in re.captures_iter(trimmed) {
            let m = cap.get(0).unwrap();
            last_end = last_end.max(m.end());
            let min: u64 = cap.get(1).and_then(|x| x.as_str().parse().ok()).unwrap_or(0);
            let sec: u64 = cap.get(2).and_then(|x| x.as_str().parse().ok()).unwrap_or(0);
            let frac_ms: u64 = cap
                .get(3)
                .map(|x| {
                    let s = x.as_str();
                    match s.len() {
                        1 => s.parse::<u64>().unwrap_or(0) * 100,
                        2 => s.parse::<u64>().unwrap_or(0) * 10,
                        _ => s[..3].parse::<u64>().unwrap_or(0),
                    }
                })
                .unwrap_or(0);
            timestamps.push(min * 60_000 + sec * 1_000 + frac_ms);
        }

        if timestamps.is_empty() {
            if !(trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.contains(':')) {
                plain_lines.push(trimmed.to_string());
            }
            continue;
        }

        let text = trimmed[last_end..].trim().to_string();
        for t in timestamps {
            lines.push(LyricLine {
                time_ms: t,
                text: text.clone(),
            });
        }
    }

    lines.sort_by_key(|l| l.time_ms);
    let synced = !lines.is_empty();
    let raw_text = if synced {
        lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n")
    } else {
        plain_lines.join("\n")
    };

    LyricsResult {
        source: source.to_string(),
        synced,
        lines,
        raw_text,
    }
}

fn build_http_client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent("Soundical/0.1.0 (https://github.com/vladkioladki/Soundical)")
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| AppError::Audio(format!("HTTP error: {e}")))
}

fn parse_lrclib_entry(json: &serde_json::Value, source: &str) -> Option<LyricsResult> {
    if let Some(synced_lrc) = json
        .get("syncedLyrics")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return Some(parse_lrc(synced_lrc, source));
    }
    if let Some(plain) = json
        .get("plainLyrics")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return Some(LyricsResult {
            source: source.to_string(),
            synced: false,
            lines: Vec::new(),
            raw_text: plain.to_string(),
        });
    }
    None
}

pub async fn fetch_lrclib(artist: &str, title: &str) -> AppResult<LyricsResult> {
    let client = build_http_client()?;
    let resp = client
        .get("https://lrclib.net/api/get")
        .query(&[("artist_name", artist), ("track_name", title)])
        .send()
        .await;

    if let Ok(resp) = resp {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(res) = parse_lrclib_entry(&json, "lrclib") {
                    return Ok(res);
                }
            }
        }
    }
    Ok(empty_lyrics())
}

pub async fn fetch_lrclib_search(artist: &str, title: &str) -> AppResult<LyricsResult> {
    let client = build_http_client()?;
    let clean_title = clean_query_title(title);
    let q = if artist.trim().is_empty() {
        clean_title.clone()
    } else {
        format!("{} {}", artist.trim(), clean_title)
    };
    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&[("q", q.as_str())])
        .send()
        .await;

    if let Ok(resp) = resp {
        if resp.status().is_success() {
            if let Ok(arr) = resp.json::<Vec<serde_json::Value>>().await {
                // Prefer synced lyrics first
                for item in &arr {
                    if item
                        .get("syncedLyrics")
                        .and_then(|v| v.as_str())
                        .map(|s| !s.trim().is_empty())
                        .unwrap_or(false)
                    {
                        if let Some(res) = parse_lrclib_entry(item, "lrclib_search") {
                            return Ok(res);
                        }
                    }
                }
                for item in &arr {
                    if let Some(res) = parse_lrclib_entry(item, "lrclib_search") {
                        return Ok(res);
                    }
                }
            }
        }
    }
    Ok(empty_lyrics())
}

pub async fn fetch_netease_lyrics(artist: &str, title: &str) -> AppResult<LyricsResult> {
    let client = build_http_client()?;
    let clean_title = clean_query_title(title);
    let query = format!("{} {}", artist.trim(), clean_title).trim().to_string();
    if query.is_empty() {
        return Ok(empty_lyrics());
    }

    let search_resp = client
        .get("https://music.163.com/api/search/get")
        .header("Referer", "https://music.163.com/")
        .query(&[("s", query.as_str()), ("type", "1"), ("limit", "5")])
        .send()
        .await;

    let song_id = match search_resp {
        Ok(resp) if resp.status().is_success() => resp
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|j| {
                j.get("result")?
                    .get("songs")?
                    .as_array()?
                    .first()?
                    .get("id")?
                    .as_i64()
            }),
        _ => None,
    };

    let Some(id) = song_id else {
        return Ok(empty_lyrics());
    };

    let lrc_resp = client
        .get("https://music.163.com/api/song/lyric")
        .header("Referer", "https://music.163.com/")
        .query(&[
            ("id", id.to_string()),
            ("lv", "1".to_string()),
            ("kv", "1".to_string()),
            ("tv", "-1".to_string()),
        ])
        .send()
        .await;

    if let Ok(resp) = lrc_resp {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(lrc_str) = json
                    .get("lrc")
                    .and_then(|v| v.get("lyric"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    let parsed = parse_lrc(lrc_str, "netease");
                    if !parsed.raw_text.trim().is_empty() {
                        return Ok(parsed);
                    }
                }
            }
        }
    }
    Ok(empty_lyrics())
}

pub async fn fetch_lyrics_ovh(artist: &str, title: &str) -> AppResult<LyricsResult> {
    let clean_artist = artist.trim();
    let clean_title = clean_query_title(title);
    if clean_artist.is_empty() || clean_title.is_empty() {
        return Ok(empty_lyrics());
    }
    let client = build_http_client()?;
    let encoded_artist = urlencoding_segment(clean_artist);
    let encoded_title = urlencoding_segment(&clean_title);
    let url = format!("https://api.lyrics.ovh/v1/{encoded_artist}/{encoded_title}");

    if let Ok(resp) = client.get(&url).send().await {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(text) = json
                    .get("lyrics")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    return Ok(LyricsResult {
                        source: "lyrics_ovh".to_string(),
                        synced: false,
                        lines: Vec::new(),
                        raw_text: text.to_string(),
                    });
                }
            }
        }
    }
    Ok(empty_lyrics())
}

pub async fn fetch_ytmusic_lyrics(video_id: &str) -> AppResult<LyricsResult> {
    let vid = video_id.trim();
    if vid.is_empty() {
        return Ok(empty_lyrics());
    }
    let client = build_http_client()?;
    let ctx = serde_json::json!({
        "client": {
            "clientName": "WEB_REMIX",
            "clientVersion": "1.20241127.01.00",
            "hl": "en",
            "gl": "US"
        }
    });

    // Step 1: Call /youtubei/v1/next to get the lyrics tab browseId (MPLYt_...)
    let next_resp = client
        .post("https://music.youtube.com/youtubei/v1/next?prettyPrint=false")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .json(&serde_json::json!({
            "context": ctx,
            "videoId": vid
        }))
        .send()
        .await;

    let browse_id = match next_resp {
        Ok(resp) if resp.status().is_success() => {
            resp.json::<serde_json::Value>()
                .await
                .ok()
                .and_then(|j| find_lyrics_browse_id(&j))
        }
        _ => None,
    };

    let Some(bid) = browse_id else {
        return Ok(empty_lyrics());
    };

    // Step 2: Call /youtubei/v1/browse with the lyrics browseId
    let browse_resp = client
        .post("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .json(&serde_json::json!({
            "context": ctx,
            "browseId": bid
        }))
        .send()
        .await;

    if let Ok(resp) = browse_resp {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(text) = extract_ytm_lyrics_text(&json) {
                    if !text.trim().is_empty() {
                        return Ok(LyricsResult {
                            source: "ytmusic".to_string(),
                            synced: false,
                            lines: Vec::new(),
                            raw_text: text,
                        });
                    }
                }
            }
        }
    }
    Ok(empty_lyrics())
}

fn find_lyrics_browse_id(val: &serde_json::Value) -> Option<String> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(bid) = map.get("browseId").and_then(|v| v.as_str()) {
                if bid.starts_with("MPLYt") {
                    return Some(bid.to_string());
                }
            }
            for v in map.values() {
                if let Some(found) = find_lyrics_browse_id(v) {
                    return Some(found);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                if let Some(found) = find_lyrics_browse_id(v) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn extract_ytm_lyrics_text(val: &serde_json::Value) -> Option<String> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(shelf) = map.get("musicDescriptionShelfRenderer") {
                if let Some(runs) = shelf
                    .get("description")
                    .and_then(|d| d.get("runs"))
                    .and_then(|r| r.as_array())
                {
                    let txt: String = runs
                        .iter()
                        .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
                        .collect();
                    if !txt.trim().is_empty() {
                        return Some(txt);
                    }
                }
            }
            for v in map.values() {
                if let Some(found) = extract_ytm_lyrics_text(v) {
                    return Some(found);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                if let Some(found) = extract_ytm_lyrics_text(v) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

fn urlencoding_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// Unified multi-source online lyrics fetcher.
/// `source`: `"auto"` | `"lrclib"` | `"lrclib_search"` | `"netease"` | `"lyrics_ovh"` | `"ytmusic"`
pub async fn fetch_online_lyrics_multi(
    artist: &str,
    title: &str,
    source: Option<&str>,
    video_id: Option<&str>,
) -> AppResult<LyricsResult> {
    let mode = source.unwrap_or("auto").trim().to_ascii_lowercase();
    match mode.as_str() {
        "lrclib" => fetch_lrclib(artist, title).await,
        "lrclib_search" => fetch_lrclib_search(artist, title).await,
        "netease" => fetch_netease_lyrics(artist, title).await,
        "lyrics_ovh" => fetch_lyrics_ovh(artist, title).await,
        "ytmusic" => {
            if let Some(vid) = video_id {
                fetch_ytmusic_lyrics(vid).await
            } else {
                Ok(empty_lyrics())
            }
        }
        _ => {
            // Auto cascade: LRCLIB exact -> LRCLIB fuzzy search -> NetEase -> YT Music (if vid) -> Lyrics.ovh
            if let Ok(r) = fetch_lrclib(artist, title).await {
                if r.source != "none" {
                    return Ok(r);
                }
            }
            if let Ok(r) = fetch_lrclib_search(artist, title).await {
                if r.source != "none" {
                    return Ok(r);
                }
            }
            if let Ok(r) = fetch_netease_lyrics(artist, title).await {
                if r.source != "none" {
                    return Ok(r);
                }
            }
            if let Some(vid) = video_id {
                if let Ok(r) = fetch_ytmusic_lyrics(vid).await {
                    if r.source != "none" {
                        return Ok(r);
                    }
                }
            }
            if let Ok(r) = fetch_lyrics_ovh(artist, title).await {
                if r.source != "none" {
                    return Ok(r);
                }
            }
            Ok(empty_lyrics())
        }
    }
}
