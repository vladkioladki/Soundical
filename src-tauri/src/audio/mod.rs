pub mod decoder;
pub mod dsp;

use crate::error::AppResult;
use crate::models::{PlaybackState, PlaybackTick, Track};
use decoder::{open_decoder_with_headers, AudioDecoder, HttpStreamOpts};
use dsp::{DspConfig, DspProcessor};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::AtomicBool;
#[cfg(all(feature = "cpal-output", not(target_os = "android")))]
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

/// Callback invoked outside the real-time audio thread to lazily resolve `ytm://<video_id>` tracks.
pub type StreamResolverFn =
    Arc<dyn Fn(&str) -> AppResult<(String, Option<String>, Option<String>)> + Send + Sync>;

/// Stateful stereo varispeed (pitch-linked) resampler with linear interpolation.
/// Changing `speed` alters both tempo and pitch naturally like vinyl/tape.
pub struct VarispeedMixer {
    current: Option<Box<dyn AudioDecoder>>,
    next: Option<Box<dyn AudioDecoder>>,
    src_buf: Vec<f32>,
    src_frames: usize,
    phase: f64,
    xfade_buf: Vec<f32>,
    xfade_frames: usize,
    xfade_phase: f64,
    xfade_active: bool,
    xfade_elapsed: u64,
    xfade_total: u64,
    out_sample_rate: u32,
    last_error: Option<String>,
}

impl VarispeedMixer {
    pub fn new(out_sample_rate: u32) -> Self {
        Self {
            current: None,
            next: None,
            src_buf: vec![0.0; 8192 * 2],
            src_frames: 0,
            phase: 0.0,
            xfade_buf: vec![0.0; 4096 * 2],
            xfade_frames: 0,
            xfade_phase: 0.0,
            xfade_active: false,
            xfade_elapsed: 0,
            xfade_total: 0,
            out_sample_rate: out_sample_rate.max(8_000),
            last_error: None,
        }
    }

    fn reset_crossfade(&mut self) {
        self.xfade_frames = 0;
        self.xfade_phase = 0.0;
        self.xfade_active = false;
        self.xfade_elapsed = 0;
        self.xfade_total = 0;
    }

    pub fn set_current(&mut self, dec: Box<dyn AudioDecoder>) {
        self.current = Some(dec);
        self.src_frames = 0;
        self.phase = 0.0;
        self.reset_crossfade();
        self.last_error = None;
    }

    pub fn set_next(&mut self, dec: Option<Box<dyn AudioDecoder>>) {
        self.next = dec;
        self.reset_crossfade();
    }

    pub fn take_current(&mut self) -> Option<Box<dyn AudioDecoder>> {
        self.src_frames = 0;
        self.phase = 0.0;
        self.reset_crossfade();
        self.last_error = None;
        self.current.take()
    }

    pub fn take_next(&mut self) -> Option<Box<dyn AudioDecoder>> {
        self.reset_crossfade();
        self.next.take()
    }

    pub fn clear(&mut self) {
        self.current = None;
        self.next = None;
        self.src_frames = 0;
        self.phase = 0.0;
        self.reset_crossfade();
        self.last_error = None;
    }

    pub fn current_position_ms(&self) -> u64 {
        self.current.as_ref().map(|d| d.position_ms()).unwrap_or(0)
    }

    pub fn current_duration_ms(&self) -> u64 {
        self.current.as_ref().map(|d| d.duration_ms()).unwrap_or(0)
    }

    pub fn take_last_error(&mut self) -> Option<String> {
        self.last_error.take()
    }

    pub fn seek_ms(&mut self, target_ms: u64) -> AppResult<()> {
        if let Some(dec) = self.current.as_mut() {
            dec.seek_ms(target_ms)?;
            self.src_frames = 0;
            self.phase = 0.0;
            self.last_error = None;
        }
        Ok(())
    }

    fn refill(&mut self, gapless: bool) -> (bool, bool) {
        // Carry over the last frame for continuous linear interpolation.
        if self.src_frames > 0 && (self.phase as usize) < self.src_frames {
            let last_idx = self.phase as usize;
            let remaining = self.src_frames - last_idx;
            self.src_buf.copy_within(last_idx * 2..self.src_frames * 2, 0);
            self.src_frames = remaining;
            self.phase -= last_idx as f64;
        } else {
            self.src_frames = 0;
            self.phase = 0.0;
        }

        let mut advanced_track = false;
        let max_frames = self.src_buf.len() / 2;

        while self.src_frames + 1 < max_frames {
            let read = if let Some(dec) = self.current.as_mut() {
                dec.read_stereo_frames(&mut self.src_buf[self.src_frames * 2..])
            } else {
                break;
            };

            if read == 0 {
                if let Some(dec) = self.current.as_ref() {
                    if let Some(err) = dec.last_error() {
                        self.last_error = Some(err);
                    }
                }
                if gapless && self.next.is_some() {
                    self.current = self.next.take();
                    advanced_track = true;
                    continue;
                } else {
                    self.current = None;
                    return (self.src_frames > 0, advanced_track);
                }
            }
            self.src_frames += read;
            if read < 1024 {
                continue;
            }
            break;
        }

        (self.src_frames > 0, advanced_track)
    }

    fn refill_next_xfade(&mut self) -> bool {
        if self.xfade_frames > 0 && (self.xfade_phase as usize) < self.xfade_frames {
            let last_idx = self.xfade_phase as usize;
            let remaining = self.xfade_frames - last_idx;
            self.xfade_buf
                .copy_within(last_idx * 2..self.xfade_frames * 2, 0);
            self.xfade_frames = remaining;
            self.xfade_phase -= last_idx as f64;
        } else {
            self.xfade_frames = 0;
            self.xfade_phase = 0.0;
        }
        let max_frames = self.xfade_buf.len() / 2;
        while self.xfade_frames + 1 < max_frames {
            let read = if let Some(dec) = self.next.as_mut() {
                dec.read_stereo_frames(&mut self.xfade_buf[self.xfade_frames * 2..])
            } else {
                break;
            };
            if read == 0 {
                break;
            }
            self.xfade_frames += read;
        }
        self.xfade_frames > 0
    }

    /// Renders `out_frames` interleaved stereo samples into `out` scaled by `volume` and `speed`.
    /// Returns `true` if a gapless or crossfade track advance occurred during this block.
    pub fn render_stereo(
        &mut self,
        out: &mut [f32],
        out_frames: usize,
        volume: f32,
        speed: f32,
        gapless: bool,
    ) -> bool {
        self.render_stereo_with_crossfade(out, out_frames, volume, speed, gapless, 0.0)
    }

    pub fn render_stereo_with_crossfade(
        &mut self,
        out: &mut [f32],
        out_frames: usize,
        volume: f32,
        speed: f32,
        gapless: bool,
        crossfade_sec: f32,
    ) -> bool {
        let clamped_speed = (speed as f64).clamp(0.25, 4.0);
        let mut advanced = false;

        // Trigger equal-power crossfade when entering the final `crossfade_sec` of `current`
        if !self.xfade_active && crossfade_sec > 0.05 && self.next.is_some() {
            let dur_ms = self.current_duration_ms();
            let pos_ms = self.current_position_ms();
            let xfade_ms = (crossfade_sec * 1000.0) as u64;
            if dur_ms > xfade_ms + 1500 && dur_ms.saturating_sub(pos_ms) <= xfade_ms {
                let rem_sec = (dur_ms.saturating_sub(pos_ms) as f64 / 1000.0).max(0.2);
                self.xfade_active = true;
                self.xfade_elapsed = 0;
                self.xfade_total = ((rem_sec * self.out_sample_rate as f64) as u64).max(1);
                self.xfade_frames = 0;
                self.xfade_phase = 0.0;
            }
        }

        for i in 0..out_frames {
            if self.current.is_none() && self.src_frames == 0 {
                out[i * 2] = 0.0;
                out[i * 2 + 1] = 0.0;
                continue;
            }

            let idx = self.phase as usize;
            if idx + 1 >= self.src_frames {
                let (has_data, did_advance) = self.refill(gapless && !self.xfade_active);
                if did_advance {
                    advanced = true;
                    self.reset_crossfade();
                }
                if !has_data {
                    if self.xfade_active && self.next.is_some() {
                        // Promote `next` seamlessly to `current`
                        self.current = self.next.take();
                        let copy_len = self.xfade_frames * 2;
                        self.src_buf[..copy_len].copy_from_slice(&self.xfade_buf[..copy_len]);
                        self.src_frames = self.xfade_frames;
                        self.phase = self.xfade_phase;
                        self.reset_crossfade();
                        advanced = true;
                    } else {
                        out[i * 2] = 0.0;
                        out[i * 2 + 1] = 0.0;
                        continue;
                    }
                }
            }

            let src_rate = self
                .current
                .as_ref()
                .map(|d| d.sample_rate())
                .unwrap_or(self.out_sample_rate) as f64;
            let step = clamped_speed * (src_rate / self.out_sample_rate as f64);

            let i0 = (self.phase as usize).min(self.src_frames.saturating_sub(1));
            let i1 = (i0 + 1).min(self.src_frames.saturating_sub(1));
            let frac = (self.phase - i0 as f64) as f32;

            let l0 = self.src_buf[i0 * 2];
            let r0 = self.src_buf[i0 * 2 + 1];
            let l1 = self.src_buf[i1 * 2];
            let r1 = self.src_buf[i1 * 2 + 1];

            let mut sample_l = l0 + (l1 - l0) * frac;
            let mut sample_r = r0 + (r1 - r0) * frac;
            self.phase += step;

            if self.xfade_active && self.next.is_some() {
                let xidx = self.xfade_phase as usize;
                if xidx + 1 >= self.xfade_frames {
                    self.refill_next_xfade();
                }
                if self.xfade_frames > 0 {
                    let next_rate = self
                        .next
                        .as_ref()
                        .map(|d| d.sample_rate())
                        .unwrap_or(self.out_sample_rate) as f64;
                    let nstep = clamped_speed * (next_rate / self.out_sample_rate as f64);
                    let ni0 = (self.xfade_phase as usize).min(self.xfade_frames.saturating_sub(1));
                    let ni1 = (ni0 + 1).min(self.xfade_frames.saturating_sub(1));
                    let nfrac = (self.xfade_phase - ni0 as f64) as f32;
                    let nl = self.xfade_buf[ni0 * 2]
                        + (self.xfade_buf[ni1 * 2] - self.xfade_buf[ni0 * 2]) * nfrac;
                    let nr = self.xfade_buf[ni0 * 2 + 1]
                        + (self.xfade_buf[ni1 * 2 + 1] - self.xfade_buf[ni0 * 2 + 1]) * nfrac;
                    self.xfade_phase += nstep;

                    let t = ((self.xfade_elapsed as f32) / (self.xfade_total as f32)).clamp(0.0, 1.0);
                    let angle = t * std::f32::consts::FRAC_PI_2;
                    let fade_out = angle.cos();
                    let fade_in = angle.sin();
                    sample_l = sample_l * fade_out + nl * fade_in;
                    sample_r = sample_r * fade_out + nr * fade_in;
                }
                self.xfade_elapsed += 1;
                if self.xfade_elapsed >= self.xfade_total {
                    self.current = self.next.take();
                    let copy_len = self.xfade_frames * 2;
                    self.src_buf[..copy_len].copy_from_slice(&self.xfade_buf[..copy_len]);
                    self.src_frames = self.xfade_frames;
                    self.phase = self.xfade_phase;
                    self.reset_crossfade();
                    advanced = true;
                }
            }

            out[i * 2] = sample_l * volume;
            out[i * 2 + 1] = sample_r * volume;
        }

        advanced
    }

    pub fn has_active_track(&self) -> bool {
        self.current.is_some()
    }
}

fn shuffle_slice<T>(slice: &mut [T]) {
    if slice.len() <= 1 {
        return;
    }
    let mut seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9e37_79b9_7f4a_7c15);
    if seed == 0 {
        seed = 0x9e37_79b9_7f4a_7c15;
    }
    for i in (1..slice.len()).rev() {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let j = (seed as usize) % (i + 1);
        slice.swap(i, j);
    }
}

fn is_lazy_ytm(path: &str) -> bool {
    path.starts_with("ytm://")
}

fn is_http_url(path: &str) -> bool {
    path.starts_with("http://") || path.starts_with("https://")
}

struct EngineInner {
    status: String,
    queue: Vec<Track>,
    original_queue: Vec<Track>,
    queue_index: usize,
    queue_version: u64,
    load_generation: u64,
    loading_track: bool,
    shuffle: bool,
    repeat_mode: String,
    volume: f32,
    speed: f32,
    gapless: bool,
    error: Option<String>,
    audio_backend: String,
    mixer: VarispeedMixer,
    dsp: DspProcessor,
    stream_headers: HashMap<String, HttpStreamOpts>,
    stream_resolver: Option<StreamResolverFn>,
    resolving_next: bool,
}

impl EngineInner {
    fn current_track(&self) -> Option<Track> {
        self.queue.get(self.queue_index).cloned()
    }

    fn next_track_index(&self) -> Option<usize> {
        if self.queue.is_empty() {
            return None;
        }
        if self.repeat_mode == "one" {
            return Some(self.queue_index);
        }
        if self.queue_index + 1 < self.queue.len() {
            Some(self.queue_index + 1)
        } else if self.repeat_mode == "all" {
            Some(0)
        } else {
            None
        }
    }

    fn next_track(&self) -> Option<Track> {
        self.next_track_index().and_then(|i| self.queue.get(i).cloned())
    }

    #[cfg_attr(any(not(feature = "cpal-output"), target_os = "android"), allow(dead_code))]
    fn on_gapless_advance(&mut self) -> Option<(Track, Option<HttpStreamOpts>, u64)> {
        let next_idx = self.next_track_index()?;
        self.queue_index = next_idx;
        self.queue_version = self.queue_version.wrapping_add(1);
        if !self.gapless {
            self.mixer.set_next(None);
            return None;
        }
        let next = self.next_track()?;
        if is_lazy_ytm(&next.file_path) || is_http_url(&next.file_path) {
            self.mixer.set_next(None);
            return None;
        }
        let opts = self.stream_headers.get(&next.file_path).cloned();
        Some((next, opts, self.load_generation))
    }
}

#[derive(Clone)]
pub struct AudioEngine {
    inner: Arc<Mutex<EngineInner>>,
    #[cfg_attr(any(not(feature = "cpal-output"), target_os = "android"), allow(dead_code))]
    stream_error_flag: Arc<AtomicBool>,
    #[cfg(all(feature = "cpal-output", not(target_os = "android")))]
    _stream_guard: Arc<Mutex<Option<SendStream>>>,
}

#[cfg(all(feature = "cpal-output", not(target_os = "android")))]
struct SendStream(#[allow(dead_code)] cpal::Stream);
#[cfg(all(feature = "cpal-output", not(target_os = "android")))]
unsafe impl Send for SendStream {}

impl AudioEngine {
    pub fn new() -> Self {
        #[cfg(any(not(feature = "cpal-output"), target_os = "android"))]
        let (out_sample_rate, backend_name) = (
            48_000u32,
            if cfg!(target_os = "android") {
                "android-webview".to_string()
            } else {
                "headless".to_string()
            },
        );

        // Probe default output device on a short-lived worker thread so WASAPI COM initialization
        // on Windows never conflicts with Tauri/WebView2's STA main UI thread, and wrap in
        // catch_unwind so missing/broken audio backends can never crash startup.
        #[cfg(all(feature = "cpal-output", not(target_os = "android")))]
        let (out_sample_rate, backend_name) = std::thread::spawn(|| {
            std::panic::catch_unwind(|| {
                use cpal::traits::{DeviceTrait, HostTrait};
                let host = cpal::default_host();
                if let Some(device) = host.default_output_device() {
                    if let Ok(config) = device.default_output_config() {
                        let sr = config.sample_rate().0;
                        let name = format!("cpal ({} Hz, {} ch)", sr, config.channels());
                        return (sr, name);
                    }
                }
                (48_000u32, "no-output-device".to_string())
            })
            .unwrap_or_else(|_| (48_000u32, "audio-init-fallback".to_string()))
        })
        .join()
        .unwrap_or_else(|_| (48_000u32, "audio-init-fallback".to_string()));

        let inner = Arc::new(Mutex::new(EngineInner {
            status: "stopped".to_string(),
            queue: Vec::new(),
            original_queue: Vec::new(),
            queue_index: 0,
            queue_version: 0,
            load_generation: 0,
            loading_track: false,
            shuffle: false,
            repeat_mode: "off".to_string(),
            volume: 0.85,
            speed: 1.0,
            gapless: true,
            error: None,
            audio_backend: backend_name,
            mixer: VarispeedMixer::new(out_sample_rate),
            dsp: DspProcessor::new(out_sample_rate),
            stream_headers: HashMap::new(),
            stream_resolver: None,
            resolving_next: false,
        }));

        Self {
            inner,
            stream_error_flag: Arc::new(AtomicBool::new(false)),
            #[cfg(all(feature = "cpal-output", not(target_os = "android")))]
            _stream_guard: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_stream_resolver(&self, resolver: StreamResolverFn) {
        if let Ok(mut g) = self.inner.lock() {
            g.stream_resolver = Some(resolver);
        }
    }

    pub fn set_stream_headers(
        &self,
        url: String,
        user_agent: Option<String>,
        extra_headers: Option<String>,
    ) {
        self.set_stream_opts(url, user_agent, extra_headers, None);
    }

    pub fn set_stream_opts(
        &self,
        url: String,
        user_agent: Option<String>,
        extra_headers: Option<String>,
        cookies_file: Option<std::path::PathBuf>,
    ) {
        if let Ok(mut g) = self.inner.lock() {
            if g.stream_headers.len() > 64 {
                g.stream_headers.clear();
            }
            g.stream_headers.insert(
                url,
                HttpStreamOpts {
                    user_agent,
                    extra_headers,
                    cookies_file,
                },
            );
        }
    }

    #[cfg(all(feature = "cpal-output", not(target_os = "android")))]
    fn build_output_stream(&self) -> Option<SendStream> {
        use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
        let host = cpal::default_host();
        let device = host.default_output_device()?;
        let config = match device.default_output_config() {
            Ok(c) => c,
            Err(e) => {
                crate::logger::log_line("ERROR", "cpal", &format!("default_output_config failed: {e}"));
                return None;
            }
        };
        let out_sample_rate = config.sample_rate().0;
        let channels = config.channels() as usize;
        if let Ok(mut g) = self.inner.lock() {
            g.audio_backend = format!("cpal ({} Hz, {} ch)", out_sample_rate, channels);
            g.dsp.set_sample_rate(out_sample_rate);
        }

        let inner_cb = Arc::clone(&self.inner);
        let guard_cb = Arc::clone(&self._stream_guard);
        let err_flag_cb = Arc::clone(&self.stream_error_flag);
        let err_flag_err = Arc::clone(&self.stream_error_flag);
        let mut scratch = vec![0.0f32; 4096 * 2];

        let stream_res = match config.sample_format() {
            cpal::SampleFormat::F32 => device.build_output_stream(
                &config.into(),
                move |data: &mut [f32], _| {
                    if err_flag_cb.load(Ordering::Relaxed) {
                        data.fill(0.0);
                        return;
                    }
                    let frames = data.len() / channels.max(1);
                    if scratch.len() < frames * 2 {
                        scratch.resize(frames * 2, 0.0);
                    }
                    let mut need_bg_advance = false;
                    let mut need_bg_preload: Option<(Track, Option<HttpStreamOpts>, u64)> = None;
                    let mut need_stop_stream = false;
                    {
                        // Never block the real-time ALSA thread on mutex contention (eliminates underruns).
                        let mut g = match inner_cb.try_lock() {
                            Ok(g) => g,
                            Err(_) => {
                                data.fill(0.0);
                                return;
                            }
                        };
                        if g.status != "playing" || g.loading_track {
                            data.fill(0.0);
                            return;
                        }
                        let vol = g.volume;
                        let spd = g.speed;
                        let gapless = g.gapless;
                        let xfade = g.dsp.config().crossfade_sec;
                        let advanced = g.mixer.render_stereo_with_crossfade(
                            &mut scratch[..frames * 2],
                            frames,
                            vol,
                            spd,
                            gapless,
                            xfade,
                        );
                        g.dsp.process_interleaved(&mut scratch[..frames * 2]);
                        if let Some(err) = g.mixer.take_last_error() {
                            g.error = Some(err);
                        }
                        if advanced {
                            need_bg_preload = g.on_gapless_advance();
                        } else if !g.mixer.has_active_track() {
                            if g.next_track_index().is_some() && !g.resolving_next {
                                g.resolving_next = true;
                                need_bg_advance = true;
                            } else if !g.resolving_next {
                                g.status = "stopped".to_string();
                                g.queue.clear();
                                g.original_queue.clear();
                                g.queue_index = 0;
                                g.queue_version = g.queue_version.wrapping_add(1);
                                need_stop_stream = true;
                            }
                        }
                    }
                    if need_bg_advance || need_bg_preload.is_some() || need_stop_stream {
                        let engine_bg = AudioEngine {
                            inner: Arc::clone(&inner_cb),
                            stream_error_flag: Arc::clone(&err_flag_cb),
                            _stream_guard: Arc::clone(&guard_cb),
                        };
                        std::thread::spawn(move || {
                            if need_stop_stream {
                                engine_bg.set_stream_active(false);
                            } else if need_bg_advance {
                                let _ = engine_bg.advance_after_eof();
                            } else if let Some((next_tr, opts, my_gen)) = need_bg_preload {
                                engine_bg.preload_track_outside_lock(next_tr, opts, my_gen);
                            }
                        });
                    }
                    for f in 0..frames {
                        let l = scratch[f * 2];
                        let r = scratch[f * 2 + 1];
                        for c in 0..channels {
                            data[f * channels + c] = if c == 0 {
                                l
                            } else if c == 1 {
                                r
                            } else {
                                (l + r) * 0.5
                            };
                        }
                    }
                },
                move |err| {
                    // Log once per error episode instead of spinning POLLERR forever.
                    if !err_flag_err.swap(true, Ordering::AcqRel) {
                        crate::logger::log_line("WARN", "cpal", &format!("Audio stream error: {err}"));
                    }
                },
                None,
            ),
            _ => Err(cpal::BuildStreamError::StreamConfigNotSupported),
        };

        match stream_res {
            Ok(stream) => {
                if let Err(e) = stream.play() {
                    crate::logger::log_line("ERROR", "cpal", &format!("stream.play() failed: {e}"));
                    return None;
                }
                self.stream_error_flag.store(false, Ordering::Release);
                Some(SendStream(stream))
            }
            Err(e) => {
                crate::logger::log_line("ERROR", "cpal", &format!("build_output_stream failed: {e}"));
                None
            }
        }
    }

    fn set_stream_active(&self, active: bool) {
        #[cfg(all(feature = "cpal-output", not(target_os = "android")))]
        {
            if active {
                let need_rebuild = {
                    let guard = match self._stream_guard.lock() {
                        Ok(g) => g,
                        Err(_) => return,
                    };
                    guard.is_none() || self.stream_error_flag.load(Ordering::Acquire)
                };
                if need_rebuild {
                    // Drop any broken stream outside inner lock, then open a fresh one.
                    if let Ok(mut guard) = self._stream_guard.lock() {
                        let old = guard.take();
                        drop(guard);
                        drop(old);
                    }
                    let built = self.build_output_stream();
                    if let Ok(mut guard) = self._stream_guard.lock() {
                        *guard = built;
                    }
                }
            } else {
                // Close stream completely instead of calling stream.pause() (fixes PipeWire/ALSA POLLERR).
                if let Ok(mut guard) = self._stream_guard.lock() {
                    let old = guard.take();
                    drop(guard);
                    drop(old);
                }
                self.stream_error_flag.store(false, Ordering::Release);
            }
        }
        #[cfg(any(not(feature = "cpal-output"), target_os = "android"))]
        let _ = active;
    }

    fn preload_track_outside_lock(&self, next: Track, opts: Option<HttpStreamOpts>, my_gen: u64) {
        let dur = next.duration_ms.unwrap_or(0).max(0) as u64;
        let dec = open_decoder_with_headers(Path::new(&next.file_path), dur, opts.as_ref()).ok();
        let old_next = if let Ok(mut g) = self.inner.lock() {
            if g.load_generation == my_gen && g.gapless {
                let prev = g.mixer.take_next();
                g.mixer.set_next(dec);
                prev
            } else {
                dec
            }
        } else {
            dec
        };
        drop(old_next);
    }

    fn spawn_preload_if_needed(&self, next_info: Option<(Track, Option<HttpStreamOpts>, u64)>) {
        if let Some((next, opts, my_gen)) = next_info {
            let engine = self.clone();
            let _ = std::thread::Builder::new()
                .name("soundical-preload".to_string())
                .spawn(move || {
                    engine.preload_track_outside_lock(next, opts, my_gen);
                });
        }
    }

    /// Opens the given track completely OUTSIDE `self.inner` mutex so UI ticks/state never stall.
    /// On all platforms, tries the native `stream_resolver` (`VISIONOS` + cache) first for `ytm://`,
    /// falling back seamlessly to `ytm://` (`yt-dlp` pipe) on desktop if native resolution fails.
    #[cfg_attr(target_os = "android", allow(dead_code))]
    fn open_track_outside_lock(
        &self,
        mut track: Track,
        opts: Option<HttpStreamOpts>,
        resolver: Option<StreamResolverFn>,
    ) -> AppResult<(Box<dyn AudioDecoder>, Option<HttpStreamOpts>)> {
        let mut final_opts = opts;
        if let Some(vid) = track.file_path.strip_prefix("ytm://").map(|s| s.to_string()) {
            if let Some(res_fn) = resolver {
                match res_fn(&vid) {
                    Ok((resolved_url, ua, extra_hdrs)) => {
                        final_opts = Some(HttpStreamOpts {
                            user_agent: ua,
                            extra_headers: extra_hdrs,
                            cookies_file: None,
                        });
                        track.file_path = resolved_url;
                    }
                    Err(e) => {
                        #[cfg(target_os = "android")]
                        return Err(e);
                        #[cfg(not(target_os = "android"))]
                        crate::logger::log_line(
                            "WARN",
                            "audio",
                            &format!("native ytm resolver failed for {vid}, falling back to yt-dlp pipe: {e}"),
                        );
                    }
                }
            }
        }

        let dur = track.duration_ms.unwrap_or(0).max(0) as u64;
        let dec = open_decoder_with_headers(Path::new(&track.file_path), dur, final_opts.as_ref())?;
        Ok((dec, final_opts))
    }

    fn load_prepared_track(
        &self,
        my_gen: u64,
        track: Track,
        opts: Option<HttpStreamOpts>,
        resolver: Option<StreamResolverFn>,
        old_cur: Option<Box<dyn AudioDecoder>>,
        old_next: Option<Box<dyn AudioDecoder>>,
    ) -> AppResult<PlaybackState> {
        // Drop old decoders completely OUTSIDE the lock!
        drop(old_cur);
        drop(old_next);

        // On Android, Chromium WebView's hardware <audio> engine handles playback natively
        // (including Opus, FLAC, MP3, M4A, and YT Music streams) without Rust ffmpeg/cpal.
        #[cfg(target_os = "android")]
        {
            let _ = (track, opts, resolver);
            let mut g = self.inner.lock().unwrap();
            if g.load_generation == my_gen {
                g.loading_track = false;
                g.resolving_next = false;
                g.status = "playing".to_string();
                g.error = None;
                g.queue_version = g.queue_version.wrapping_add(1);
            }
            return Ok(self.snapshot(&g));
        }

        #[cfg(not(target_os = "android"))]
        {
        let opened = self.open_track_outside_lock(track, opts, resolver.clone());

        let (snap, preload_info, prefetch_ytm, stale_dec) = match opened {
            Ok((dec, _final_opts)) => {
                let mut g = self.inner.lock().unwrap();
                if g.load_generation != my_gen {
                    let s = self.snapshot(&g);
                    (s, None, None, Some(dec))
                } else {
                    // Never overwrite `slot.file_path` with expiring googlevideo URLs — keep `ytm://{vid}`!
                    g.mixer.set_current(dec);
                    g.loading_track = false;
                    g.resolving_next = false;
                    g.status = "playing".to_string();
                    g.error = None;
                    g.queue_version = g.queue_version.wrapping_add(1);
                    let next_opt = g.next_track();
                    let preload = if g.gapless {
                        next_opt
                            .as_ref()
                            .filter(|n| !is_lazy_ytm(&n.file_path) && !is_http_url(&n.file_path))
                            .map(|n| {
                                let o = g.stream_headers.get(&n.file_path).cloned();
                                (n.clone(), o, my_gen)
                            })
                    } else {
                        None
                    };
                    let prefetch = next_opt
                        .as_ref()
                        .and_then(|n| n.file_path.strip_prefix("ytm://").map(|v| v.to_string()));
                    (self.snapshot(&g), preload, prefetch, None)
                }
            }
            Err(e) => {
                let mut g = self.inner.lock().unwrap();
                if g.load_generation == my_gen {
                    g.loading_track = false;
                    g.resolving_next = false;
                    g.error = Some(e.to_string());
                    g.status = "stopped".to_string();
                    g.queue_version = g.queue_version.wrapping_add(1);
                }
                drop(g);
                self.set_stream_active(false);
                crate::logger::log_line("ERROR", "audio", &format!("open_track failed: {e}"));
                return Err(e);
            }
        };

        if let Some(unused) = stale_dec {
            drop(unused);
            return Ok(snap);
        }

        self.set_stream_active(true);
        self.spawn_preload_if_needed(preload_info);

        // Metrolist/Limusic pattern: warm STREAM_URL_CACHE for the next YT Music track in background
        if let (Some(next_vid), Some(res_fn)) = (prefetch_ytm, resolver) {
            let _ = std::thread::Builder::new()
                .name("soundical-ytm-prefetch".to_string())
                .spawn(move || {
                    let _ = res_fn(&next_vid);
                });
        }

        Ok(snap)
        }
    }

    #[cfg_attr(any(not(feature = "cpal-output"), target_os = "android"), allow(dead_code))]
    fn advance_after_eof(&self) -> AppResult<PlaybackState> {
        let (track, opts, resolver, my_gen, old_cur, old_next) = {
            let mut g = self.inner.lock().unwrap();
            g.resolving_next = false;
            let Some(next_idx) = g.next_track_index() else {
                g.status = "stopped".to_string();
                g.queue.clear();
                g.original_queue.clear();
                g.queue_index = 0;
                g.queue_version = g.queue_version.wrapping_add(1);
                g.load_generation = g.load_generation.wrapping_add(1);
                let old_c = g.mixer.take_current();
                let old_n = g.mixer.take_next();
                let snap = self.snapshot(&g);
                drop(g);
                drop(old_c);
                drop(old_n);
                self.set_stream_active(false);
                return Ok(snap);
            };
            g.queue_index = next_idx;
            g.load_generation = g.load_generation.wrapping_add(1);
            g.loading_track = true;
            let Some(tr) = g.current_track() else {
                g.loading_track = false;
                let snap = self.snapshot(&g);
                return Ok(snap);
            };
            let o = g.stream_headers.get(&tr.file_path).cloned();
            let r = g.stream_resolver.clone();
            let my_gen = g.load_generation;
            let old_c = g.mixer.take_current();
            let old_n = g.mixer.take_next();
            (tr, o, r, my_gen, old_c, old_n)
        };
        match self.load_prepared_track(my_gen, track, opts, resolver, old_cur, old_next) {
            Ok(s) => Ok(s),
            Err(e) => {
                crate::logger::log_line("WARN", "audio", &format!("Auto-advance failed: {e}"));
                Ok(self.state())
            }
        }
    }

    pub fn play_queue(&self, tracks: Vec<Track>, start_index: usize) -> AppResult<PlaybackState> {
        let (track, opts, resolver, my_gen, old_cur, old_next) = {
            let mut g = self.inner.lock().unwrap();
            if tracks.is_empty() {
                return Ok(self.snapshot(&g));
            }
            let idx = start_index.min(tracks.len() - 1);
            g.original_queue = tracks.clone();
            if g.shuffle && tracks.len() > 1 {
                let mut active = tracks;
                let current = active.remove(idx);
                shuffle_slice(&mut active);
                active.insert(0, current);
                g.queue = active;
                g.queue_index = 0;
            } else {
                g.queue = tracks;
                g.queue_index = idx;
            }
            g.queue_version = g.queue_version.wrapping_add(1);
            g.load_generation = g.load_generation.wrapping_add(1);
            g.loading_track = true;
            g.error = None;
            g.resolving_next = false;
            let Some(tr) = g.current_track() else {
                g.loading_track = false;
                return Ok(self.snapshot(&g));
            };
            let o = g.stream_headers.get(&tr.file_path).cloned();
            let r = g.stream_resolver.clone();
            let my_gen = g.load_generation;
            let old_c = g.mixer.take_current();
            let old_n = g.mixer.take_next();
            (tr, o, r, my_gen, old_c, old_n)
        };
        self.load_prepared_track(my_gen, track, opts, resolver, old_cur, old_next)
    }

    pub fn append_radio_tracks(&self, expected_version: u64, tracks: Vec<Track>) {
        if tracks.is_empty() {
            return;
        }
        if let Ok(mut g) = self.inner.lock() {
            if g.queue_version != expected_version || g.queue.is_empty() {
                return;
            }
            for t in tracks {
                if !g.queue.iter().any(|existing| existing.id == t.id) {
                    g.queue.push(t.clone());
                    g.original_queue.push(t);
                }
            }
        }
    }

    pub fn current_queue_version(&self) -> u64 {
        self.inner.lock().map(|g| g.queue_version).unwrap_or(0)
    }

    pub fn enqueue_next(&self, track: Track) -> AppResult<PlaybackState> {
        let should_start = {
            let mut g = self.inner.lock().unwrap();
            if g.queue.is_empty() {
                true
            } else {
                let insert_at = (g.queue_index + 1).min(g.queue.len());
                g.queue.insert(insert_at, track.clone());
                g.original_queue.push(track.clone());
                g.queue_version = g.queue_version.wrapping_add(1);
                false
            }
        };
        if should_start {
            self.play_queue(vec![track], 0)
        } else {
            Ok(self.state())
        }
    }

    pub fn enqueue_back(&self, track: Track) -> AppResult<PlaybackState> {
        let should_start = {
            let mut g = self.inner.lock().unwrap();
            if g.queue.is_empty() {
                true
            } else {
                g.queue.push(track.clone());
                g.original_queue.push(track.clone());
                g.queue_version = g.queue_version.wrapping_add(1);
                false
            }
        };
        if should_start {
            self.play_queue(vec![track], 0)
        } else {
            Ok(self.state())
        }
    }

    pub fn pause(&self) -> PlaybackState {
        let snap = {
            let mut g = self.inner.lock().unwrap();
            if g.status == "playing" {
                g.status = "paused".to_string();
            }
            self.snapshot(&g)
        };
        self.set_stream_active(false);
        snap
    }

    pub fn resume(&self) -> PlaybackState {
        let (snap, should_play) = {
            let mut g = self.inner.lock().unwrap();
            let sp = g.status == "paused" && g.mixer.has_active_track();
            if sp {
                g.status = "playing".to_string();
            }
            (self.snapshot(&g), sp)
        };
        if should_play {
            self.set_stream_active(true);
        }
        snap
    }

    pub fn stop(&self) -> PlaybackState {
        let (snap, old_cur, old_next) = {
            let mut g = self.inner.lock().unwrap();
            g.status = "stopped".to_string();
            g.queue.clear();
            g.original_queue.clear();
            g.queue_index = 0;
            g.queue_version = g.queue_version.wrapping_add(1);
            g.load_generation = g.load_generation.wrapping_add(1);
            g.loading_track = false;
            g.error = None;
            g.resolving_next = false;
            let old_c = g.mixer.take_current();
            let old_n = g.mixer.take_next();
            (self.snapshot(&g), old_c, old_n)
        };
        drop(old_cur);
        drop(old_next);
        self.set_stream_active(false);
        snap
    }

    pub fn next(&self) -> AppResult<PlaybackState> {
        let prep = {
            let mut g = self.inner.lock().unwrap();
            if g.queue.is_empty() {
                return Ok(self.snapshot(&g));
            }
            let target_idx = if g.repeat_mode == "one" {
                Some(g.queue_index)
            } else if g.queue_index + 1 < g.queue.len() {
                Some(g.queue_index + 1)
            } else if g.repeat_mode == "all" {
                Some(0)
            } else {
                None
            };
            let Some(next_idx) = target_idx else {
                g.status = "stopped".to_string();
                g.queue.clear();
                g.original_queue.clear();
                g.queue_index = 0;
                g.queue_version = g.queue_version.wrapping_add(1);
                g.load_generation = g.load_generation.wrapping_add(1);
                let old_c = g.mixer.take_current();
                let old_n = g.mixer.take_next();
                let snap = self.snapshot(&g);
                drop(g);
                drop(old_c);
                drop(old_n);
                self.set_stream_active(false);
                return Ok(snap);
            };
            g.queue_index = next_idx;
            g.load_generation = g.load_generation.wrapping_add(1);
            g.loading_track = true;
            let tr = g.current_track().unwrap();
            let o = g.stream_headers.get(&tr.file_path).cloned();
            let r = g.stream_resolver.clone();
            let my_gen = g.load_generation;
            let old_c = g.mixer.take_current();
            let old_n = g.mixer.take_next();
            (tr, o, r, my_gen, old_c, old_n)
        };
        let (track, opts, resolver, my_gen, old_cur, old_next) = prep;
        self.load_prepared_track(my_gen, track, opts, resolver, old_cur, old_next)
    }

    pub fn prev(&self) -> AppResult<PlaybackState> {
        let action = {
            let mut g = self.inner.lock().unwrap();
            let activate = g.status == "playing";
            if g.mixer.current_position_ms() > 3000 {
                let _ = g.mixer.seek_ms(0);
                None
            } else if g.queue_index > 0 {
                g.queue_index -= 1;
                g.load_generation = g.load_generation.wrapping_add(1);
                g.loading_track = true;
                let tr = g.current_track().unwrap();
                let o = g.stream_headers.get(&tr.file_path).cloned();
                let r = g.stream_resolver.clone();
                let my_gen = g.load_generation;
                let old_c = g.mixer.take_current();
                let old_n = g.mixer.take_next();
                Some((tr, o, r, my_gen, old_c, old_n))
            } else {
                let _ = g.mixer.seek_ms(0);
                None
            }
            .map(|x| (x, activate))
        };
        if let Some(((track, opts, resolver, my_gen, old_cur, old_next), _)) = action {
            self.load_prepared_track(my_gen, track, opts, resolver, old_cur, old_next)
        } else {
            Ok(self.state())
        }
    }

    pub fn seek_ms(&self, position_ms: u64) -> AppResult<PlaybackState> {
        // Perform seek on taken decoder outside the lock so ffmpeg respawn never stalls UI ticks.
        let taken = {
            let mut g = self.inner.lock().unwrap();
            let my_gen = g.load_generation;
            let dec = g.mixer.take_current();
            if dec.is_some() {
                g.loading_track = true;
            }
            (my_gen, dec)
        };
        let (my_gen, Some(mut dec)) = taken else {
            return Ok(self.state());
        };
        let seek_res = dec.seek_ms(position_ms);
        let snap = {
            let mut g = self.inner.lock().unwrap();
            if g.load_generation == my_gen {
                g.mixer.set_current(dec);
                g.loading_track = false;
            }
            self.snapshot(&g)
        };
        seek_res?;
        Ok(snap)
    }

    pub fn set_volume(&self, volume: f32) -> PlaybackState {
        let mut g = self.inner.lock().unwrap();
        g.volume = volume.clamp(0.0, 1.5);
        self.snapshot(&g)
    }

    pub fn set_speed(&self, speed: f32) -> PlaybackState {
        let mut g = self.inner.lock().unwrap();
        g.speed = speed.clamp(0.25, 2.5);
        self.snapshot(&g)
    }

    pub fn get_dsp_config(&self) -> DspConfig {
        let g = self.inner.lock().unwrap();
        g.dsp.config()
    }

    pub fn set_dsp_config(&self, config: DspConfig) -> DspConfig {
        let mut g = self.inner.lock().unwrap();
        let eff_speed = if config.varispeed_enabled {
            config.varispeed.clamp(0.5, 1.5)
        } else {
            1.0
        };
        g.speed = eff_speed;
        g.dsp.apply_config(config);
        g.dsp.config()
    }

    pub fn set_gapless(&self, enabled: bool) -> PlaybackState {
        let (snap, preload_info, old_next) = {
            let mut g = self.inner.lock().unwrap();
            g.gapless = enabled;
            if enabled {
                let p = g
                    .next_track()
                    .filter(|n| !is_lazy_ytm(&n.file_path) && !is_http_url(&n.file_path))
                    .map(|n| {
                        let o = g.stream_headers.get(&n.file_path).cloned();
                        (n, o, g.load_generation)
                    });
                (self.snapshot(&g), p, None)
            } else {
                let old = g.mixer.take_next();
                (self.snapshot(&g), None, old)
            }
        };
        drop(old_next);
        self.spawn_preload_if_needed(preload_info);
        snap
    }

    pub fn set_shuffle(&self, enabled: bool) -> PlaybackState {
        let (snap, preload_info) = {
            let mut g = self.inner.lock().unwrap();
            if g.shuffle == enabled {
                return self.snapshot(&g);
            }
            g.shuffle = enabled;
            let mut preload = None;
            if g.queue.len() > 1 {
                if enabled {
                    if g.original_queue.is_empty() {
                        g.original_queue = g.queue.clone();
                    }
                    let current_idx = g.queue_index.min(g.queue.len() - 1);
                    let current = g.queue.remove(current_idx);
                    shuffle_slice(&mut g.queue);
                    g.queue.insert(0, current);
                    g.queue_index = 0;
                } else if !g.original_queue.is_empty() {
                    let current_id = g.current_track().map(|t| t.id);
                    g.queue = g.original_queue.clone();
                    g.queue_index = current_id
                        .and_then(|id| g.queue.iter().position(|t| t.id == id))
                        .unwrap_or(0);
                }
                g.queue_version = g.queue_version.wrapping_add(1);
                if g.gapless {
                    preload = g
                        .next_track()
                        .filter(|n| !is_lazy_ytm(&n.file_path) && !is_http_url(&n.file_path))
                        .map(|n| {
                            let o = g.stream_headers.get(&n.file_path).cloned();
                            (n, o, g.load_generation)
                        });
                }
            }
            (self.snapshot(&g), preload)
        };
        self.spawn_preload_if_needed(preload_info);
        snap
    }

    pub fn set_repeat_mode(&self, mode: String) -> PlaybackState {
        let (snap, preload_info) = {
            let mut g = self.inner.lock().unwrap();
            g.repeat_mode = match mode.as_str() {
                "all" => "all".to_string(),
                "one" => "one".to_string(),
                _ => "off".to_string(),
            };
            let preload = if g.gapless {
                g.next_track()
                    .filter(|n| !is_lazy_ytm(&n.file_path) && !is_http_url(&n.file_path))
                    .map(|n| {
                        let o = g.stream_headers.get(&n.file_path).cloned();
                        (n, o, g.load_generation)
                    })
            } else {
                None
            };
            (self.snapshot(&g), preload)
        };
        self.spawn_preload_if_needed(preload_info);
        snap
    }

    pub fn state(&self) -> PlaybackState {
        let g = self.inner.lock().unwrap();
        self.snapshot(&g)
    }

    pub fn tick(&self) -> PlaybackTick {
        let g = self.inner.lock().unwrap();
        let current = g.queue.get(g.queue_index);
        let duration_ms = g
            .mixer
            .current_duration_ms()
            .max(current.and_then(|t| t.duration_ms).unwrap_or(0).max(0) as u64);
        PlaybackTick {
            status: g.status.clone(),
            current_track_id: current.map(|t| t.id.clone()),
            position_ms: g.mixer.current_position_ms(),
            duration_ms,
            queue_index: g.queue_index,
            queue_len: g.queue.len(),
            queue_version: g.queue_version,
            volume: g.volume,
            speed: g.speed,
            shuffle: g.shuffle,
            repeat_mode: g.repeat_mode.clone(),
            error: g.error.clone(),
        }
    }

    fn snapshot(&self, g: &EngineInner) -> PlaybackState {
        let current = g.current_track();
        let next = g.next_track();
        let duration_ms = g
            .mixer
            .current_duration_ms()
            .max(current.as_ref().and_then(|t| t.duration_ms).unwrap_or(0).max(0) as u64);
        PlaybackState {
            status: g.status.clone(),
            current_track: current,
            next_track: next,
            position_ms: g.mixer.current_position_ms(),
            duration_ms,
            volume: g.volume,
            speed: g.speed,
            gapless: g.gapless,
            queue_index: g.queue_index,
            queue_len: g.queue.len(),
            audio_backend: g.audio_backend.clone(),
            error: g.error.clone(),
            shuffle: g.shuffle,
            repeat_mode: g.repeat_mode.clone(),
            queue: g.queue.clone(),
        }
    }
}
