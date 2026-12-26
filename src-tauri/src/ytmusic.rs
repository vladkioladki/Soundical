use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MUSIC_ORIGIN: &str = "https://music.youtube.com";
const WEB_REMIX_CLIENT_VERSION: &str = "1.20250201.01.00";
const WEB_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IOS_CLIENT_VERSION: &str = "20.10.4";
const IOS_USER_AGENT: &str = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const VISIONOS_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const STREAM_CACHE_TTL_SECS: u64 = 25 * 60;
const STREAM_CACHE_MAX_ENTRIES: usize = 64;
pub const DEFAULT_PIPED_INSTANCE: &str = "https://pipedapi.kavin.rocks";

static HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static VISITOR_DATA: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static ACTIVE_PAGE_ID: OnceLock<Mutex<Option<String>>> = OnceLock::new();
static STREAM_URL_CACHE: OnceLock<
    Mutex<std::collections::HashMap<String, (std::time::Instant, YtStreamInfo)>>,
> = OnceLock::new();

pub fn set_active_page_id(page_id: Option<String>) {
    let cleaned = page_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let cell = ACTIVE_PAGE_ID.get_or_init(|| Mutex::new(None));
    if let Ok(mut g) = cell.lock() {
        *g = cleaned;
    }
}

pub fn get_active_page_id() -> Option<String> {
    ACTIVE_PAGE_ID
        .get_or_init(|| Mutex::new(None))
        .lock()
        .ok()
        .and_then(|g| g.clone())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmChannel {
    pub name: String,
    pub handle: Option<String>,
    pub page_id: Option<String>,
    pub avatar_url: Option<String>,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtMusicItem {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub thumbnail_url: Option<String>,
    pub item_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmItem {
    pub id: String,
    pub video_id: Option<String>,
    pub browse_id: Option<String>,
    pub playlist_id: Option<String>,
    pub title: String,
    pub subtitle: String,
    pub artist: String,
    pub album: Option<String>,
    #[serde(default)]
    pub album_browse_id: Option<String>,
    #[serde(default)]
    pub artist_browse_id: Option<String>,
    pub duration_ms: Option<u64>,
    pub thumbnail_url: Option<String>,
    pub item_type: String, // "song" | "video" | "album" | "playlist" | "artist"
    pub is_explicit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmSection {
    pub title: String,
    pub subtitle: Option<String>,
    pub layout: String, // "quick_picks" | "carousel" | "list" | "top_card"
    pub items: Vec<YtmItem>,
    pub browse_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtmBrowsePage {
    pub title: String,
    pub subtitle: Option<String>,
    pub description: Option<String>,
    pub thumbnail_url: Option<String>,
    pub playlist_id: Option<String>,
    pub browse_type: String,
    pub sections: Vec<YtmSection>,
    pub tracks: Vec<YtmItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtStreamInfo {
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub duration_ms: u64,
    pub thumbnail_url: Option<String>,
    pub stream_url: String,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub http_headers: Option<String>,
    #[serde(default)]
    pub bitrate_kbps: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YtAuthConfig {
    pub auth_mode: String, // "none" | "browser_cookies" | "cookies_file"
    pub browser: String,   // "firefox" | "chrome" | "chromium" | "brave" | "edge"
    pub cookies_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YtAuthStatus {
    pub authenticated: bool,
    pub premium_audio: bool,
    #[serde(default)]
    pub account_name: Option<String>,
    #[serde(default)]
    pub account_handle: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    pub detail: String,
}

fn shared_client() -> &'static reqwest::Client {
    HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(WEB_USER_AGENT)
            .timeout(Duration::from_secs(12))
            .pool_idle_timeout(Duration::from_secs(45))
            .build()
            .expect("Failed to build shared reqwest client")
    })
}

/// Strictly validates a YouTube video ID to prevent injection when building URLs or CLI args.
pub fn validate_video_id(id: &str) -> AppResult<&str> {
    let trimmed = id.trim();
    let len = trimmed.len();
    if !(6..=20).contains(&len) {
        return Err(AppError::Audio(format!("Некоректний video ID: {trimmed}")));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(AppError::Audio(format!(
            "Недозволені символи у video ID: {trimmed}"
        )));
    }
    Ok(trimmed)
}

/// Allowlists supported browser names for yt-dlp --cookies-from-browser.
pub fn validate_browser_name(browser: &str) -> AppResult<&'static str> {
    match browser.trim().to_ascii_lowercase().as_str() {
        "firefox" => Ok("firefox"),
        "chrome" => Ok("chrome"),
        "chromium" => Ok("chromium"),
        "brave" => Ok("brave"),
        "edge" => Ok("edge"),
        other => Err(AppError::Audio(format!(
            "Непідтримуваний браузер для cookies: {other}"
        ))),
    }
}

/// Pure-Rust RFC 3174 SHA-1 implementation for YouTube `SAPISIDHASH` authorization (zero extra crates).
pub fn sha1_hex(input: &[u8]) -> String {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (input.len() as u64) * 8;
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    format!("{h0:08x}{h1:08x}{h2:08x}{h3:08x}{h4:08x}")
}

/// Extracts SAPISID / __Secure-3PAPISID cookie value from an HTTP `Cookie:` header string.
pub fn extract_sapisid(cookie_header: &str) -> Option<String> {
    let mut fallback_3p: Option<String> = None;
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            let key = k.trim();
            let val = v.trim();
            if val.is_empty() {
                continue;
            }
            if key == "SAPISID" {
                return Some(val.to_string());
            }
            if key == "__Secure-3PAPISID" {
                fallback_3p = Some(val.to_string());
            }
        }
    }
    fallback_3p
}

pub fn build_sapisidhash(sapisid: &str, origin: &str) -> String {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let payload = format!("{ts} {sapisid} {origin}");
    let digest = sha1_hex(payload.as_bytes());
    format!("SAPISIDHASH {ts}_{digest}")
}

/// Accepts either a raw HTTP `Cookie:` header string OR Netscape `cookies.txt` content and
/// normalizes it into a single `name=value; name2=value2` header suitable for YouTube Music.
pub fn parse_cookie_input(raw: &str) -> Option<String> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }

    // Netscape cookies.txt detection (tab-separated lines with domain column)
    let is_netscape = text
        .lines()
        .any(|line| !line.trim_start().starts_with('#') && line.split('\t').count() >= 7);

    let pairs: Vec<(String, String)> = if is_netscape {
        let mut collected = Vec::new();
        for line in text.lines() {
            let l = line.trim();
            if l.is_empty() || l.starts_with('#') {
                continue;
            }
            let cols: Vec<&str> = l.split('\t').collect();
            if cols.len() < 7 {
                continue;
            }
            let domain = cols[0].trim().to_ascii_lowercase();
            if domain.contains("youtube.com") || domain.contains("google.com") {
                let name = cols[5].trim();
                let val = cols[6].trim();
                if !name.is_empty() {
                    collected.push((name.to_string(), val.to_string()));
                }
            }
        }
        collected
    } else {
        let stripped = text
            .strip_prefix("Cookie:")
            .or_else(|| text.strip_prefix("cookie:"))
            .unwrap_or(text)
            .trim();
        stripped
            .split(';')
            .filter_map(|part| {
                let (k, v) = part.trim().split_once('=')?;
                let key = k.trim();
                let val = v.trim();
                if key.is_empty() {
                    None
                } else {
                    Some((key.to_string(), val.to_string()))
                }
            })
            .collect()
    };

    if pairs.is_empty() {
        return None;
    }
    let joined = pairs
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("; ");
    if extract_sapisid(&joined).is_some() || joined.contains("SID=") {
        Some(joined)
    } else {
        None
    }
}

/// Exports a normalized HTTP `Cookie` header as a Netscape `cookies.txt` file for `yt-dlp`.
pub fn export_netscape_cookies_file(cookie_header: &str, dest: &Path) -> AppResult<()> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let expiry = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() + 365 * 24 * 3600)
        .unwrap_or(2_000_000_000);
    let mut out = String::from("# Netscape HTTP Cookie File\n");
    for part in cookie_header.split(';') {
        let Some((k, v)) = part.trim().split_once('=') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        if key.is_empty() {
            continue;
        }
        let secure = if key.starts_with("__Secure-") || key.starts_with("__Host-") {
            "TRUE"
        } else {
            "FALSE"
        };
        out.push_str(&format!(
            ".youtube.com\tTRUE\t/\t{secure}\t{expiry}\t{key}\t{val}\n"
        ));
    }
    std::fs::write(dest, out)?;
    Ok(())
}

/// Parses a `cookie_header` from a file path if it exists, or returns `None`.
pub fn load_cookie_header_from_file(path: &str) -> Option<String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let content = std::fs::read_to_string(trimmed).ok()?;
    parse_cookie_input(&content)
}

async fn get_visitor_data() -> String {
    let cell = VISITOR_DATA.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cell.lock() {
        if let Some(ref vd) = *g {
            return vd.clone();
        }
    }
    let resp = shared_client()
        .post("https://music.youtube.com/youtubei/v1/visitor_id?prettyPrint=false")
        .header("Origin", MUSIC_ORIGIN)
        .header("Referer", format!("{MUSIC_ORIGIN}/"))
        .json(&json!({
            "context": {
                "client": {
                    "clientName": "WEB_REMIX",
                    "clientVersion": WEB_REMIX_CLIENT_VERSION,
                }
            }
        }))
        .send()
        .await;
    let vd = match resp {
        Ok(r) => r
            .json::<Value>()
            .await
            .ok()
            .and_then(|v| {
                v.get("responseContext")
                    .and_then(|rc| rc.get("visitorData"))
                    .and_then(|s| s.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_default(),
        Err(_) => String::new(),
    };
    if !vd.is_empty() {
        if let Ok(mut g) = cell.lock() {
            *g = Some(vd.clone());
        }
    }
    vd
}

async fn innertube_web_remix_opts(
    endpoint: &str,
    mut body: Value,
    cookie_header: Option<&str>,
    include_page_id: bool,
) -> AppResult<Value> {
    let vd = get_visitor_data().await;
    let active_pid = if include_page_id && cookie_header.is_some() {
        get_active_page_id()
    } else {
        None
    };
    if let Some(obj) = body.as_object_mut() {
        let mut client = json!({
            "clientName": "WEB_REMIX",
            "clientVersion": WEB_REMIX_CLIENT_VERSION,
            "hl": "uk",
        });
        if !vd.is_empty() {
            client["visitorData"] = Value::String(vd.clone());
        }
        let mut ctx = json!({ "client": client });
        if let Some(ref pid) = active_pid {
            ctx["user"] = json!({ "onBehalfOfUser": pid });
        }
        obj.insert("context".to_string(), ctx);
    }

    let url = format!("{MUSIC_ORIGIN}/youtubei/v1/{endpoint}?prettyPrint=false");
    let mut req = shared_client()
        .post(&url)
        .header("User-Agent", WEB_USER_AGENT)
        .header("Origin", MUSIC_ORIGIN)
        .header("Referer", format!("{MUSIC_ORIGIN}/"))
        .header("X-YouTube-Client-Name", "67")
        .header("X-YouTube-Client-Version", WEB_REMIX_CLIENT_VERSION);

    if !vd.is_empty() {
        req = req.header("X-Goog-Visitor-Id", &vd);
    }

    if let Some(cookie) = cookie_header.filter(|c| !c.trim().is_empty()) {
        req = req
            .header("Cookie", cookie)
            .header("X-Origin", MUSIC_ORIGIN)
            .header("X-Goog-AuthUser", "0");
        if let Some(ref pid) = active_pid {
            req = req.header("X-Goog-PageId", pid);
        }
        if let Some(sapisid) = extract_sapisid(cookie) {
            req = req.header("Authorization", build_sapisidhash(&sapisid, MUSIC_ORIGIN));
        }
    }

    let resp = req
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("YT Music API error ({endpoint}): {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!(
            "YT Music повернув HTTP {} ({endpoint})",
            resp.status()
        )));
    }
    resp.json::<Value>()
        .await
        .map_err(|e| AppError::Audio(format!("YT Music JSON error ({endpoint}): {e}")))
}

async fn innertube_web_remix(
    endpoint: &str,
    body: Value,
    cookie_header: Option<&str>,
) -> AppResult<Value> {
    innertube_web_remix_opts(endpoint, body, cookie_header, true).await
}

fn collect_account_items(val: &Value, out: &mut Vec<YtmChannel>, active_pid: &Option<String>) {
    match val {
        Value::Object(map) => {
            if let Some(item) = map
                .get("accountItem")
                .or_else(|| map.get("accountItemRenderer"))
            {
                let name = runs_text(item.get("accountName"));
                if !name.is_empty() {
                    let handle = runs_text(item.get("channelHandle"));
                    let byline = runs_text(item.get("accountByline"));
                    let avatar = best_thumbnail(item.get("accountPhoto"));
                    let mut page_id: Option<String> = None;
                    if let Some(tokens) = item
                        .pointer("/serviceEndpoint/selectActiveIdentityEndpoint/supportedTokens")
                        .and_then(|v| v.as_array())
                    {
                        for tk in tokens {
                            if let Some(pid) = tk.pointer("/pageIdToken/pageId").and_then(|v| v.as_str()) {
                                if !pid.trim().is_empty() {
                                    page_id = Some(pid.trim().to_string());
                                    break;
                                }
                            }
                        }
                    }
                    let is_selected = match (active_pid, &page_id) {
                        (Some(a), Some(p)) => a == p,
                        (None, None) => item
                            .get("isSelected")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                        _ => false,
                    };
                    let subtitle_handle = if !handle.is_empty() {
                        Some(handle)
                    } else if !byline.is_empty() {
                        Some(byline)
                    } else {
                        None
                    };
                    if !out.iter().any(|c| c.page_id == page_id && c.name == name) {
                        out.push(YtmChannel {
                            name,
                            handle: subtitle_handle,
                            page_id,
                            avatar_url: avatar,
                            is_selected,
                        });
                    }
                }
            }
            for v in map.values() {
                collect_account_items(v, out, active_pid);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_account_items(v, out, active_pid);
            }
        }
        _ => {}
    }
}

pub async fn list_account_channels(cookie: &str) -> AppResult<Vec<YtmChannel>> {
    let body = innertube_web_remix_opts("account/accounts_list", json!({}), Some(cookie), false).await?;
    let active_pid = get_active_page_id();
    let mut channels = Vec::new();
    collect_account_items(&body, &mut channels, &active_pid);
    Ok(channels)
}

fn runs_text(val: Option<&Value>) -> String {
    let Some(v) = val else {
        return String::new();
    };
    if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
        return s.to_string();
    }
    if let Some(runs) = v.get("runs").and_then(|x| x.as_array()) {
        return runs
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn upscale_thumbnail(url: &str) -> String {
    if (url.contains("lh3.googleusercontent.com") || url.contains("yt3.googleusercontent.com"))
        && url.contains("=w")
    {
        if let Some(idx) = url.rfind('=') {
            let suffix = &url[idx..];
            if suffix.contains("-h") && (suffix.contains("-l90") || suffix.contains("-rj") || suffix.contains("=w60") || suffix.contains("=w120")) {
                return format!("{}=w544-h544-l90-rj", &url[..idx]);
            }
        }
    }
    url.to_string()
}

fn best_thumbnail(val: Option<&Value>) -> Option<String> {
    let v = val?;
    let arr = v
        .get("musicThumbnailRenderer")
        .and_then(|m| m.get("thumbnail"))
        .and_then(|t| t.get("thumbnails"))
        .or_else(|| v.get("thumbnail").and_then(|t| t.get("thumbnails")))
        .or_else(|| v.get("thumbnails"))
        .and_then(|x| x.as_array())?;
    let best = arr
        .iter()
        .max_by_key(|t| t.get("width").and_then(|w| w.as_u64()).unwrap_or(0))?;
    let url = best.get("url").and_then(|u| u.as_str())?;
    let full = if url.starts_with("//") {
        format!("https:{url}")
    } else {
        url.to_string()
    };
    Some(upscale_thumbnail(&full))
}

fn parse_duration_ms(text: &str) -> Option<u64> {
    let clean = text.trim();
    if clean.is_empty() || !clean.contains(':') {
        return None;
    }
    let parts: Vec<u64> = clean
        .split(':')
        .filter_map(|p| p.trim().parse::<u64>().ok())
        .collect();
    match parts.as_slice() {
        [m, s] => Some((m * 60 + s) * 1000),
        [h, m, s] => Some((h * 3600 + m * 60 + s) * 1000),
        _ => None,
    }
}

fn extract_nav_endpoint(val: &Value) -> (Option<String>, Option<String>, Option<String>) {
    // Returns (video_id, browse_id, playlist_id)
    let ep = val
        .get("watchEndpoint")
        .or_else(|| val.get("browseEndpoint"));
    let Some(e) = ep else {
        return (None, None, None);
    };
    if val.get("watchEndpoint").is_some() {
        let vid = e
            .get("videoId")
            .and_then(|v| v.as_str())
            .filter(|id| validate_video_id(id).is_ok())
            .map(|s| s.to_string());
        let pid = e
            .get("playlistId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        return (vid, None, pid);
    }
    let bid = e
        .get("browseId")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    (None, bid, None)
}

fn classify_page_type(nav: &Value, video_id: &Option<String>, browse_id: &Option<String>) -> String {
    let page_type = nav
        .pointer("/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    match page_type {
        "MUSIC_PAGE_TYPE_ALBUM" | "MUSIC_PAGE_TYPE_AUDIOBOOK" => "album".to_string(),
        "MUSIC_PAGE_TYPE_PLAYLIST" => "playlist".to_string(),
        "MUSIC_PAGE_TYPE_ARTIST" | "MUSIC_PAGE_TYPE_USER_CHANNEL" => "artist".to_string(),
        _ => {
            if let Some(bid) = browse_id {
                if bid.starts_with("MPRE") {
                    return "album".to_string();
                }
                if bid.starts_with("VL") || bid.starts_with("PL") || bid.starts_with("RD") {
                    return "playlist".to_string();
                }
                if bid.starts_with("UC") {
                    return "artist".to_string();
                }
            }
            if video_id.is_some() {
                "song".to_string()
            } else {
                "playlist".to_string()
            }
        }
    }
}

fn has_explicit_badge(item: &Value) -> bool {
    let Some(badges) = item.get("badges").and_then(|v| v.as_array()) else {
        return false;
    };
    badges.iter().any(|b| {
        b.pointer("/musicInlineBadgeRenderer/icon/iconType")
            .and_then(|v| v.as_str())
            == Some("MUSIC_EXPLICIT_BADGE")
    })
}

fn parse_responsive_list_item(r: &Value) -> Option<YtmItem> {
    let flex = r.get("flexColumns").and_then(|v| v.as_array())?;
    let title_runs = flex
        .first()
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text"));
    let title = runs_text(title_runs);
    if title.trim().is_empty() {
        return None;
    }

    let sub_runs = flex
        .get(1)
        .and_then(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text"));
    let subtitle = runs_text(sub_runs);

    let mut video_id = r
        .pointer("/playlistItemData/videoId")
        .and_then(|v| v.as_str())
        .filter(|id| validate_video_id(id).is_ok())
        .map(|s| s.to_string());
    let mut browse_id: Option<String> = None;
    let mut playlist_id: Option<String> = None;

    if let Some(ov_ep) = r.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint") {
        let (v, b, p) = extract_nav_endpoint(ov_ep);
        if video_id.is_none() { video_id = v; }
        if browse_id.is_none() { browse_id = b; }
        if playlist_id.is_none() { playlist_id = p; }
    }
    if let Some(nav) = r.get("navigationEndpoint") {
        let (v, b, p) = extract_nav_endpoint(nav);
        if video_id.is_none() { video_id = v; }
        if browse_id.is_none() { browse_id = b; }
        if playlist_id.is_none() { playlist_id = p; }
    }
    if video_id.is_none() && browse_id.is_none() {
        if let Some(run_nav) = title_runs
            .and_then(|t| t.get("runs"))
            .and_then(|x| x.as_array())
            .and_then(|arr| arr.first())
            .and_then(|run| run.get("navigationEndpoint"))
        {
            let (v, b, p) = extract_nav_endpoint(run_nav);
            video_id = v;
            browse_id = b;
            playlist_id = p;
        }
    }

    if video_id.is_none() && browse_id.is_none() {
        return None;
    }

    // Parse artist, album, and duration from subtitle + fixedColumns
    let sub_parts: Vec<&str> = subtitle
        .split('•')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    let mut duration_ms = r
        .get("fixedColumns")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c| c.pointer("/musicResponsiveListItemFixedColumnRenderer/text"))
        .and_then(|t| parse_duration_ms(&runs_text(Some(t))));

    let mut artist = String::new();
    let mut album: Option<String> = None;
    for part in &sub_parts {
        if let Some(d) = parse_duration_ms(part) {
            if duration_ms.is_none() {
                duration_ms = Some(d);
            }
            continue;
        }
        let low = part.to_ascii_lowercase();
        if matches!(
            low.as_str(),
            "song" | "video" | "album" | "single" | "ep" | "playlist" | "artist"
                | "пісня" | "відео" | "альбом" | "сингл" | "плейлист" | "виконавець"
        ) || low.contains("plays")
            || low.contains("views")
            || low.contains("прослух")
            || low.contains("перегляд")
            || low.contains("monthly")
        {
            continue;
        }
        if artist.is_empty() {
            artist = (*part).to_string();
        } else if album.is_none() && !part.chars().all(|c| c.is_ascii_digit()) {
            album = Some((*part).to_string());
        }
    }
    if artist.is_empty() {
        artist = sub_parts
            .first()
            .copied()
            .unwrap_or("YouTube Music")
            .to_string();
    }

    let item_type = r
        .get("navigationEndpoint")
        .map(|n| classify_page_type(n, &video_id, &browse_id))
        .unwrap_or_else(|| {
            if video_id.is_some() {
                "song".to_string()
            } else {
                classify_page_type(&Value::Null, &video_id, &browse_id)
            }
        });

    let id = video_id
        .clone()
        .or_else(|| browse_id.clone())
        .unwrap_or_else(|| title.clone());

    // Extract album (MPRE...) and artist (UC...) browse IDs from subtitle flex columns & context menu
    let mut album_browse_id: Option<String> = None;
    let mut artist_browse_id: Option<String> = None;
    let inspect_ep = |ep: &Value, alb: &mut Option<String>, art: &mut Option<String>| {
        let Some(be) = ep.get("browseEndpoint") else {
            return;
        };
        let Some(bid) = be.get("browseId").and_then(|v| v.as_str()) else {
            return;
        };
        let pt = be
            .pointer("/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if alb.is_none() && (pt == "MUSIC_PAGE_TYPE_ALBUM" || bid.starts_with("MPRE")) {
            *alb = Some(bid.to_string());
        } else if art.is_none() && (pt == "MUSIC_PAGE_TYPE_ARTIST" || bid.starts_with("UC")) {
            *art = Some(bid.to_string());
        }
    };
    for col in flex.iter().skip(1) {
        if let Some(runs) = col
            .pointer("/musicResponsiveListItemFlexColumnRenderer/text/runs")
            .and_then(|v| v.as_array())
        {
            for run in runs {
                if let Some(ep) = run.get("navigationEndpoint") {
                    inspect_ep(ep, &mut album_browse_id, &mut artist_browse_id);
                }
            }
        }
    }
    if album_browse_id.is_none() || artist_browse_id.is_none() {
        if let Some(menu_items) = r
            .pointer("/menu/menuRenderer/items")
            .and_then(|v| v.as_array())
        {
            for mi in menu_items {
                if let Some(ep) = mi.pointer("/menuNavigationItemRenderer/navigationEndpoint") {
                    inspect_ep(ep, &mut album_browse_id, &mut artist_browse_id);
                }
            }
        }
    }

    Some(YtmItem {
        id,
        video_id,
        browse_id,
        playlist_id,
        title,
        subtitle,
        artist,
        album,
        album_browse_id,
        artist_browse_id,
        duration_ms,
        thumbnail_url: best_thumbnail(r.get("thumbnail")),
        item_type,
        is_explicit: has_explicit_badge(r),
    })
}

fn parse_two_row_item(r: &Value) -> Option<YtmItem> {
    let title = runs_text(r.get("title"));
    if title.trim().is_empty() {
        return None;
    }
    let subtitle = runs_text(r.get("subtitle"));
    let nav = r.get("navigationEndpoint").unwrap_or(&Value::Null);
    let (mut video_id, mut browse_id, mut playlist_id) = extract_nav_endpoint(nav);
    if video_id.is_none() {
        if let Some(ov) = r.pointer("/thumbnailOverlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint") {
            let (v, b, p) = extract_nav_endpoint(ov);
            if video_id.is_none() { video_id = v; }
            if browse_id.is_none() { browse_id = b; }
            if playlist_id.is_none() { playlist_id = p; }
        }
    }
    if video_id.is_none() && browse_id.is_none() {
        return None;
    }
    let item_type = classify_page_type(nav, &video_id, &browse_id);
    let artist = subtitle
        .split('•')
        .map(|s| s.trim())
        .find(|s| {
            let l = s.to_ascii_lowercase();
            !s.is_empty()
                && !matches!(
                    l.as_str(),
                    "album" | "single" | "ep" | "playlist" | "artist"
                        | "альбом" | "сингл" | "плейлист" | "виконавець"
                )
        })
        .unwrap_or("YouTube Music")
        .to_string();

    let id = browse_id
        .clone()
        .or_else(|| video_id.clone())
        .unwrap_or_else(|| title.clone());

    Some(YtmItem {
        id,
        video_id,
        browse_id,
        playlist_id,
        title,
        subtitle,
        artist,
        album: None,
        album_browse_id: None,
        artist_browse_id: None,
        duration_ms: None,
        thumbnail_url: best_thumbnail(r.get("thumbnailRenderer")),
        item_type,
        is_explicit: has_explicit_badge(r),
    })
}

fn parse_card_shelf(mc: &Value) -> Option<YtmSection> {
    let title = runs_text(mc.get("title"));
    if title.trim().is_empty() {
        return None;
    }
    let subtitle = runs_text(mc.get("subtitle"));
    let on_tap = mc.get("onTap").unwrap_or(&Value::Null);
    let (video_id, browse_id, playlist_id) = extract_nav_endpoint(on_tap);
    let item_type = classify_page_type(on_tap, &video_id, &browse_id);
    let main_item = YtmItem {
        id: video_id
            .clone()
            .or_else(|| browse_id.clone())
            .unwrap_or_else(|| title.clone()),
        video_id,
        browse_id,
        playlist_id,
        title,
        subtitle: subtitle.clone(),
        artist: subtitle
            .split('•')
            .map(|s| s.trim())
            .nth(1)
            .unwrap_or("YouTube Music")
            .to_string(),
        album: None,
        album_browse_id: None,
        artist_browse_id: None,
        duration_ms: None,
        thumbnail_url: best_thumbnail(mc.get("thumbnail")),
        item_type,
        is_explicit: false,
    };

    let mut items = vec![main_item];
    if let Some(contents) = mc.get("contents").and_then(|v| v.as_array()) {
        for c in contents.iter().take(4) {
            if let Some(rl) = c.get("musicResponsiveListItemRenderer") {
                if let Some(it) = parse_responsive_list_item(rl) {
                    items.push(it);
                }
            }
        }
    }

    let section_title = runs_text(
        mc.pointer("/header/musicCardShelfHeaderBasicRenderer/title"),
    );
    Some(YtmSection {
        title: if section_title.is_empty() {
            "Найкращий результат".to_string()
        } else {
            section_title
        },
        subtitle: None,
        layout: "top_card".to_string(),
        items,
        browse_id: None,
    })
}

fn collect_sections_from_list(list: &[Value], out: &mut Vec<YtmSection>) {
    for node in list {
        if let Some(mc) = node.get("musicCardShelfRenderer") {
            if let Some(sec) = parse_card_shelf(mc) {
                out.push(sec);
            }
            continue;
        }
        if let Some(car) = node.get("musicCarouselShelfRenderer") {
            let hdr = car.pointer("/header/musicCarouselShelfBasicHeaderRenderer");
            let title = runs_text(hdr.and_then(|h| h.get("title")));
            let subtitle = runs_text(hdr.and_then(|h| h.get("strapline")));
            let browse_id = hdr
                .and_then(|h| h.pointer("/moreContentButton/buttonRenderer/navigationEndpoint/browseEndpoint/browseId"))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let mut items = Vec::new();
            let mut is_list_items = false;
            if let Some(contents) = car.get("contents").and_then(|v| v.as_array()) {
                for c in contents {
                    if let Some(tr) = c.get("musicTwoRowItemRenderer") {
                        if let Some(it) = parse_two_row_item(tr) {
                            items.push(it);
                        }
                    } else if let Some(rl) = c.get("musicResponsiveListItemRenderer") {
                        is_list_items = true;
                        if let Some(it) = parse_responsive_list_item(rl) {
                            items.push(it);
                        }
                    }
                }
            }
            if !items.is_empty() {
                out.push(YtmSection {
                    title: if title.is_empty() {
                        "Рекомендації".to_string()
                    } else {
                        title
                    },
                    subtitle: if subtitle.is_empty() {
                        None
                    } else {
                        Some(subtitle)
                    },
                    layout: if is_list_items {
                        "quick_picks".to_string()
                    } else {
                        "carousel".to_string()
                    },
                    items,
                    browse_id,
                });
            }
            continue;
        }
        if let Some(ms) = node
            .get("musicShelfRenderer")
            .or_else(|| node.get("musicPlaylistShelfRenderer"))
        {
            let title = runs_text(ms.get("title"));
            let mut items = Vec::new();
            if let Some(contents) = ms.get("contents").and_then(|v| v.as_array()) {
                for c in contents {
                    if let Some(rl) = c.get("musicResponsiveListItemRenderer") {
                        if let Some(it) = parse_responsive_list_item(rl) {
                            items.push(it);
                        }
                    }
                }
            }
            if !items.is_empty() {
                out.push(YtmSection {
                    title: if title.is_empty() {
                        "Треки".to_string()
                    } else {
                        title
                    },
                    subtitle: None,
                    layout: "list".to_string(),
                    items,
                    browse_id: None,
                });
            }
            continue;
        }
        if let Some(grid) = node.get("gridRenderer") {
            let title = runs_text(grid.pointer("/header/gridHeaderRenderer/title"));
            let mut items = Vec::new();
            if let Some(contents) = grid.get("items").and_then(|v| v.as_array()) {
                for c in contents {
                    if let Some(tr) = c.get("musicTwoRowItemRenderer") {
                        if let Some(it) = parse_two_row_item(tr) {
                            items.push(it);
                        }
                    } else if let Some(nb) = c.get("musicNavigationButtonRenderer") {
                        let lbl = runs_text(nb.get("buttonText"));
                        let bid = nb
                            .pointer("/clickCommand/browseEndpoint/browseId")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        if !lbl.is_empty() && bid.is_some() {
                            items.push(YtmItem {
                                id: bid.clone().unwrap_or_default(),
                                video_id: None,
                                browse_id: bid,
                                playlist_id: None,
                                title: lbl,
                                subtitle: "Настрій / Жанр".to_string(),
                                artist: String::new(),
                                album: None,
                                album_browse_id: None,
                                artist_browse_id: None,
                                duration_ms: None,
                                thumbnail_url: None,
                                item_type: "playlist".to_string(),
                                is_explicit: false,
                            });
                        }
                    }
                }
            }
            if !items.is_empty() {
                out.push(YtmSection {
                    title: if title.is_empty() {
                        "Добірки".to_string()
                    } else {
                        title
                    },
                    subtitle: None,
                    layout: "carousel".to_string(),
                    items,
                    browse_id: None,
                });
            }
            continue;
        }
        if let Some(inner) = node
            .get("itemSectionRenderer")
            .and_then(|s| s.get("contents"))
            .and_then(|v| v.as_array())
        {
            collect_sections_from_list(inner, out);
        }
    }
}

fn extract_sections(root: &Value) -> Vec<YtmSection> {
    let mut out = Vec::new();
    let candidate_paths = [
        "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents",
        "/contents/twoColumnBrowseResultsRenderer/secondaryContents/sectionListRenderer/contents",
        "/contents/tabbedSearchResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents",
        "/contents/sectionListRenderer/contents",
    ];
    for p in candidate_paths {
        if let Some(arr) = root.pointer(p).and_then(|v| v.as_array()) {
            collect_sections_from_list(arr, &mut out);
        }
    }
    out
}

fn extract_header_meta(
    root: &Value,
) -> (
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<String>,
) {
    // Returns (title, subtitle, artist_strapline, description, thumbnail_url, playlist_id)
    let hdr = root
        .pointer("/contents/twoColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents/0/musicResponsiveHeaderRenderer")
        .or_else(|| root.pointer("/header/musicDetailHeaderRenderer"))
        .or_else(|| root.pointer("/header/musicImmersiveHeaderRenderer"))
        .or_else(|| root.pointer("/header/musicHeaderRenderer"));
    let Some(h) = hdr else {
        return (String::new(), None, None, None, None, None);
    };
    let title = runs_text(h.get("title"));
    let raw_subtitle = runs_text(h.get("subtitle"));
    let strapline = runs_text(h.get("straplineTextOne"));
    let artist_opt = if !strapline.trim().is_empty() {
        Some(strapline.trim().to_string())
    } else {
        None
    };
    let subtitle = match (&artist_opt, raw_subtitle.trim().is_empty()) {
        (Some(art), false) if !raw_subtitle.contains(art.as_str()) => {
            format!("{art} • {raw_subtitle}")
        }
        (Some(art), true) => art.clone(),
        _ => raw_subtitle,
    };
    let desc = runs_text(h.get("description"));
    let thumb = best_thumbnail(h.get("thumbnail"));
    let pid = h
        .pointer("/buttons/1/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/playlistId")
        .or_else(|| h.pointer("/playButton/buttonRenderer/navigationEndpoint/watchEndpoint/playlistId"))
        .or_else(|| h.pointer("/buttons/0/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/playlistId"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    (
        title,
        if subtitle.is_empty() { None } else { Some(subtitle) },
        artist_opt,
        if desc.is_empty() { None } else { Some(desc) },
        thumb,
        pid,
    )
}

pub async fn fetch_home(cookie: Option<&str>) -> AppResult<YtmBrowsePage> {
    let body = innertube_web_remix("browse", json!({ "browseId": "FEmusic_home" }), cookie).await?;
    let sections = extract_sections(&body);
    Ok(YtmBrowsePage {
        title: "Головна".to_string(),
        subtitle: Some(if cookie.is_some() {
            "Персоналізована стрічка".to_string()
        } else {
            "Популярне на YouTube Music".to_string()
        }),
        description: None,
        thumbnail_url: None,
        playlist_id: None,
        browse_type: "home".to_string(),
        sections,
        tracks: Vec::new(),
    })
}

pub async fn fetch_explore_and_charts(cookie: Option<&str>) -> AppResult<YtmBrowsePage> {
    let mut sections = Vec::new();
    if let Ok(charts) =
        innertube_web_remix("browse", json!({ "browseId": "FEmusic_charts" }), cookie).await
    {
        sections.extend(extract_sections(&charts));
    }
    if let Ok(explore) =
        innertube_web_remix("browse", json!({ "browseId": "FEmusic_explore" }), cookie).await
    {
        sections.extend(extract_sections(&explore));
    }
    if sections.is_empty() {
        return Err(AppError::Audio(
            "Не вдалося завантажити топи та огляд YouTube Music.".to_string(),
        ));
    }
    Ok(YtmBrowsePage {
        title: "Топи й огляд".to_string(),
        subtitle: Some("Чарти, новинки, настрої та жанри".to_string()),
        description: None,
        thumbnail_url: None,
        playlist_id: None,
        browse_type: "explore".to_string(),
        sections,
        tracks: Vec::new(),
    })
}

pub async fn fetch_library(section: &str, cookie: &str) -> AppResult<YtmBrowsePage> {
    let (browse_id, label) = match section {
        "liked" => ("VLLM", "Вподобані треки"),
        "playlists" => ("FEmusic_liked_playlists", "Збережені плейлисти"),
        "albums" => ("FEmusic_liked_albums", "Збережені альбоми"),
        "artists" => ("FEmusic_library_corpus_track_artists", "Виконавці"),
        "history" => ("FEmusic_history", "Історія прослуховувань"),
        _ => ("VLLM", "Вподобані треки"),
    };
    let body = innertube_web_remix("browse", json!({ "browseId": browse_id }), Some(cookie)).await?;
    let sections = extract_sections(&body);
    let tracks: Vec<YtmItem> = if matches!(section, "liked" | "history") {
        sections
            .iter()
            .flat_map(|s| s.items.iter().cloned())
            .filter(|i| i.video_id.is_some())
            .collect()
    } else {
        Vec::new()
    };
    Ok(YtmBrowsePage {
        title: label.to_string(),
        subtitle: Some("Із вашого акаунту YouTube Music".to_string()),
        description: None,
        thumbnail_url: None,
        playlist_id: if section == "liked" {
            Some("LM".to_string())
        } else {
            None
        },
        browse_type: "library".to_string(),
        sections,
        tracks,
    })
}

pub async fn browse_page(browse_id: &str, cookie: Option<&str>) -> AppResult<YtmBrowsePage> {
    let bid = browse_id.trim();
    if bid.is_empty() {
        return Err(AppError::Audio("Порожній browseId".to_string()));
    }
    let body = innertube_web_remix("browse", json!({ "browseId": bid }), cookie).await?;
    let (title, subtitle, artist_strapline, description, thumbnail_url, playlist_id) =
        extract_header_meta(&body);
    let mut sections = extract_sections(&body);
    // Fill missing track artist & cover art on album pages (YT Music omits artist per track when uniform)
    if artist_strapline.is_some() || thumbnail_url.is_some() {
        for sec in &mut sections {
            for item in &mut sec.items {
                if let Some(ref art) = artist_strapline {
                    if item.artist.trim().is_empty() || item.artist == "YouTube Music" {
                        item.artist = art.clone();
                    }
                }
                if item.thumbnail_url.is_none() {
                    item.thumbnail_url = thumbnail_url.clone();
                }
            }
        }
    }
    let tracks: Vec<YtmItem> = sections
        .iter()
        .filter(|s| s.layout == "list")
        .flat_map(|s| s.items.iter().cloned())
        .filter(|i| i.video_id.is_some())
        .collect();
    let browse_type = if bid.starts_with("MPRE") {
        "album"
    } else if bid.starts_with("UC") {
        "artist"
    } else {
        "playlist"
    };
    Ok(YtmBrowsePage {
        title: if title.is_empty() {
            "Колекція".to_string()
        } else {
            title
        },
        subtitle,
        description,
        thumbnail_url,
        playlist_id,
        browse_type: browse_type.to_string(),
        sections,
        tracks,
    })
}

pub async fn search_rich(
    query: &str,
    filter: &str,
    cookie: Option<&str>,
) -> AppResult<YtmBrowsePage> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(YtmBrowsePage {
            title: "Пошук".to_string(),
            subtitle: None,
            description: None,
            thumbnail_url: None,
            playlist_id: None,
            browse_type: "search".to_string(),
            sections: Vec::new(),
            tracks: Vec::new(),
        });
    }
    let mut payload = json!({ "query": q });
    let params = match filter {
        "songs" => Some("EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D"),
        "albums" => Some("EgWKAQIYAWoKEAkQBRAKEAMQBA%3D%3D"),
        "artists" => Some("EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D"),
        "playlists" => Some("EgWKAQIoAWoKEAkQBRAKEAMQBA%3D%3D"),
        "videos" => Some("EgWKAQIQAWoKEAkQBRAKEAMQBA%3D%3D"),
        _ => None,
    };
    if let Some(p) = params {
        payload["params"] = Value::String(p.to_string());
    }
    let body = innertube_web_remix("search", payload, cookie).await?;
    let sections = extract_sections(&body);
    let tracks: Vec<YtmItem> = sections
        .iter()
        .flat_map(|s| s.items.iter().cloned())
        .filter(|i| i.video_id.is_some())
        .collect();
    Ok(YtmBrowsePage {
        title: format!("Пошук: {q}"),
        subtitle: None,
        description: None,
        thumbnail_url: None,
        playlist_id: None,
        browse_type: "search".to_string(),
        sections,
        tracks,
    })
}

pub async fn get_search_suggestions(query: &str, cookie: Option<&str>) -> AppResult<Vec<String>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let body = innertube_web_remix(
        "music/get_search_suggestions",
        json!({ "input": q }),
        cookie,
    )
    .await?;
    let mut out = Vec::new();
    if let Some(contents) = body.get("contents").and_then(|v| v.as_array()) {
        for sec in contents {
            if let Some(items) = sec
                .pointer("/searchSuggestionsSectionRenderer/contents")
                .and_then(|v| v.as_array())
            {
                for it in items {
                    let s = runs_text(it.pointer("/searchSuggestionRenderer/suggestion"));
                    if !s.is_empty() && !out.contains(&s) {
                        out.push(s);
                    }
                    if out.len() >= 8 {
                        return Ok(out);
                    }
                }
            }
        }
    }
    Ok(out)
}

pub async fn fetch_radio_queue(
    video_id: &str,
    playlist_id: Option<&str>,
    cookie: Option<&str>,
) -> AppResult<Vec<YtmItem>> {
    let vid = validate_video_id(video_id)?;
    let pid = playlist_id
        .filter(|p| !p.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("RDAMVM{vid}"));
    let body = innertube_web_remix(
        "next",
        json!({
            "videoId": vid,
            "playlistId": pid,
            "isAudioOnly": true,
        }),
        cookie,
    )
    .await?;

    let mut out = Vec::new();
    let arr = body
        .pointer("/contents/singleColumnMusicWatchNextResultsRenderer/tabbedRenderer/watchNextTabbedResultsRenderer/tabs/0/tabRenderer/content/musicQueueRenderer/content/playlistPanelRenderer/contents")
        .and_then(|v| v.as_array());
    if let Some(items) = arr {
        for entry in items.iter().take(30) {
            let Some(p) = entry.get("playlistPanelVideoRenderer") else {
                continue;
            };
            let Some(raw_id) = p.get("videoId").and_then(|v| v.as_str()) else {
                continue;
            };
            let Ok(v_id) = validate_video_id(raw_id) else {
                continue;
            };
            let title = runs_text(p.get("title"));
            let artist = runs_text(p.get("shortBylineText"));
            let dur_ms = parse_duration_ms(&runs_text(p.get("lengthText")));
            out.push(YtmItem {
                id: v_id.to_string(),
                video_id: Some(v_id.to_string()),
                browse_id: None,
                playlist_id: Some(pid.clone()),
                title: if title.is_empty() {
                    "Untitled".to_string()
                } else {
                    title
                },
                subtitle: artist.clone(),
                artist: if artist.is_empty() {
                    "YouTube Music".to_string()
                } else {
                    artist
                },
                album: None,
                album_browse_id: None,
                artist_browse_id: None,
                duration_ms: dur_ms,
                thumbnail_url: best_thumbnail(p.get("thumbnail")),
                item_type: "song".to_string(),
                is_explicit: false,
            });
        }
    }
    Ok(out)
}

pub async fn set_like_status(video_id: &str, liked: bool, cookie: &str) -> AppResult<()> {
    let vid = validate_video_id(video_id)?;
    let endpoint = if liked {
        "like/like"
    } else {
        "like/removelike"
    };
    let _ = innertube_web_remix(endpoint, json!({ "target": { "videoId": vid } }), Some(cookie))
        .await?;
    Ok(())
}

pub async fn verify_cookie_header_session(cookie: &str) -> AppResult<YtAuthStatus> {
    let res = innertube_web_remix("account/account_menu", json!({}), Some(cookie)).await;
    match res {
        Ok(body) => {
            let hdr = body.pointer(
                "/actions/0/openPopupAction/popup/multiPageMenuRenderer/header/activeAccountHeaderRenderer",
            );
            let name = hdr
                .map(|h| runs_text(h.get("accountName")))
                .filter(|s| !s.is_empty());
            let handle = hdr
                .map(|h| runs_text(h.get("channelHandle")))
                .filter(|s| !s.is_empty());
            let avatar = hdr.and_then(|h| best_thumbnail(h.get("accountPhoto")));
            let body_str = body.to_string();
            let premium = body_str.contains("Music Premium")
                || body_str.contains("YouTube Premium")
                || body_str.contains("unlimited");
            if name.is_some() || handle.is_some() {
                let display = name.clone().or_else(|| handle.clone()).unwrap_or_default();
                return Ok(YtAuthStatus {
                    authenticated: true,
                    premium_audio: premium,
                    account_name: name,
                    account_handle: handle,
                    avatar_url: avatar,
                    detail: if premium {
                        format!("Увійшли як {display} · Premium активний")
                    } else {
                        format!("Увійшли як {display}")
                    },
                });
            }
            Ok(YtAuthStatus {
                authenticated: false,
                premium_audio: false,
                detail: "Cookies збережено, але сесія не підтверджена (увійдіть повторно)."
                    .to_string(),
                ..Default::default()
            })
        }
        Err(e) => Ok(YtAuthStatus {
            authenticated: false,
            premium_audio: false,
            detail: format!("Помилка перевірки сесії: {e}"),
            ..Default::default()
        }),
    }
}

pub async fn check_account_session(
    cookie_header: Option<&str>,
    fallback_auth: Option<&YtAuthConfig>,
) -> AppResult<YtAuthStatus> {
    if let Some(cookie) = cookie_header.filter(|c| !c.trim().is_empty()) {
        return verify_cookie_header_session(cookie).await;
    }

    if let Some(cfg) = fallback_auth {
        return check_ytmusic_auth(cfg.clone()).await;
    }

    Ok(YtAuthStatus {
        authenticated: false,
        premium_audio: false,
        detail: "Анонімний режим (без входу в акаунт)".to_string(),
        ..Default::default()
    })
}

async fn resolve_ios_player_stream(
    video_id: &str,
    cookie_header: Option<&str>,
) -> AppResult<YtStreamInfo> {
    let vd = get_visitor_data().await;
    let mut client = json!({
        "clientName": "IOS",
        "clientVersion": IOS_CLIENT_VERSION,
        "deviceMake": "Apple",
        "deviceModel": "iPhone16,2",
        "osName": "iPhone",
        "osVersion": "18.3.2.22D82",
        "hl": "en",
        "gl": "US",
    });
    if !vd.is_empty() {
        client["visitorData"] = Value::String(vd.clone());
    }

    let mut req = shared_client()
        .post("https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false")
        .header("User-Agent", IOS_USER_AGENT)
        .header("X-YouTube-Client-Name", "5")
        .header("X-YouTube-Client-Version", IOS_CLIENT_VERSION);
    if !vd.is_empty() {
        req = req.header("X-Goog-Visitor-Id", &vd);
    }
    if let Some(cookie) = cookie_header.filter(|c| !c.trim().is_empty()) {
        req = req.header("Cookie", cookie);
        if let Some(sapisid) = extract_sapisid(cookie) {
            req = req.header("Authorization", build_sapisidhash(&sapisid, MUSIC_ORIGIN));
        }
    }

    let resp = req
        .json(&json!({
            "context": { "client": client },
            "videoId": video_id,
            "contentCheckOk": true,
            "racyCheckOk": true,
        }))
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("IOS player error: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!(
            "IOS player HTTP {}",
            resp.status()
        )));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("IOS player JSON error: {e}")))?;

    let status = body
        .pointer("/playabilityStatus/status")
        .and_then(|v| v.as_str())
        .unwrap_or("UNKNOWN");
    if status != "OK" {
        let reason = body
            .pointer("/playabilityStatus/reason")
            .and_then(|v| v.as_str())
            .unwrap_or(status);
        return Err(AppError::Audio(format!("Трек недоступний: {reason}")));
    }

    let best_audio = body
        .pointer("/streamingData/adaptiveFormats")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            let candidates: Vec<&Value> = arr
                .iter()
                .filter(|f| {
                    f.get("mimeType")
                        .and_then(|m| m.as_str())
                        .map(|m| m.starts_with("audio/"))
                        .unwrap_or(false)
                        && f.get("url").and_then(|u| u.as_str()).is_some()
                })
                .collect();
            candidates
                .iter()
                .find(|f| f.get("itag").and_then(|i| i.as_u64()) == Some(141))
                .or_else(|| {
                    candidates
                        .iter()
                        .find(|f| f.get("itag").and_then(|i| i.as_u64()) == Some(251))
                })
                .or_else(|| {
                    candidates
                        .iter()
                        .max_by_key(|f| f.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0))
                })
                .copied()
        })
        .ok_or_else(|| AppError::Audio("Аудіопотік не знайдено у відповіді player".to_string()))?;

    let stream_url = best_audio
        .get("url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let bitrate_kbps = best_audio
        .get("bitrate")
        .and_then(|v| v.as_u64())
        .map(|b| (b / 1000) as u32);
    let vd_meta = body.get("videoDetails");
    let duration_ms = vd_meta
        .and_then(|m| m.get("lengthSeconds"))
        .and_then(|s| s.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
        * 1000;

    Ok(YtStreamInfo {
        video_id: video_id.to_string(),
        title: vd_meta
            .and_then(|m| m.get("title"))
            .and_then(|s| s.as_str())
            .unwrap_or("YT Music Track")
            .to_string(),
        artist: vd_meta
            .and_then(|m| m.get("author"))
            .and_then(|s| s.as_str())
            .unwrap_or("YouTube Music")
            .to_string(),
        duration_ms,
        thumbnail_url: vd_meta
            .and_then(|m| m.get("thumbnail"))
            .and_then(|t| best_thumbnail(Some(t)))
            .or_else(|| Some(format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"))),
        stream_url,
        user_agent: Some(IOS_USER_AGENT.to_string()),
        http_headers: None,
        bitrate_kbps,
    })
}

#[cfg(not(target_os = "android"))]
fn apply_ytdlp_auth_args(
    cmd: &mut std::process::Command,
    auth: Option<&YtAuthConfig>,
    stored_cookies_file: Option<&Path>,
) {
    if let Some(cfg) = auth {
        match cfg.auth_mode.as_str() {
            "browser_cookies" => {
                if let Ok(browser) = validate_browser_name(&cfg.browser) {
                    cmd.args(["--cookies-from-browser", browser]);
                    return;
                }
            }
            "cookies_file" => {
                if let Some(ref p) = cfg.cookies_path {
                    let trimmed = p.trim();
                    if !trimmed.is_empty() && Path::new(trimmed).exists() {
                        cmd.args(["--cookies", trimmed]);
                        return;
                    }
                }
            }
            _ => {}
        }
    }
    if let Some(p) = stored_cookies_file {
        if p.exists() {
            cmd.args(["--cookies", &p.to_string_lossy()]);
        }
    }
}

#[cfg(not(target_os = "android"))]
fn find_ytdlp_bin() -> Option<std::path::PathBuf> {
    if let Ok(status) = std::process::Command::new("yt-dlp")
        .arg("--version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
    {
        if status.success() {
            return Some(std::path::PathBuf::from("yt-dlp"));
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let local = std::path::PathBuf::from(home).join(".local/bin/yt-dlp");
        if local.exists() {
            return Some(local);
        }
    }
    None
}

#[cfg(not(target_os = "android"))]
fn resolve_ytdlp_stream_sync(
    video_id: &str,
    auth: Option<&YtAuthConfig>,
    stored_cookies_file: Option<&Path>,
) -> AppResult<YtStreamInfo> {
    let bin = find_ytdlp_bin()
        .ok_or_else(|| AppError::Audio("yt-dlp не знайдено на цьому пристрої.".to_string()))?;
    let watch_url = format!("{MUSIC_ORIGIN}/watch?v={video_id}");
    let is_auth = auth.map(|a| a.auth_mode != "none").unwrap_or(false)
        || stored_cookies_file.map(|p| p.exists()).unwrap_or(false);
    let fmt = if is_auth {
        "bestaudio[abr>=192]/141/251/bestaudio"
    } else {
        "bestaudio"
    };
    let mut cmd = std::process::Command::new(bin);
    cmd.args(["-f", fmt, "--dump-single-json", "--no-playlist", "--no-warnings"]);
    apply_ytdlp_auth_args(&mut cmd, auth, stored_cookies_file);
    cmd.arg(&watch_url);

    let out = cmd
        .output()
        .map_err(|e| AppError::Audio(format!("Не вдалося запустити yt-dlp: {e}")))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(AppError::Audio(format!("yt-dlp помилка потоку: {stderr}")));
    }
    let body: Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| AppError::Audio(format!("yt-dlp JSON error: {e}")))?;
    let stream_url = body
        .get("url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if !stream_url.starts_with("http://") && !stream_url.starts_with("https://") {
        return Err(AppError::Audio("yt-dlp повернув некоректний URL".to_string()));
    }
    let mut ua: Option<String> = None;
    let mut extra_hdrs = String::new();
    if let Some(hdrs) = body.get("http_headers").and_then(|v| v.as_object()) {
        for (k, v) in hdrs {
            if let Some(val) = v.as_str() {
                if k.eq_ignore_ascii_case("user-agent") {
                    ua = Some(val.to_string());
                } else {
                    extra_hdrs.push_str(&format!("{k}: {val}\r\n"));
                }
            }
        }
    }
    Ok(YtStreamInfo {
        video_id: video_id.to_string(),
        title: body
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("YT Music Track")
            .to_string(),
        artist: body
            .get("artist")
            .or_else(|| body.get("uploader"))
            .and_then(|v| v.as_str())
            .unwrap_or("YouTube Music")
            .to_string(),
        duration_ms: body
            .get("duration")
            .and_then(|v| v.as_f64())
            .map(|d| (d * 1000.0) as u64)
            .unwrap_or(0),
        thumbnail_url: body
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        stream_url,
        user_agent: ua,
        http_headers: if extra_hdrs.is_empty() {
            None
        } else {
            Some(extra_hdrs)
        },
        bitrate_kbps: body
            .get("abr")
            .and_then(|v| v.as_f64())
            .map(|b| b as u32),
    })
}

async fn search_piped(
    query: &str,
    filter: &str,
    piped_instance: &str,
) -> AppResult<Vec<YtMusicItem>> {
    let base = piped_instance.trim().trim_end_matches('/');
    let base = if base.starts_with("http://") || base.starts_with("https://") {
        base
    } else {
        DEFAULT_PIPED_INSTANCE
    };
    let piped_filter = match filter {
        "albums" => "music_albums",
        "playlists" => "music_playlists",
        "all" => "all",
        _ => "music_songs",
    };
    let resp = shared_client()
        .get(format!("{base}/search"))
        .query(&[("q", query), ("filter", piped_filter)])
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("Piped search failed: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!("Piped HTTP {}", resp.status())));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Piped JSON error: {e}")))?;
    let mut out = Vec::new();
    if let Some(items) = body.get("items").and_then(|v| v.as_array()) {
        for item in items.iter().take(15) {
            let url = item.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let Some((_, rest)) = url.split_once("v=") else {
                continue;
            };
            let id = rest.split('&').next().unwrap_or(rest).trim();
            if validate_video_id(id).is_err() {
                continue;
            }
            out.push(YtMusicItem {
                video_id: id.to_string(),
                title: item
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Untitled")
                    .to_string(),
                artist: item
                    .get("uploaderName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("YouTube Music")
                    .to_string(),
                album: None,
                duration_ms: item
                    .get("duration")
                    .and_then(|v| v.as_i64())
                    .filter(|&d| d > 0)
                    .map(|d| (d as u64) * 1000),
                thumbnail_url: item
                    .get("thumbnail")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string()),
                item_type: item
                    .get("type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("stream")
                    .to_string(),
            });
        }
    }
    Ok(out)
}

async fn resolve_piped_stream(video_id: &str, piped_instance: &str) -> AppResult<YtStreamInfo> {
    let base = piped_instance.trim().trim_end_matches('/');
    let base = if base.starts_with("http://") || base.starts_with("https://") {
        base
    } else {
        DEFAULT_PIPED_INSTANCE
    };
    let resp = shared_client()
        .get(format!("{base}/streams/{video_id}"))
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("Piped stream error: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!("Piped streams HTTP {}", resp.status())));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Piped stream JSON error: {e}")))?;
    let best_audio = body
        .get("audioStreams")
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            arr.iter()
                .filter(|s| s.get("url").and_then(|u| u.as_str()).is_some())
                .max_by_key(|s| s.get("bitrate").and_then(|b| b.as_u64()).unwrap_or(0))
        })
        .ok_or_else(|| AppError::Audio("Аудіопотік не знайдено у відповіді Piped".to_string()))?;
    Ok(YtStreamInfo {
        video_id: video_id.to_string(),
        title: body
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("YT Music Track")
            .to_string(),
        artist: body
            .get("uploader")
            .and_then(|v| v.as_str())
            .unwrap_or("YouTube Music")
            .to_string(),
        duration_ms: body.get("duration").and_then(|v| v.as_u64()).unwrap_or(0) * 1000,
        thumbnail_url: body
            .get("thumbnailUrl")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
        stream_url: best_audio
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        user_agent: None,
        http_headers: None,
        bitrate_kbps: best_audio
            .get("bitrate")
            .and_then(|v| v.as_u64())
            .map(|b| (b / 1000) as u32),
    })
}

/// Legacy flat search helper used by the cover scraper & existing commands; now powered by native InnerTube!
pub async fn search_ytmusic(
    query: &str,
    filter: &str,
    provider: &str,
    piped_instance: &str,
    auth: Option<YtAuthConfig>,
) -> AppResult<Vec<YtMusicItem>> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    if provider == "piped" {
        return search_piped(q, filter, piped_instance).await;
    }
    let cookie = auth
        .as_ref()
        .filter(|a| a.auth_mode == "cookies_file")
        .and_then(|a| a.cookies_path.as_deref())
        .and_then(load_cookie_header_from_file);
    if let Ok(page) = search_rich(q, filter, cookie.as_deref()).await {
        let mut flat = Vec::new();
        for s in page.sections {
            for it in s.items {
                if let Some(vid) = it.video_id.or(it.browse_id) {
                    flat.push(YtMusicItem {
                        video_id: vid,
                        title: it.title,
                        artist: it.artist,
                        album: it.album,
                        duration_ms: it.duration_ms,
                        thumbnail_url: it.thumbnail_url,
                        item_type: it.item_type,
                    });
                }
            }
        }
        if !flat.is_empty() {
            return Ok(flat);
        }
    }
    search_piped(q, filter, piped_instance).await
}

async fn fetch_fresh_visitor_data() -> Option<String> {
    let cell = VISITOR_DATA.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cell.lock() {
        if let Some(ref vd) = *g {
            if !vd.is_empty() {
                return Some(vd.clone());
            }
        }
    }
    let resp = shared_client()
        .post("https://youtubei.googleapis.com/youtubei/v1/visitor_id?prettyPrint=false")
        .header("User-Agent", "Mozilla/5.0")
        .json(&json!({
            "context": {
                "client": {
                    "clientName": "WEB",
                    "clientVersion": "2.20250201.00.00",
                    "hl": "en",
                    "gl": "US",
                }
            }
        }))
        .send()
        .await
        .ok()?;
    let body: Value = resp.json().await.ok()?;
    let vd = body
        .get("responseContext")
        .and_then(|rc| rc.get("visitorData"))
        .and_then(|s| s.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())?;
    if let Ok(mut g) = cell.lock() {
        *g = Some(vd.clone());
    }
    Some(vd)
}

/// Fast native InnerTube `VISIONOS` + `visitor_id` stream resolver (Metrolist / Limusic pattern).
/// Returns direct opus/webm audio URLs with zero `yt-dlp` subprocess overhead (~0.12–0.5s cold, 0ms cached).
pub async fn resolve_visionos_stream(video_id: &str) -> AppResult<YtStreamInfo> {
    let vid = validate_video_id(video_id)?;
    let cache = STREAM_URL_CACHE.get_or_init(|| Mutex::new(std::collections::HashMap::new()));
    if let Ok(g) = cache.lock() {
        if let Some((stored_at, info)) = g.get(vid) {
            if stored_at.elapsed().as_secs() < STREAM_CACHE_TTL_SECS {
                return Ok(info.clone());
            }
        }
    }

    let vd = fetch_fresh_visitor_data().await.unwrap_or_default();
    let mut client_ctx = json!({
        "clientName": "VISIONOS",
        "clientVersion": "0.1",
        "deviceMake": "Apple",
        "deviceModel": "RealityDevice14,1",
        "osName": "visionOS",
        "osVersion": "1.3.21O771",
        "hl": "en",
        "gl": "US",
    });
    if !vd.is_empty() {
        client_ctx["visitorData"] = Value::String(vd.clone());
    }
    let mut req = shared_client()
        .post("https://youtubei.googleapis.com/youtubei/v1/player?prettyPrint=false")
        .header("User-Agent", VISIONOS_USER_AGENT)
        .json(&json!({
            "videoId": vid,
            "context": { "client": client_ctx },
            "contentCheckOk": true,
            "racyCheckOk": true,
        }));
    if !vd.is_empty() {
        req = req.header("X-Goog-Visitor-Id", &vd);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("VISIONOS player request failed: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::Audio(format!("VISIONOS player HTTP {}", resp.status())));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("VISIONOS player JSON error: {e}")))?;

    let status = body
        .pointer("/playabilityStatus/status")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if status != "OK" {
        let reason = body
            .pointer("/playabilityStatus/reason")
            .and_then(|v| v.as_str())
            .unwrap_or("UNPLAYABLE");
        return Err(AppError::Audio(format!("VISIONOS {status}: {reason}")));
    }

    let formats = body
        .pointer("/streamingData/adaptiveFormats")
        .and_then(|v| v.as_array())
        .ok_or_else(|| AppError::Audio("VISIONOS missing adaptiveFormats".to_string()))?;

    let prefer_mp4 = !crate::audio::decoder::ffmpeg_available();
    let mut best: Option<(u8, u64, String, u32)> = None;
    for f in formats {
        let mime = f.get("mimeType").and_then(|v| v.as_str()).unwrap_or("");
        if !mime.starts_with("audio/") {
            continue;
        }
        let Some(url) = f.get("url").and_then(|v| v.as_str()) else {
            continue;
        };
        if !url.starts_with("http://") && !url.starts_with("https://") {
            continue;
        }
        let pref_score = if prefer_mp4 {
            // Pure-Rust Symphonia decodes MP4/AAC (itag 140/141) natively without ffmpeg!
            if mime.contains("mp4") || matches!(f.get("itag").and_then(|v| v.as_u64()), Some(140) | Some(141)) {
                2u8
            } else if mime.contains("opus") {
                0u8
            } else {
                1u8
            }
        } else if mime.contains("opus") || f.get("itag").and_then(|v| v.as_u64()) == Some(251) {
            2u8
        } else {
            1u8
        };
        let bitrate = f.get("bitrate").and_then(|v| v.as_u64()).unwrap_or(0);
        let key = (pref_score, bitrate);
        let replace = match best {
            Some((bo, bb, _, _)) => key > (bo, bb),
            None => true,
        };
        if replace {
            best = Some((
                pref_score,
                bitrate,
                url.to_string(),
                (bitrate / 1000).max(64) as u32,
            ));
        }
    }

    let (_, _, stream_url, bitrate_kbps) =
        best.ok_or_else(|| AppError::Audio("VISIONOS returned no direct audio URLs".to_string()))?;

    let details = body.get("videoDetails");
    let title = details
        .and_then(|d| d.get("title"))
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube Music")
        .to_string();
    let artist = details
        .and_then(|d| d.get("author"))
        .and_then(|v| v.as_str())
        .unwrap_or("YouTube Music")
        .to_string();
    let duration_ms = details
        .and_then(|d| d.get("lengthSeconds"))
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0)
        * 1000;
    let thumbnail_url = details.and_then(|d| best_thumbnail(d.get("thumbnail")));

    let info = YtStreamInfo {
        video_id: vid.to_string(),
        title,
        artist,
        duration_ms,
        thumbnail_url,
        stream_url,
        user_agent: Some(VISIONOS_USER_AGENT.to_string()),
        http_headers: None,
        bitrate_kbps: Some(bitrate_kbps),
    };

    if let Ok(mut g) = cache.lock() {
        if g.len() >= STREAM_CACHE_MAX_ENTRIES {
            g.clear();
        }
        g.insert(vid.to_string(), (std::time::Instant::now(), info.clone()));
    }
    crate::logger::log_line(
        "INFO",
        "ytm",
        &format!("VISIONOS resolved {vid} ({bitrate_kbps}k)"),
    );
    Ok(info)
}

/// Fast native InnerTube `VISIONOS` resolver with anonymous `yt-dlp`, `IOS`, and `Piped` fallbacks.
pub async fn resolve_ytmusic_stream(
    video_id: &str,
    provider: &str,
    piped_instance: &str,
    auth: Option<YtAuthConfig>,
) -> AppResult<YtStreamInfo> {
    resolve_ytmusic_stream_full(video_id, provider, piped_instance, None, auth, None).await
}

pub async fn resolve_ytmusic_stream_full(
    video_id: &str,
    provider: &str,
    piped_instance: &str,
    cookie_header: Option<&str>,
    auth: Option<YtAuthConfig>,
    stored_cookies_file: Option<&Path>,
) -> AppResult<YtStreamInfo> {
    let vid = validate_video_id(video_id)?;
    if provider == "piped" {
        return resolve_piped_stream(vid, piped_instance).await;
    }
    if provider == "ytdlp" {
        #[cfg(not(target_os = "android"))]
        {
            let owned = vid.to_string();
            let cf = stored_cookies_file.map(|p| p.to_path_buf());
            return tauri::async_runtime::spawn_blocking(move || {
                resolve_ytdlp_stream_sync(&owned, auth.as_ref(), cf.as_deref())
            })
            .await
            .map_err(|e| AppError::Audio(format!("yt-dlp task error: {e}")))?;
        }
        #[cfg(target_os = "android")]
        {
            return resolve_ios_player_stream(vid, cookie_header).await;
        }
    }

    // Primary on ALL platforms (Metrolist / Limusic pattern): native InnerTube VISIONOS + visitor_id + TTL cache!
    match resolve_visionos_stream(vid).await {
        Ok(info) => return Ok(info),
        Err(e) => {
            crate::logger::log_line(
                "WARN",
                "ytm",
                &format!("VISIONOS failed for {vid}: {e}"),
            );
        }
    }

    // Secondary on desktop: anonymous yt-dlp (no cookies)
    #[cfg(not(target_os = "android"))]
    {
        let owned = vid.to_string();
        if let Ok(Ok(info)) = tauri::async_runtime::spawn_blocking(move || {
            resolve_ytdlp_stream_sync(&owned, None, None)
        })
        .await
        {
            return Ok(info);
        }
    }
    let _ = (auth, stored_cookies_file);

    // Tertiary: native InnerTube IOS player
    if let Ok(info) = resolve_ios_player_stream(vid, cookie_header).await {
        return Ok(info);
    }

    // Quaternary: Piped API
    resolve_piped_stream(vid, piped_instance).await
}

/// Synchronous wrapper invoked by `AudioEngine` when lazily resolving queued `ytm://` tracks.
pub fn resolve_ytmusic_stream_blocking(
    video_id: &str,
    cookie_header: Option<&str>,
    stored_cookies_file: Option<&Path>,
) -> AppResult<(String, Option<String>, Option<String>)> {
    let vid = validate_video_id(video_id)?;
    let info = tauri::async_runtime::block_on(resolve_ytmusic_stream_full(
        vid,
        "auto",
        DEFAULT_PIPED_INSTANCE,
        cookie_header,
        None,
        stored_cookies_file,
    ))?;
    Ok((info.stream_url, info.user_agent, info.http_headers))
}

pub async fn check_ytmusic_auth(auth: YtAuthConfig) -> AppResult<YtAuthStatus> {
    if auth.auth_mode == "none" {
        return Ok(YtAuthStatus {
            authenticated: false,
            premium_audio: false,
            detail: "Анонімний режим (без входу в акаунт)".to_string(),
            ..Default::default()
        });
    }
    if auth.auth_mode == "cookies_file" {
        let p = auth.cookies_path.as_deref().unwrap_or("").trim();
        if let Some(cookie) = load_cookie_header_from_file(p) {
            return verify_cookie_header_session(&cookie).await;
        }
        return Ok(YtAuthStatus {
            authenticated: false,
            premium_audio: false,
            detail: "Файл cookies.txt не знайдено або він не містить YouTube cookies.".to_string(),
            ..Default::default()
        });
    }
    #[cfg(target_os = "android")]
    {
        Ok(YtAuthStatus {
            authenticated: false,
            premium_audio: false,
            detail: "Cookie-авторизація через браузер доступна на desktop версії.".to_string(),
            ..Default::default()
        })
    }
    #[cfg(not(target_os = "android"))]
    {
        validate_browser_name(&auth.browser)?;
        tauri::async_runtime::spawn_blocking(move || {
            let Some(bin) = find_ytdlp_bin() else {
                return Ok(YtAuthStatus {
                    authenticated: false,
                    premium_audio: false,
                    detail: "yt-dlp не знайдено на пристрої.".to_string(),
                    ..Default::default()
                });
            };
            let mut cmd = std::process::Command::new(bin);
            cmd.args(["-F", "--no-warnings", "--no-playlist"]);
            apply_ytdlp_auth_args(&mut cmd, Some(&auth), None);
            cmd.arg("https://music.youtube.com/watch?v=dQw4w9WgXcQ");
            match cmd.output() {
                Ok(out) if out.status.success() => {
                    let text = String::from_utf8_lossy(&out.stdout);
                    let premium = text.contains("141") || text.contains("256k");
                    Ok(YtAuthStatus {
                        authenticated: true,
                        premium_audio: premium,
                        detail: if premium {
                            "Сесія активна · Доступне High-Bitrate / Premium аудіо".to_string()
                        } else {
                            "Сесія активна (стандартний аудіопотік)".to_string()
                        },
                        ..Default::default()
                    })
                }
                Ok(out) => {
                    let err = String::from_utf8_lossy(&out.stderr);
                    Ok(YtAuthStatus {
                        authenticated: false,
                        premium_audio: false,
                        detail: format!(
                            "Не вдалося підтвердити сесію: {}",
                            err.lines().next().unwrap_or("помилка")
                        ),
                        ..Default::default()
                    })
                }
                Err(e) => Ok(YtAuthStatus {
                    authenticated: false,
                    premium_audio: false,
                    detail: format!("Помилка запуску yt-dlp: {e}"),
                    ..Default::default()
                }),
            }
        })
        .await
        .map_err(|e| AppError::Audio(format!("Auth task error: {e}")))?
    }
}

pub fn open_ytmusic_login_browser() -> AppResult<()> {
    let url = MUSIC_ORIGIN;
    #[cfg(target_os = "linux")]
    let res = std::process::Command::new("xdg-open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let res = std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn();
    #[cfg(target_os = "macos")]
    let res = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "android")]
    let res: std::io::Result<std::process::Child> = Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "Open music.youtube.com in your Android browser",
    ));
    res.map(|_| ())
        .map_err(|e| AppError::Audio(format!("Не вдалося відкрити браузер: {e}")))
}

pub async fn download_ytmusic_track(
    video_id: &str,
    output_dir: &str,
    bitrate_kbps: u32,
    auth: Option<YtAuthConfig>,
    stored_cookies_file: Option<std::path::PathBuf>,
) -> AppResult<String> {
    let vid = validate_video_id(video_id)?.to_string();
    let dir = output_dir.trim().to_string();
    if dir.is_empty() {
        return Err(AppError::Audio("Не вказано папку для завантаження.".to_string()));
    }
    #[cfg(target_os = "android")]
    {
        let _ = (vid, dir, bitrate_kbps, auth, stored_cookies_file);
        return Err(AppError::Audio(
            "Локальне завантаження через yt-dlp доступне на desktop.".to_string(),
        ));
    }
    #[cfg(not(target_os = "android"))]
    {
        let br = bitrate_kbps.clamp(64, 256);
        tauri::async_runtime::spawn_blocking(move || {
            let bin = find_ytdlp_bin()
                .ok_or_else(|| AppError::Audio("yt-dlp не знайдено на цьому пристрої.".to_string()))?;
            std::fs::create_dir_all(&dir)?;
            let out_tmpl = format!("{dir}/%(artist,uploader)s - %(title)s.%(ext)s");
            let watch_url = format!("{MUSIC_ORIGIN}/watch?v={vid}");
            let mut cmd = std::process::Command::new(bin);
            cmd.args([
                "-x",
                "--audio-format",
                "opus",
                "--audio-quality",
                &format!("{br}K"),
                "--embed-thumbnail",
                "--add-metadata",
                "--no-playlist",
                "--no-warnings",
                "--print",
                "after_move:filepath",
                "-o",
                &out_tmpl,
            ]);
            apply_ytdlp_auth_args(&mut cmd, auth.as_ref(), stored_cookies_file.as_deref());
            cmd.arg(&watch_url);

            let out = cmd
                .output()
                .map_err(|e| AppError::Audio(format!("Не вдалося запустити yt-dlp: {e}")))?;
            if !out.status.success() {
                let stderr = String::from_utf8_lossy(&out.stderr);
                return Err(AppError::Audio(format!("Помилка завантаження: {stderr}")));
            }
            let saved = String::from_utf8_lossy(&out.stdout)
                .lines()
                .last()
                .unwrap_or(&dir)
                .trim()
                .to_string();
            Ok(saved)
        })
        .await
        .map_err(|e| AppError::Audio(format!("Download task error: {e}")))?
    }
}
