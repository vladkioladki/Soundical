use crate::audio::AudioEngine;
use crate::models::PlaybackState;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
use std::sync::{Arc, Mutex};
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
use std::time::Duration;

#[derive(Clone)]
pub struct OsMediaControls {
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    inner: Arc<Mutex<Option<MediaControls>>>,
}

impl OsMediaControls {
    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    pub fn new(audio: AudioEngine, hwnd: Option<*mut std::ffi::c_void>) -> Self {
        #[cfg(target_os = "windows")]
        if hwnd.is_none() {
            return Self {
                inner: Arc::new(Mutex::new(None)),
            };
        }
        let config = PlatformConfig {
            dbus_name: "soundical",
            display_name: "Soundical",
            hwnd,
        };
        let mut controls_opt = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            MediaControls::new(config).ok()
        }))
        .ok()
        .flatten();
        if let Some(ref mut controls) = controls_opt {
            let engine = audio.clone();
            let _ = controls.attach(move |event: MediaControlEvent| match event {
                MediaControlEvent::Play => {
                    engine.resume();
                }
                MediaControlEvent::Pause => {
                    engine.pause();
                }
                MediaControlEvent::Toggle => {
                    let st = engine.state();
                    if st.status == "playing" {
                        engine.pause();
                    } else {
                        engine.resume();
                    }
                }
                MediaControlEvent::Next => {
                    let _ = engine.next();
                }
                MediaControlEvent::Previous => {
                    let _ = engine.prev();
                }
                MediaControlEvent::Stop => {
                    engine.stop();
                }
                MediaControlEvent::SetPosition(pos) => {
                    let _ = engine.seek_ms(pos.0.as_millis() as u64);
                }
                #[cfg(target_os = "linux")]
                MediaControlEvent::SetVolume(vol) => {
                    engine.set_volume(vol as f32);
                }
                _ => {}
            });
        }
        Self {
            inner: Arc::new(Mutex::new(controls_opt)),
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    pub fn new(_audio: AudioEngine, _hwnd: Option<*mut std::ffi::c_void>) -> Self {
        Self {}
    }

    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    pub fn sync(&self, state: &PlaybackState, album: Option<&str>, cover_url: Option<&str>) {
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
        let Some(controls) = guard.as_mut() else {
            return;
        };

        if let Some(track) = state.current_track.as_ref() {
            let dur = state.duration_ms.max(track.duration_ms.unwrap_or(0).max(0) as u64);
            let _ = controls.set_metadata(MediaMetadata {
                title: Some(&track.title),
                album,
                artist: track.artist.as_deref(),
                cover_url,
                duration: if dur > 0 {
                    Some(Duration::from_millis(dur))
                } else {
                    None
                },
            });
        }

        let progress = Some(MediaPosition(Duration::from_millis(state.position_ms)));
        let playback = match state.status.as_str() {
            "playing" => MediaPlayback::Playing { progress },
            "paused" => MediaPlayback::Paused { progress },
            _ => MediaPlayback::Stopped,
        };
        let _ = controls.set_playback(playback);
    }

    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    pub fn sync(&self, _state: &PlaybackState, _album: Option<&str>, _cover_url: Option<&str>) {}
}
