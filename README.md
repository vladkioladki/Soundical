<p align="center">
  <img src="public/soundical-logo.svg" alt="Soundical Logo" width="84" height="84" />
</p>

<h1 align="center">Soundical</h1>

<p align="center">
  <strong>Tactile local-first &amp; hybrid YouTube Music player built with Tauri 2, Rust, and React.</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0--beta.1-ff6b3d?style=flat-square" alt="Beta 1" />
  <img src="https://img.shields.io/badge/stack-Tauri%202%20%2B%20Rust%20%2B%20React-1f2026?style=flat-square" alt="Stack" />
  <img src="https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20Android-2f5a9e?style=flat-square" alt="Platforms" />
  <img src="https://img.shields.io/badge/license-GPL--3.0-2d6a4f?style=flat-square" alt="GPL-3.0" />
</p>

---

## Highlights

- **Tactile Spine Shelf &amp; Cover Flow** — Browse your local library as vertical album spines with a real-data timeline scrubber, smooth panoramic scrolling, and a 3D Cover Flow view with an optional sliding &amp; spinning vinyl record.
- **Edition Grouping &amp; Switcher** — Merge multiple editions of the same album (e.g., *Original*, *Mono*, *Super Deluxe*) into one clean entry and switch editions in a single click.
- **5 Cover Color Engines + Spectrum Sorting** — Choose between 5 cover color extraction algorithms (*Histogram*, *Vibrant*, *Dominant*, *Pastel*, *Deep*), set custom per-album colors, and sort your shelf by cover color spectrum.
- **Hybrid Native YouTube Music** — Built-in InnerTube `WEB_REMIX` Home, Charts, Explore, Library, Search + autocomplete, Brand Account / channel switching (`X-Goog-PageId`), fast `VISIONOS` direct Opus streaming (works even without login), track context menus (*Go to Album*, *Go to Artist*, *Play Next*, *Add to Queue*), direct album/playlist import into your native shelf, and batch Opus downloading.
- **Library &amp; Metadata Toolkit** — Multi-folder scanning, batch Library Editor (multi-select delete, artist merging, queued metadata editing), manual &amp; scraped tags (iTunes, Deezer, MusicBrainz, Discogs, YT Music), built-in layered Cover &amp; Spine Art Studio, and in-place Opus (`64k`/`128k`/`160k`) conversion.
- **Native Performance &amp; System Integration** — Rust `Symphonia` + `CPAL` audio engine (0% idle CPU, gapless playback, varispeed), Linux MPRIS / Windows SMTC media controls, tray minimization, auto-trimmed diagnostics log (`512 KB` cap, toggleable), and configurable cover cache limits.
- **Bilingual UI &amp; Deep Customization** — Ukrainian (`Українська`) and English UI, 8 global themes (*Obsidian*, *AMOLED*, *Nord*, *Catppuccin*, *Tokyo Night*, *Gruvbox*, *Rosé Pine*, *Paper*), Easy &amp; Advanced CSS theme editor, font picker, and Apple / Material icon styles.

---

## Screenshots

### Spine Shelf (Sorted by Cover Color)
![Soundical Spine Shelf](docs/screenshots/shelf-color-sort.png)

### Cover Flow with Spinning Vinyl
![Soundical Cover Flow](docs/screenshots/coverflow.png)

### Album Detail, Stickers, Custom Colors & In-Place Opus Converter
![Soundical Album Detail](docs/screenshots/album-detail.png)

### Global Themes, Color Engines & Deep Customization
![Soundical Themes and Settings](docs/screenshots/themes-settings.png)

---

## Downloads

Pre-built binaries for **Linux** (`.AppImage`, `.deb`), **Windows** (`.msi`, `.exe` installer & portable `.exe`), and **Android** (`.apk`) are available on the [**GitHub Releases**](https://github.com/vladkioladki/Soundical/releases) page.

---

## Quick Start (Development)

### Prerequisites
- **Node.js** 20+ &amp; `npm`
- **Rust** toolchain (`rustup`, `cargo`)
- **Linux:** `webkit2gtk`, `alsa-lib-devel`, `libappindicator`, `ffmpeg`
- **Optional:** `yt-dlp` (fallback extractor &amp; Opus downloader)

### Run locally
```bash
npm install
npm run tauri dev
```

### Build Production Bundles
```bash
# Linux (AppImage / .deb)
npm run tauri build

# Run Rust tests
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features -- --skip real_music_folder_scan_and_playback_smoke
```

Cross-platform builds for **Linux (`.AppImage`, `.deb`)**, **Windows (`.msi`, `.exe`, portable)**, and **Android (`.apk`)** are also configured in [`.github/workflows/release.yml`](.github/workflows/release.yml).

---

## Contributors

- **[@vladkioladki](https://github.com/vladkioladki)** — Creator, Product Direction, Design & Testing
- **Antigravity** *(Google DeepMind AI Assistant)* — Architecture, Rust/Tauri Backend, React UI & Release Automation

---

## License

Soundical is licensed under the **GNU General Public License v3.0** — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
