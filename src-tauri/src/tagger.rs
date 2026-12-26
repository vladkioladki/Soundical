use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::Track;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::prelude::Accessor;
use lofty::probe::Probe;
use lofty::tag::Tag;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagPatch {
    pub track_id: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub track_number: Option<i32>,
    pub disc_number: Option<i32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagDiffRow {
    pub track_id: String,
    pub file_path: String,
    pub old_title: String,
    pub new_title: String,
    pub old_artist: String,
    pub new_artist: String,
    pub old_track_number: Option<i32>,
    pub new_track_number: Option<i32>,
    pub old_disc_number: i32,
    pub new_disc_number: i32,
    pub changed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyTagsReport {
    pub updated_db: usize,
    pub written_files: usize,
    pub file_errors: Vec<String>,
    pub write_to_files: bool,
}

pub fn preview_auto_number(tracks: &[Track], start: i32, disc_number: i32) -> Vec<TagDiffRow> {
    tracks
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let new_num = start + i as i32;
            let changed = t.track_number != Some(new_num) || t.disc_number != disc_number;
            TagDiffRow {
                track_id: t.id.clone(),
                file_path: t.file_path.clone(),
                old_title: t.title.clone(),
                new_title: t.title.clone(),
                old_artist: t.artist.clone().unwrap_or_default(),
                new_artist: t.artist.clone().unwrap_or_default(),
                old_track_number: t.track_number,
                new_track_number: Some(new_num),
                old_disc_number: t.disc_number,
                new_disc_number: disc_number,
                changed,
            }
        })
        .collect()
}

pub fn preview_find_replace(
    tracks: &[Track],
    field: &str,
    find: &str,
    replace: &str,
    use_regex: bool,
) -> AppResult<Vec<TagDiffRow>> {
    if find.is_empty() {
        return Ok(Vec::new());
    }
    let re = if use_regex {
        Some(Regex::new(find).map_err(|e| AppError::Audio(format!("Invalid regex: {e}")))?)
    } else {
        None
    };

    let apply = |input: &str| -> String {
        if let Some(ref regex) = re {
            regex.replace_all(input, replace).to_string()
        } else {
            input.replace(find, replace)
        }
    };

    let rows = tracks
        .iter()
        .map(|t| {
            let old_artist = t.artist.clone().unwrap_or_default();
            let (new_title, new_artist) = match field {
                "artist" => (t.title.clone(), apply(&old_artist)),
                "both" => (apply(&t.title), apply(&old_artist)),
                _ => (apply(&t.title), old_artist.clone()),
            };
            let changed = new_title != t.title || new_artist != old_artist;
            TagDiffRow {
                track_id: t.id.clone(),
                file_path: t.file_path.clone(),
                old_title: t.title.clone(),
                new_title,
                old_artist,
                new_artist,
                old_track_number: t.track_number,
                new_track_number: t.track_number,
                old_disc_number: t.disc_number,
                new_disc_number: t.disc_number,
                changed,
            }
        })
        .collect();
    Ok(rows)
}

/// Parses `{track}`, `{artist}`, `{title}` placeholders from a filename stem.
pub fn preview_filename_to_tags(tracks: &[Track], pattern: &str) -> AppResult<Vec<TagDiffRow>> {
    let mut regex_str = String::from("^");
    let mut rest = pattern;
    let mut groups: Vec<&str> = Vec::new();

    while let Some(start) = rest.find('{') {
        regex_str.push_str(&regex::escape(&rest[..start]));
        if let Some(end) = rest[start..].find('}') {
            let token = &rest[start + 1..start + end];
            match token {
                "track" => {
                    regex_str.push_str(r"(?P<track>\d+)");
                    groups.push("track");
                }
                "artist" => {
                    regex_str.push_str(r"(?P<artist>.+?)");
                    groups.push("artist");
                }
                "title" => {
                    regex_str.push_str(r"(?P<title>.+)");
                    groups.push("title");
                }
                _ => regex_str.push_str(&regex::escape(&rest[start..start + end + 1])),
            }
            rest = &rest[start + end + 1..];
        } else {
            regex_str.push_str(&regex::escape(&rest[start..]));
            rest = "";
            break;
        }
    }
    regex_str.push_str(&regex::escape(rest));
    regex_str.push('$');

    let re = Regex::new(&regex_str).map_err(|e| AppError::Audio(format!("Bad template: {e}")))?;

    let rows = tracks
        .iter()
        .map(|t| {
            let stem = Path::new(&t.file_path)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("");
            let old_artist = t.artist.clone().unwrap_or_default();
            let mut new_title = t.title.clone();
            let mut new_artist = old_artist.clone();
            let mut new_track = t.track_number;

            if let Some(caps) = re.captures(stem) {
                if groups.contains(&"track") {
                    if let Some(m) = caps.name("track") {
                        new_track = m.as_str().parse::<i32>().ok();
                    }
                }
                if groups.contains(&"artist") {
                    if let Some(m) = caps.name("artist") {
                        new_artist = m.as_str().trim().to_string();
                    }
                }
                if groups.contains(&"title") {
                    if let Some(m) = caps.name("title") {
                        new_title = m.as_str().trim().to_string();
                    }
                }
            }

            let changed = new_title != t.title
                || new_artist != old_artist
                || new_track != t.track_number;
            TagDiffRow {
                track_id: t.id.clone(),
                file_path: t.file_path.clone(),
                old_title: t.title.clone(),
                new_title,
                old_artist,
                new_artist,
                old_track_number: t.track_number,
                new_track_number: new_track,
                old_disc_number: t.disc_number,
                new_disc_number: t.disc_number,
                changed,
            }
        })
        .collect();
    Ok(rows)
}

pub fn apply_tag_patches(
    db: &Database,
    patches: &[TagPatch],
    write_to_files: bool,
) -> AppResult<ApplyTagsReport> {
    let mut updated_db = 0usize;
    let mut written_files = 0usize;
    let mut file_errors = Vec::new();

    for patch in patches {
        if let Some(file_path) = db.update_track_tags(
            &patch.track_id,
            patch.title.as_deref(),
            patch.artist.as_deref(),
            patch.track_number,
            patch.disc_number,
        )? {
            updated_db += 1;

            if write_to_files {
                match write_patch_to_file(&file_path, patch) {
                    Ok(_) => written_files += 1,
                    Err(e) => file_errors.push(format!("{file_path}: {e}")),
                }
            }
        }
    }

    Ok(ApplyTagsReport {
        updated_db,
        written_files,
        file_errors,
        write_to_files,
    })
}

fn write_patch_to_file(file_path: &str, patch: &TagPatch) -> Result<(), String> {
    let path = Path::new(file_path);
    let mut tagged = Probe::open(path)
        .map_err(|e| e.to_string())?
        .read()
        .map_err(|e| e.to_string())?;

    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }

    if let Some(tag) = tagged.primary_tag_mut() {
        if let Some(ref title) = patch.title {
            tag.set_title(title.clone());
        }
        if let Some(ref artist) = patch.artist {
            tag.set_artist(artist.clone());
        }
        if let Some(track_no) = patch.track_number {
            tag.set_track(track_no.max(0) as u32);
        }
        if let Some(disc_no) = patch.disc_number {
            tag.set_disk(disc_no.max(0) as u32);
        }
    }

    tagged
        .save_to_path(path, WriteOptions::default())
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn apply_release_metadata(
    db: &Database,
    release_id: &str,
    title: Option<&str>,
    artist: Option<&str>,
    year: Option<i32>,
    edition: Option<&str>,
    write_to_files: bool,
) -> AppResult<ApplyTagsReport> {
    db.update_release_metadata(release_id, title, artist, year, edition)?;
    let mut written_files = 0usize;
    let mut file_errors = Vec::new();
    let updated_db = 1usize;

    if write_to_files {
        if let Some(detail) = db.get_release_detail(release_id)? {
            for tr in detail.tracks {
                let path = Path::new(&tr.file_path);
                if !path.exists() {
                    continue;
                }
                let res: Result<(), String> = (|| {
                    let mut tagged = Probe::open(path)
                        .map_err(|e| e.to_string())?
                        .read()
                        .map_err(|e| e.to_string())?;
                    let tag_type = tagged.primary_tag_type();
                    if tagged.primary_tag().is_none() {
                        tagged.insert_tag(Tag::new(tag_type));
                    }
                    if let Some(tag) = tagged.primary_tag_mut() {
                        if let Some(t) = title {
                            tag.set_album(t.to_string());
                        }
                        if let Some(y) = year {
                            if y > 0 {
                                tag.set_year(y as u32);
                            }
                        }
                    }
                    tagged
                        .save_to_path(path, WriteOptions::default())
                        .map_err(|e| e.to_string())?;
                    Ok(())
                })();
                match res {
                    Ok(()) => written_files += 1,
                    Err(e) => file_errors.push(format!("{}: {e}", tr.file_path)),
                }
            }
        }
    }

    Ok(ApplyTagsReport {
        updated_db,
        written_files,
        file_errors,
        write_to_files,
    })
}
