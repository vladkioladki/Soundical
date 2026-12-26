# Third-Party Licenses & Notices

Soundical is built on open-source software. Below are the primary dependencies and their respective licenses:

| Project | Purpose | License |
| --- | --- | --- |
| [Tauri 2](https://tauri.app/) | Cross-platform desktop & mobile application shell | MIT / Apache-2.0 |
| [React](https://react.dev/) | User interface library | MIT |
| [Lucide](https://lucide.dev/) | UI iconography | ISC |
| [Symphonia](https://github.com/pdeljanov/Symphonia) | Pure-Rust audio decoding (FLAC, MP3, AAC, OGG, WAV, ALAC) | MPL-2.0 |
| [CPAL](https://github.com/RustAudio/cpal) | Cross-platform low-level audio output | Apache-2.0 |
| [Lofty](https://github.com/Serial-ATA/lofty-rs) | Audio metadata / tag reading and writing | MIT / Apache-2.0 |
| [Rusqlite](https://github.com/rusqlite/rusqlite) | Embedded SQLite database engine | MIT |
| [Reqwest](https://github.com/seanmonstar/reqwest) | Async HTTP client (rustls) | MIT / Apache-2.0 |
| [image-rs](https://github.com/image-rs/image) | Cover art decoding, resizing, and thumbnail caching | MIT / Apache-2.0 |
| [Souvlaki](https://github.com/Sinono3/souvlaki) | OS media controls (Linux MPRIS, Windows SMTC, macOS) | MIT |
| [FFmpeg](https://ffmpeg.org/) *(external binary)* | Streaming audio decode & in-place Opus conversion | LGPL-2.1+ / GPL-2.0+ |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) *(optional external fallback)* | Fallback stream extractor & Opus downloader | Unlicense |

## Visual & Architectural Inspiration
- UI design & tactile shelf inspiration: [YesPlayMusic](https://github.com/qier222/YesPlayMusic) (GPL-3.0), [CDShelf](https://github.com/carolra79/cdshelf/), [Spun](https://github.com/yappologistic/Spun)
- Native YouTube Music InnerTube streaming patterns: [Metrolist](https://github.com/MetrolistGroup/Metrolist) (GPL-3.0), [Limusic](https://github.com/SimoHypers/limusic)
