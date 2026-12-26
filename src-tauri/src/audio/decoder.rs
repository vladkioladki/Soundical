use crate::error::{AppError, AppResult};
use crossbeam_channel::{bounded, Receiver, TryRecvError};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use symphonia::core::audio::{SampleBuffer, SignalSpec};
use symphonia::core::codecs::{Decoder, DecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;

/// Cached check whether `ffmpeg` is installed and callable on this system.
/// Always false on Android so pure-Rust Symphonia HTTP streaming is used.
pub fn ffmpeg_available() -> bool {
    #[cfg(target_os = "android")]
    {
        false
    }
    #[cfg(not(target_os = "android"))]
    {
        static HAS_FFMPEG: OnceLock<bool> = OnceLock::new();
        *HAS_FFMPEG.get_or_init(|| {
            let mut cmd = Command::new("ffmpeg");
            cmd.arg("-version")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            }
            cmd.status().map(|s| s.success()).unwrap_or(false)
        })
    }
}

/// Pure-Rust HTTP Range MediaSource for Symphonia (enables native YT Music M4A/AAC
/// streaming & seeking on Windows, Linux, and Android with ZERO ffmpeg dependency).
struct HttpRangeSource {
    client: reqwest::blocking::Client,
    url: String,
    user_agent: Option<String>,
    extra_headers: Vec<(String, String)>,
    total_len: Option<u64>,
    pos: u64,
    buf: Vec<u8>,
    buf_start: u64,
}

impl HttpRangeSource {
    const CHUNK_SIZE: u64 = 256 * 1024; // 256 KB sliding buffer

    fn open(url: &str, http_opts: Option<&HttpStreamOpts>) -> AppResult<Self> {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| AppError::Audio(format!("HTTP client error: {e}")))?;

        let user_agent = http_opts
            .and_then(|o| o.user_agent.clone())
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                Some(
                    "com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)"
                        .to_string(),
                )
            });

        let mut extra_headers = Vec::new();
        if let Some(raw) = http_opts.and_then(|o| o.extra_headers.as_deref()) {
            for line in raw.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let kk = k.trim();
                    let vv = v.trim();
                    if !kk.is_empty() && !vv.is_empty() {
                        extra_headers.push((kk.to_string(), vv.to_string()));
                    }
                }
            }
        }

        let mut src = Self {
            client,
            url: url.to_string(),
            user_agent,
            extra_headers,
            total_len: None,
            pos: 0,
            buf: Vec::new(),
            buf_start: 0,
        };
        // Prefetch initial chunk + discover total Content-Length in a single round-trip.
        src.fetch_chunk(0, 64 * 1024)
            .map_err(|e| AppError::Audio(format!("HTTP stream open failed: {e}")))?;
        Ok(src)
    }

    fn fetch_chunk(&mut self, start: u64, size: u64) -> io::Result<()> {
        let end = match self.total_len {
            Some(total) if start >= total => {
                self.buf.clear();
                self.buf_start = start;
                return Ok(());
            }
            Some(total) => (start + size - 1).min(total - 1),
            None => start + size - 1,
        };

        let mut req = self
            .client
            .get(&self.url)
            .header("Range", format!("bytes={start}-{end}"));
        if let Some(ua) = &self.user_agent {
            req = req.header("User-Agent", ua);
        }
        for (k, v) in &self.extra_headers {
            req = req.header(k.as_str(), v.as_str());
        }

        let resp = req
            .send()
            .map_err(|e| io::Error::new(io::ErrorKind::Other, format!("HTTP request failed: {e}")))?;
        let status = resp.status();
        if !status.is_success() && status.as_u16() != 206 {
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!("HTTP stream status {}", status.as_u16()),
            ));
        }

        if self.total_len.is_none() {
            if let Some(cr) = resp
                .headers()
                .get("content-range")
                .and_then(|v| v.to_str().ok())
            {
                if let Some((_, total_str)) = cr.split_once('/') {
                    if let Ok(total) = total_str.trim().parse::<u64>() {
                        self.total_len = Some(total);
                    }
                }
            } else if status.as_u16() == 200 {
                if let Some(cl) = resp.content_length() {
                    self.total_len = Some(cl);
                }
            }
        }

        let bytes = resp
            .bytes()
            .map_err(|e| io::Error::new(io::ErrorKind::Other, format!("HTTP read failed: {e}")))?;
        self.buf = bytes.to_vec();
        self.buf_start = if status.as_u16() == 200 { 0 } else { start };
        Ok(())
    }
}

impl Read for HttpRangeSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }
        if let Some(total) = self.total_len {
            if self.pos >= total {
                return Ok(0);
            }
        }
        let buf_end = self.buf_start + self.buf.len() as u64;
        if self.pos < self.buf_start || self.pos >= buf_end {
            self.fetch_chunk(self.pos, Self::CHUNK_SIZE)?;
        }
        let new_end = self.buf_start + self.buf.len() as u64;
        if self.pos < self.buf_start || self.pos >= new_end {
            return Ok(0);
        }
        let offset = (self.pos - self.buf_start) as usize;
        let avail = self.buf.len() - offset;
        let n = avail.min(out.len());
        out[..n].copy_from_slice(&self.buf[offset..offset + n]);
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for HttpRangeSource {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        let target: i64 = match style {
            SeekFrom::Start(p) => p as i64,
            SeekFrom::Current(delta) => self.pos as i64 + delta,
            SeekFrom::End(delta) => {
                let total = self.total_len.ok_or_else(|| {
                    io::Error::new(io::ErrorKind::Unsupported, "unknown stream length")
                })?;
                total as i64 + delta
            }
        };
        if target < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "negative seek position",
            ));
        }
        self.pos = target as u64;
        Ok(self.pos)
    }
}

impl MediaSource for HttpRangeSource {
    fn is_seekable(&self) -> bool {
        self.total_len.is_some()
    }

    fn byte_len(&self) -> Option<u64> {
        self.total_len
    }
}

#[derive(Debug, Clone, Default)]
pub struct HttpStreamOpts {
    pub user_agent: Option<String>,
    pub extra_headers: Option<String>,
    pub cookies_file: Option<std::path::PathBuf>,
}

pub trait AudioDecoder: Send {
    fn sample_rate(&self) -> u32;
    fn channels(&self) -> usize;
    fn duration_ms(&self) -> u64;
    fn position_ms(&self) -> u64;
    fn seek_ms(&mut self, target_ms: u64) -> AppResult<()>;
    /// Reads interleaved stereo (`[L, R, L, R, ...]`) f32 samples into `out`.
    /// Returns the number of stereo frames written (`out.len() / 2` max). 0 means EOF.
    fn read_stereo_frames(&mut self, out: &mut [f32]) -> usize;
    fn last_error(&self) -> Option<String> {
        None
    }
}

pub fn open_decoder(path: &Path, fallback_duration_ms: u64) -> AppResult<Box<dyn AudioDecoder>> {
    open_decoder_with_headers(path, fallback_duration_ms, None)
}

pub fn open_decoder_with_headers(
    path: &Path,
    fallback_duration_ms: u64,
    http_opts: Option<&HttpStreamOpts>,
) -> AppResult<Box<dyn AudioDecoder>> {
    let path_str = path.to_string_lossy();
    if path_str.starts_with("http://")
        || path_str.starts_with("https://")
        || path_str.starts_with("ytm://")
    {
        #[cfg(not(target_os = "android"))]
        if ffmpeg_available() {
            if let Ok(dec) = FfmpegDecoder::open_with_opts(path, fallback_duration_ms, http_opts) {
                return Ok(Box::new(dec));
            }
        }
        return Ok(Box::new(SymphoniaDecoder::open_http(
            &path_str,
            fallback_duration_ms,
            http_opts,
        )?));
    }

    match SymphoniaDecoder::open(path, fallback_duration_ms) {
        Ok(dec) => Ok(Box::new(dec)),
        Err(symphonia_err) => {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if ext == "opus" || ext == "webm" || ext == "m4a" {
                #[cfg(not(target_os = "android"))]
                {
                    return Ok(Box::new(FfmpegDecoder::open_with_opts(
                        path,
                        fallback_duration_ms,
                        None,
                    )?));
                }
                #[cfg(target_os = "android")]
                {
                    return Err(AppError::Audio(
                        "Opus decoding requires ffmpeg (desktop only).".to_string(),
                    ));
                }
            }
            Err(symphonia_err)
        }
    }
}

pub struct SymphoniaDecoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    sample_rate: u32,
    channels: usize,
    duration_ms: u64,
    frames_read: u64,
    sample_buf: Option<SampleBuffer<f32>>,
    sample_buf_spec: Option<SignalSpec>,
    sample_buf_cap: usize,
    pending_stereo: Vec<f32>,
    pending_pos: usize,
}

impl SymphoniaDecoder {
    pub fn open(path: &Path, fallback_duration_ms: u64) -> AppResult<Self> {
        let file = File::open(path)?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());

        let mut hint = Hint::new();
        if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
            hint.with_extension(ext);
        }

        Self::open_mss(mss, hint, fallback_duration_ms)
    }

    pub fn open_http(
        url: &str,
        fallback_duration_ms: u64,
        http_opts: Option<&HttpStreamOpts>,
    ) -> AppResult<Self> {
        let src = HttpRangeSource::open(url, http_opts)?;
        let mss = MediaSourceStream::new(Box::new(src), Default::default());
        let mut hint = Hint::new();
        if url.contains("mime=audio%2Fmp4") || url.contains("itag=140") || url.contains("itag=141") {
            hint.with_extension("m4a");
        } else if url.contains("mime=audio%2Fwebm") || url.contains("itag=251") {
            hint.with_extension("webm");
        }
        Self::open_mss(mss, hint, fallback_duration_ms)
    }

    fn open_mss(mss: MediaSourceStream, hint: Hint, fallback_duration_ms: u64) -> AppResult<Self> {
        let probed = symphonia::default::get_probe()
            .format(
                &hint,
                mss,
                &FormatOptions {
                    enable_gapless: true,
                    ..Default::default()
                },
                &MetadataOptions::default(),
            )
            .map_err(|e| AppError::Audio(format!("Probe failed: {e}")))?;

        let format = probed.format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != symphonia::core::codecs::CODEC_TYPE_NULL)
            .ok_or_else(|| AppError::Audio("No decodable audio track found".to_string()))?;

        let track_id = track.id;
        let params = track.codec_params.clone();
        let sample_rate = params.sample_rate.unwrap_or(48_000);
        let channels = params.channels.map(|c| c.count()).unwrap_or(2);
        let duration_ms = match (params.n_frames, params.sample_rate) {
            (Some(frames), Some(sr)) if sr > 0 => (frames * 1000) / sr as u64,
            _ => fallback_duration_ms,
        };

        let decoder = symphonia::default::get_codecs()
            .make(&params, &DecoderOptions::default())
            .map_err(|e| AppError::Audio(format!("Codec init failed: {e}")))?;

        Ok(Self {
            format,
            decoder,
            track_id,
            sample_rate,
            channels,
            duration_ms,
            frames_read: 0,
            sample_buf: None,
            sample_buf_spec: None,
            sample_buf_cap: 0,
            pending_stereo: Vec::new(),
            pending_pos: 0,
        })
    }

    fn decode_next_packet(&mut self) -> bool {
        self.pending_stereo.clear();
        self.pending_pos = 0;

        loop {
            let packet = match self.format.next_packet() {
                Ok(p) => p,
                Err(SymphoniaError::IoError(_)) => return false,
                Err(SymphoniaError::ResetRequired) => return false,
                Err(_) => return false,
            };

            if packet.track_id() != self.track_id {
                continue;
            }

            match self.decoder.decode(&packet) {
                Ok(decoded) => {
                    let spec = *decoded.spec();
                    let ch = spec.channels.count().max(1);
                    self.channels = ch;
                    self.sample_rate = spec.rate;

                    let cap = decoded.capacity();
                    let needs_alloc = self.sample_buf.is_none()
                        || self.sample_buf_cap < cap
                        || self.sample_buf_spec != Some(spec);
                    if needs_alloc {
                        self.sample_buf = Some(SampleBuffer::<f32>::new(cap as u64, spec));
                        self.sample_buf_spec = Some(spec);
                        self.sample_buf_cap = cap;
                    }

                    let sample_buf = self.sample_buf.as_mut().unwrap();
                    sample_buf.copy_interleaved_ref(decoded);
                    let samples = sample_buf.samples();
                    let frames = samples.len() / ch;
                    self.pending_stereo.reserve(frames * 2);

                    for f in 0..frames {
                        let base = f * ch;
                        let left = samples[base];
                        let right = if ch >= 2 { samples[base + 1] } else { left };
                        self.pending_stereo.push(left);
                        self.pending_stereo.push(right);
                    }
                    return !self.pending_stereo.is_empty();
                }
                Err(SymphoniaError::DecodeError(_)) => continue,
                Err(_) => return false,
            }
        }
    }
}

impl AudioDecoder for SymphoniaDecoder {
    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn channels(&self) -> usize {
        self.channels
    }

    fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    fn position_ms(&self) -> u64 {
        if self.sample_rate == 0 {
            return 0;
        }
        (self.frames_read * 1000) / self.sample_rate as u64
    }

    fn seek_ms(&mut self, target_ms: u64) -> AppResult<()> {
        let clamped = target_ms.min(self.duration_ms.max(target_ms));
        let seconds = clamped / 1000;
        let frac = (clamped % 1000) as f64 / 1000.0;
        let seek_to = SeekTo::Time {
            time: Time::new(seconds, frac),
            track_id: Some(self.track_id),
        };
        let seeked = self
            .format
            .seek(SeekMode::Accurate, seek_to)
            .map_err(|e| AppError::Audio(format!("Seek failed: {e}")))?;

        self.decoder.reset();
        self.pending_stereo.clear();
        self.pending_pos = 0;
        self.frames_read = (seeked.actual_ts * 1000 / self.sample_rate.max(1) as u64)
            * self.sample_rate as u64
            / 1000;
        if clamped > 0 {
            self.frames_read = (clamped * self.sample_rate as u64) / 1000;
        }
        Ok(())
    }

    fn read_stereo_frames(&mut self, out: &mut [f32]) -> usize {
        let max_frames = out.len() / 2;
        let mut written = 0usize;

        while written < max_frames {
            let avail_samples = self.pending_stereo.len() - self.pending_pos;
            if avail_samples < 2 {
                if !self.decode_next_packet() {
                    break;
                }
                continue;
            }
            let avail_frames = avail_samples / 2;
            let to_copy = (max_frames - written).min(avail_frames);
            let src_start = self.pending_pos;
            let src_end = src_start + to_copy * 2;
            let dst_start = written * 2;
            let dst_end = dst_start + to_copy * 2;
            out[dst_start..dst_end].copy_from_slice(&self.pending_stereo[src_start..src_end]);
            self.pending_pos = src_end;
            written += to_copy;
            self.frames_read += to_copy as u64;
        }

        written
    }
}

/// Non-blocking streaming PCM decoder via `ffmpeg` used for Opus and HTTP audio streams.
/// Reads PCM on a background thread into a bounded channel (~96 KB cap) so the real-time
/// audio callback never blocks on network TLS handshakes or pipe stalls.
#[cfg_attr(target_os = "android", allow(dead_code))]
pub struct FfmpegDecoder {
    path: std::path::PathBuf,
    http_opts: Option<HttpStreamOpts>,
    sample_rate: u32,
    duration_ms: u64,
    frames_read: u64,
    child: Arc<Mutex<Option<Child>>>,
    ytdlp_child: Arc<Mutex<Option<Child>>>,
    rx: Receiver<Vec<f32>>,
    pending: Vec<f32>,
    pending_pos: usize,
    eof: Arc<AtomicBool>,
    cancel: Arc<AtomicBool>,
    err_buf: Arc<Mutex<String>>,
}

#[cfg(not(target_os = "android"))]
fn find_ytdlp_bin() -> Option<std::path::PathBuf> {
    if let Ok(status) = Command::new("yt-dlp")
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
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

#[cfg_attr(target_os = "android", allow(dead_code))]
impl FfmpegDecoder {
    pub fn open(path: &Path, fallback_duration_ms: u64) -> AppResult<Self> {
        Self::open_with_opts(path, fallback_duration_ms, None)
    }

    pub fn open_with_opts(
        path: &Path,
        fallback_duration_ms: u64,
        http_opts: Option<&HttpStreamOpts>,
    ) -> AppResult<Self> {
        Self::spawn_at(path, 0, fallback_duration_ms, http_opts.cloned())
    }

    fn spawn_at(
        path: &Path,
        start_ms: u64,
        duration_ms: u64,
        http_opts: Option<HttpStreamOpts>,
    ) -> AppResult<Self> {
        let sample_rate = 48_000u32;
        let path_str = path.to_string_lossy().to_string();
        let is_ytm_pipe = path_str.starts_with("ytm://")
            || path_str.contains("music.youtube.com/watch?v=");
        let is_http = is_ytm_pipe
            || path_str.starts_with("http://")
            || path_str.starts_with("https://");

        let mut ytdlp_proc: Option<Child> = None;
        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-v", "error", "-nostdin"]);

        if is_ytm_pipe {
            #[cfg(not(target_os = "android"))]
            {
                let bin = find_ytdlp_bin()
                    .ok_or_else(|| AppError::Audio("yt-dlp не знайдено для стрімінгу YT Music.".to_string()))?;
                let watch_url = if let Some(vid) = path_str.strip_prefix("ytm://") {
                    format!("https://music.youtube.com/watch?v={vid}")
                } else {
                    path_str.clone()
                };
                let mut yt = Command::new(bin);
                // Always stream anonymously via yt-dlp's fast visionos path (works with or without login;
                // passing browser cookies forces web_creator which fails with rc=183 without a PO token).
                // Cookies are kept strictly for InnerTube WEB_REMIX API calls (Home/Library/Likes).
                yt.args([
                    "--no-config",
                    "--no-cache-dir",
                    "-f",
                    "bestaudio/best",
                    "--no-playlist",
                    "--no-warnings",
                    "-o",
                    "-",
                    &watch_url,
                ])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
                let mut yt_child = yt
                    .spawn()
                    .map_err(|e| AppError::Audio(format!("Не вдалося запустити yt-dlp: {e}")))?;
                let yt_stdout = yt_child
                    .stdout
                    .take()
                    .ok_or_else(|| AppError::Audio("Немає stdout pipe від yt-dlp".to_string()))?;
                cmd.stdin(yt_stdout);
                ytdlp_proc = Some(yt_child);
                if start_ms > 0 {
                    let start_sec = format!("{:.3}", start_ms as f64 / 1000.0);
                    cmd.args(["-i", "pipe:0", "-ss", &start_sec]);
                } else {
                    cmd.args(["-i", "pipe:0"]);
                }
                cmd.args(["-vn", "-f", "f32le", "-ac", "2", "-ar", "48000", "pipe:1"]);
            }
            #[cfg(target_os = "android")]
            {
                return Err(AppError::Audio("yt-dlp недоступний на Android.".to_string()));
            }
        } else {
            if is_http {
                cmd.args([
                    "-reconnect",
                    "1",
                    "-reconnect_streamed",
                    "1",
                    "-reconnect_delay_max",
                    "5",
                ]);
                let ua = http_opts
                    .as_ref()
                    .and_then(|o| o.user_agent.as_deref())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
                cmd.args(["-user_agent", ua]);
                if let Some(hdrs) = http_opts
                    .as_ref()
                    .and_then(|o| o.extra_headers.as_deref())
                    .filter(|s| !s.trim().is_empty())
                {
                    let normalized = if hdrs.ends_with("\r\n") {
                        hdrs.to_string()
                    } else {
                        format!("{hdrs}\r\n")
                    };
                    cmd.args(["-headers", &normalized]);
                }
            }

            if start_ms > 0 {
                let start_sec = format!("{:.3}", start_ms as f64 / 1000.0);
                cmd.args(["-ss", &start_sec]);
            }

            cmd.args([
                "-i",
                &path_str,
                "-vn",
                "-f",
                "f32le",
                "-ac",
                "2",
                "-ar",
                "48000",
                "pipe:1",
            ]);
        }
        cmd.stdout(Stdio::piped()).stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| AppError::Audio(format!("Failed to launch ffmpeg for decoding: {e}")))?;

        let mut stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Audio("No stdout pipe from ffmpeg".to_string()))?;
        let stderr = child.stderr.take();

        let (tx, rx) = bounded::<Vec<f32>>(24);
        let eof = Arc::new(AtomicBool::new(false));
        let cancel = Arc::new(AtomicBool::new(false));
        let err_buf = Arc::new(Mutex::new(String::new()));
        let child_arc = Arc::new(Mutex::new(Some(child)));
        let ytdlp_stderr = ytdlp_proc.as_mut().and_then(|c| c.stderr.take());
        let ytdlp_arc = Arc::new(Mutex::new(ytdlp_proc));

        if let Some(mut yt_err) = ytdlp_stderr {
            let err_store = Arc::clone(&err_buf);
            let cancel_err = Arc::clone(&cancel);
            thread::Builder::new()
                .name("soundical-ytdlp-err".to_string())
                .spawn(move || {
                    let mut buf = [0u8; 1024];
                    while !cancel_err.load(Ordering::Relaxed) {
                        match yt_err.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                if let Ok(mut s) = err_store.lock() {
                                    if s.len() < 4096 {
                                        s.push_str(&String::from_utf8_lossy(&buf[..n]));
                                    }
                                }
                            }
                        }
                    }
                })
                .ok();
        }

        if let Some(mut err_pipe) = stderr {
            let err_store = Arc::clone(&err_buf);
            let cancel_err = Arc::clone(&cancel);
            thread::Builder::new()
                .name("soundical-ffmpeg-err".to_string())
                .spawn(move || {
                    let mut buf = [0u8; 1024];
                    while !cancel_err.load(Ordering::Relaxed) {
                        match err_pipe.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                if let Ok(mut s) = err_store.lock() {
                                    if s.len() < 4096 {
                                        s.push_str(&String::from_utf8_lossy(&buf[..n]));
                                    }
                                }
                            }
                        }
                    }
                })
                .ok();
        }

        let eof_flag = Arc::clone(&eof);
        let cancel_flag = Arc::clone(&cancel);
        let child_wait = Arc::clone(&child_arc);
        let ytdlp_wait = Arc::clone(&ytdlp_arc);
        thread::Builder::new()
            .name("soundical-ffmpeg-pcm".to_string())
            .spawn(move || {
                // 2048 stereo f32 frames = 16 KB per chunk (12 chunks ~= 192 KB max; ~0.5s buffer)
                const CHUNK_FRAMES: usize = 2048;
                const CHUNK_BYTES: usize = CHUNK_FRAMES * 8;
                let mut byte_buf = vec![0u8; CHUNK_BYTES];
                let mut carry = 0usize;

                while !cancel_flag.load(Ordering::Relaxed) {
                    match stdout.read(&mut byte_buf[carry..]) {
                        Ok(0) => break,
                        Ok(n) => {
                            let total = carry + n;
                            let frames = total / 8;
                            let used = frames * 8;
                            if frames > 0 {
                                let mut samples = Vec::with_capacity(frames * 2);
                                for f in 0..frames {
                                    let b = f * 8;
                                    let left = f32::from_le_bytes([
                                        byte_buf[b],
                                        byte_buf[b + 1],
                                        byte_buf[b + 2],
                                        byte_buf[b + 3],
                                    ]);
                                    let right = f32::from_le_bytes([
                                        byte_buf[b + 4],
                                        byte_buf[b + 5],
                                        byte_buf[b + 6],
                                        byte_buf[b + 7],
                                    ]);
                                    samples.push(left);
                                    samples.push(right);
                                }
                                if tx.send(samples).is_err() {
                                    break;
                                }
                            }
                            carry = total - used;
                            if carry > 0 {
                                byte_buf.copy_within(used..total, 0);
                            }
                        }
                        Err(ref e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }

                eof_flag.store(true, Ordering::Release);
                if let Ok(mut guard) = child_wait.lock() {
                    if let Some(mut c) = guard.take() {
                        let _ = c.wait();
                    }
                }
                if let Ok(mut guard) = ytdlp_wait.lock() {
                    if let Some(mut c) = guard.take() {
                        let _ = c.wait();
                    }
                }
            })
            .map_err(|e| AppError::Audio(format!("Failed to spawn ffmpeg reader thread: {e}")))?;

        // Never block the caller waiting for HTTP / yt-dlp streams!
        // `read_stereo_frames` emits silence while `yt-dlp` + `ffmpeg` connect in the background.
        let mut initial_pending = Vec::new();
        if is_http {
            crate::logger::log_line(
                "INFO",
                "decoder",
                &format!("async stream started: {} (start={}ms)", path_str, start_ms),
            );
        } else {
            match rx.recv_timeout(std::time::Duration::from_millis(80)) {
                Ok(first) => initial_pending = first,
                Err(_) => {}
            }
        }

        Ok(Self {
            path: path.to_path_buf(),
            http_opts,
            sample_rate,
            duration_ms,
            frames_read: (start_ms * sample_rate as u64) / 1000,
            child: child_arc,
            ytdlp_child: ytdlp_arc,
            rx,
            pending: initial_pending,
            pending_pos: 0,
            eof,
            cancel,
            err_buf,
        })
    }

    fn shutdown(&mut self) {
        self.cancel.store(true, Ordering::Release);
        let mut to_reap: Vec<Child> = Vec::with_capacity(2);
        if let Ok(mut guard) = self.child.lock() {
            if let Some(mut c) = guard.take() {
                let _ = c.kill();
                if matches!(c.try_wait(), Ok(None)) {
                    to_reap.push(c);
                }
            }
        }
        if let Ok(mut guard) = self.ytdlp_child.lock() {
            if let Some(mut c) = guard.take() {
                let _ = c.kill();
                if matches!(c.try_wait(), Ok(None)) {
                    to_reap.push(c);
                }
            }
        }
        if !to_reap.is_empty() {
            let _ = thread::Builder::new()
                .name("soundical-reaper".to_string())
                .spawn(move || {
                    for mut c in to_reap {
                        let _ = c.wait();
                    }
                });
        }
    }
}

impl Drop for FfmpegDecoder {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl AudioDecoder for FfmpegDecoder {
    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    fn channels(&self) -> usize {
        2
    }

    fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    fn position_ms(&self) -> u64 {
        (self.frames_read * 1000) / self.sample_rate.max(1) as u64
    }

    fn seek_ms(&mut self, target_ms: u64) -> AppResult<()> {
        self.shutdown();
        let replacement = Self::spawn_at(
            &self.path,
            target_ms,
            self.duration_ms,
            self.http_opts.clone(),
        )?;
        *self = replacement;
        Ok(())
    }

    fn read_stereo_frames(&mut self, out: &mut [f32]) -> usize {
        let max_frames = out.len() / 2;
        let mut written = 0usize;

        while written < max_frames {
            let avail_samples = self.pending.len().saturating_sub(self.pending_pos);
            if avail_samples >= 2 {
                let avail_frames = avail_samples / 2;
                let to_copy = (max_frames - written).min(avail_frames);
                let src_start = self.pending_pos;
                let src_end = src_start + to_copy * 2;
                let dst_start = written * 2;
                let dst_end = dst_start + to_copy * 2;
                out[dst_start..dst_end].copy_from_slice(&self.pending[src_start..src_end]);
                self.pending_pos = src_end;
                written += to_copy;
                self.frames_read += to_copy as u64;
                continue;
            }

            match self.rx.try_recv() {
                Ok(chunk) => {
                    self.pending = chunk;
                    self.pending_pos = 0;
                }
                Err(TryRecvError::Empty) => {
                    if self.eof.load(Ordering::Acquire) {
                        if self.frames_read == 0 {
                            if let Some(err) = self.last_error() {
                                crate::logger::log_line(
                                    "ERROR",
                                    "decoder",
                                    &format!("stream ended with 0 frames ({}): {}", self.path.display(), err),
                                );
                            }
                        }
                        break;
                    }
                    // Still buffering (e.g. TLS handshake / network jitter): emit silence without
                    // advancing frames_read so playback doesn't prematurely stop with EOF.
                    let dst_start = written * 2;
                    let dst_end = max_frames * 2;
                    out[dst_start..dst_end].fill(0.0);
                    return max_frames;
                }
                Err(TryRecvError::Disconnected) => {
                    break;
                }
            }
        }

        written
    }

    fn last_error(&self) -> Option<String> {
        self.err_buf.lock().ok().and_then(|s| {
            let t = s.trim();
            if t.is_empty() {
                None
            } else {
                Some(t.to_string())
            }
        })
    }
}
