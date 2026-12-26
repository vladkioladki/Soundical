use crate::error::{AppError, AppResult};
use crate::models::Track;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionOptions {
    pub target_format: String, // "opus" | "mp3" | "flac" | "aac"
    pub bitrate_kbps: u32,     // e.g. 160 for Opus
    pub output_dir: String,
    pub preserve_metadata: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionReport {
    pub converted: usize,
    pub failed: usize,
    pub output_files: Vec<String>,
    pub errors: Vec<String>,
}

pub fn convert_tracks(tracks: &[Track], opts: &ConversionOptions) -> AppResult<ConversionReport> {
    let out_root = PathBuf::from(&opts.output_dir);
    std::fs::create_dir_all(&out_root)?;

    let ext = match opts.target_format.to_ascii_lowercase().as_str() {
        "opus" => "opus",
        "mp3" => "mp3",
        "flac" => "flac",
        "aac" | "m4a" => "m4a",
        other => {
            return Err(AppError::Audio(format!(
                "Unsupported target format: {other}"
            )))
        }
    };

    let mut converted = 0usize;
    let mut failed = 0usize;
    let mut output_files = Vec::new();
    let mut errors = Vec::new();

    for track in tracks {
        let src = Path::new(&track.file_path);
        let stem = src
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("track");
        let dst = out_root.join(format!("{stem}.{ext}"));

        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-v", "error", "-y", "-i", &track.file_path]);

        if opts.preserve_metadata {
            cmd.args(["-map_metadata", "0"]);
        } else {
            cmd.args(["-map_metadata", "-1"]);
        }

        match ext {
            "opus" => {
                cmd.args([
                    "-c:a",
                    "libopus",
                    "-b:a",
                    &format!("{}k", opts.bitrate_kbps.max(32)),
                    "-vn",
                ]);
            }
            "mp3" => {
                cmd.args([
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    &format!("{}k", opts.bitrate_kbps.max(64)),
                ]);
            }
            "flac" => {
                cmd.args(["-c:a", "flac"]);
            }
            "m4a" => {
                cmd.args([
                    "-c:a",
                    "aac",
                    "-b:a",
                    &format!("{}k", opts.bitrate_kbps.max(64)),
                ]);
            }
            _ => unreachable!(),
        }

        cmd.arg(&dst);

        match cmd.status() {
            Ok(status) if status.success() => {
                converted += 1;
                output_files.push(dst.to_string_lossy().to_string());
            }
            Ok(status) => {
                failed += 1;
                errors.push(format!("{}: ffmpeg exited with {status}", track.file_path));
            }
            Err(e) => {
                failed += 1;
                errors.push(format!("{}: {e}", track.file_path));
            }
        }
    }

    Ok(ConversionReport {
        converted,
        failed,
        output_files,
        errors,
    })
}

/// Converts tracks to `.opus` right next to each original file, replaces the
/// source file on disk only after ffmpeg succeeds and produces a non-empty file,
/// and returns `(ConversionReport, Vec<(track_id, new_path)>)`.
pub fn convert_tracks_to_opus_in_place(
    tracks: &[Track],
    bitrate_kbps: u32,
    preserve_metadata: bool,
) -> AppResult<(ConversionReport, Vec<(String, String)>)> {
    let br = bitrate_kbps.clamp(32, 256);
    let mut converted = 0usize;
    let mut failed = 0usize;
    let mut output_files = Vec::new();
    let mut errors = Vec::new();
    let mut updated_paths = Vec::new();

    for track in tracks {
        let src = Path::new(&track.file_path);
        if !src.exists() {
            failed += 1;
            errors.push(format!("{}: file not found", track.file_path));
            continue;
        }
        let parent = src.parent().unwrap_or_else(|| Path::new("."));
        let stem = src
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("track");
        let dst = parent.join(format!("{stem}.opus"));
        let tmp = parent.join(format!(".{stem}.soundical_tmp.opus"));

        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-v", "error", "-y", "-i", &track.file_path]);
        if preserve_metadata {
            cmd.args(["-map_metadata", "0"]);
        } else {
            cmd.args(["-map_metadata", "-1"]);
        }
        cmd.args([
            "-c:a",
            "libopus",
            "-b:a",
            &format!("{br}k"),
            "-vn",
        ]);
        cmd.arg(&tmp);

        match cmd.status() {
            Ok(status) if status.success() => {
                let tmp_len = std::fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
                if tmp_len == 0 {
                    let _ = std::fs::remove_file(&tmp);
                    failed += 1;
                    errors.push(format!("{}: ffmpeg produced empty file", track.file_path));
                    continue;
                }
                if let Err(e) = std::fs::rename(&tmp, &dst) {
                    let _ = std::fs::remove_file(&tmp);
                    failed += 1;
                    errors.push(format!("{}: rename failed: {e}", track.file_path));
                    continue;
                }
                if src != dst && src.exists() {
                    let _ = std::fs::remove_file(src);
                }
                let dst_str = dst.to_string_lossy().to_string();
                converted += 1;
                output_files.push(dst_str.clone());
                updated_paths.push((track.id.clone(), dst_str));
            }
            Ok(status) => {
                let _ = std::fs::remove_file(&tmp);
                failed += 1;
                errors.push(format!("{}: ffmpeg exited with {status}", track.file_path));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                failed += 1;
                errors.push(format!("{}: {e}", track.file_path));
            }
        }
    }

    Ok((
        ConversionReport {
            converted,
            failed,
            output_files,
            errors,
        },
        updated_paths,
    ))
}
