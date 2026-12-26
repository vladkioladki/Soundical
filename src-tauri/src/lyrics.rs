use crate::error::{AppError, AppResult};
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
    pub source: String, // "local_lrc" | "lrclib" | "none"
    pub synced: bool,
    pub lines: Vec<LyricLine>,
    pub raw_text: String,
}

/// Loads a sibling `<track_stem>.lrc` file if it exists next to `audio_path`.
pub fn load_local_lrc(audio_path: &Path) -> Option<LyricsResult> {
    let lrc_path = audio_path.with_extension("lrc");
    if !lrc_path.exists() {
        return None;
    }
    let content = std::fs::read_to_string(&lrc_path).ok()?;
    Some(parse_lrc(&content, "local_lrc"))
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
            // Skip metadata headers like [ar:Artist] or [ti:Title]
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

pub async fn fetch_lrclib(artist: &str, title: &str) -> AppResult<LyricsResult> {
    let client = reqwest::Client::builder()
        .user_agent("Soundical/0.1.0")
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|e| AppError::Audio(format!("HTTP error: {e}")))?;

    let resp = client
        .get("https://lrclib.net/api/get")
        .query(&[("artist_name", artist), ("track_name", title)])
        .send()
        .await
        .map_err(|e| AppError::Audio(format!("Lyrics fetch failed: {e}")))?;

    if !resp.status().is_success() {
        return Ok(LyricsResult {
            source: "none".to_string(),
            synced: false,
            lines: Vec::new(),
            raw_text: String::new(),
        });
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| AppError::Audio(format!("Lyrics parse failed: {e}")))?;

    if let Some(synced_lrc) = json.get("syncedLyrics").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
        return Ok(parse_lrc(synced_lrc, "lrclib"));
    }

    if let Some(plain) = json.get("plainLyrics").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
        return Ok(LyricsResult {
            source: "lrclib".to_string(),
            synced: false,
            lines: Vec::new(),
            raw_text: plain.to_string(),
        });
    }

    Ok(LyricsResult {
        source: "none".to_string(),
        synced: false,
        lines: Vec::new(),
        raw_text: String::new(),
    })
}
