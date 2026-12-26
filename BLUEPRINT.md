# Project Blueprint: Physical-Media Local Music Player (Rust Cross-Platform)

> **Instructions for Google Antigravity:** Use this document as the master architectural specification. Build the application iteratively following the **Phased Execution Roadmap** at the bottom. Never skip a phase's verification criteria before moving to the next.

---

## 1. Vision & Core Philosophy

A hyper-fast, cross-platform local music player (**Linux x86_64**, **Windows 11**, **Android**) inspired by **Aurora on Xbox 360** (Cover Flow / 3D tactile navigation), **foobar2000** (power-user library/audio/metadata), **Windows Media Player 7 / classic iTunes** (nostalgic clarity), and minimalist **hardware CD players**.

It makes digital files (`Opus`, `FLAC`, `MP3`, etc.) feel like **owning physical media**: users organize releases as **CDs, Vinyl LPs, or Cassettes** with interactive 3D/2.5D animations, drag-and-drop shelves/crates, custom sleeves/obi strips/booklets, and tactile **3D colorful tag stickers**—while keeping a crisp, classic **2D UI** for heavy tasks like batch metadata editing, scraping, and transcoding.

**Golden Rules:**
1. **Everything is toggleable.** Authenticity mechanics (vinyl crackle, needle drop, tape rewind, DualSense controller support, lyrics engine, moving files on disk, multi-device sync, tag write-mode) must all have clean on/off toggles in Settings so users can optimize for either pure immersion or raw lightweight performance.
2. **Zero bloat.** No multi-GB embedded runtimes. Fast startup, low RAM, aggressive thumbnail caching.
3. **Non-destructive by default.** Files remain untouched in their original folder layout (`Music/Artist/Album/track.ext`) unless the user explicitly toggles disk-move or direct tag-writing.

---

## 2. Recommended Tech Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **App Framework** | **Tauri 2.0** | Single Rust codebase targeting Linux x86_64, Windows 11, and Android with tiny binaries (no Electron bloat). |
| **Core Backend** | **Rust** (`tokio`, `serde`, `rusqlite`) | Max performance for library scanning, SQLite indexing, audio pipeline, transcoding, and HTTP scraping. |
| **Audio Engine** | **`symphonia` + `cpal` + `rubato` (or pitch-linked resampler)** | Pure Rust decoding (Opus, FLAC, MP3, ALAC, WAV, OGG/Vorbis, AAC), gapless playback, ReplayGain, parametric EQ, and true **varispeed** (changing speed also shifts pitch/tuning like real vinyl/tape). |
| **Audio Transcoder** | **`ffmpeg` CLI wrapper (optional) or `libopus`/`audiopus` + `symphonia`** | Built-in mass converter (e.g., batch-convert `FLAC` library → `Opus 160 kbps` while preserving tags & artwork). |
| **Metadata I/O** | **`lofty`** (Rust crate) | Fast read/write for Opus/Vorbis Comments, FLAC, ID3v2.4, and MP4 atoms + embedded cover art. |
| **Frontend (2D + 3D)** | **React + TypeScript + React Three Fiber (Three.js / WebGL) + CSS3** | Classic crisp 2D UI for foobar2000-style tables/batch tagger + GPU-accelerated 3D/2.5D shaders for Aurora Cover Flow, jewel cases, vinyl sleeves, cassettes, and 3D tag stickers. |
| **Controller / OS Media** | **`gilrs`** (DualSense/Xbox gamepad, toggleable) + OS Media Session (`souvlaki` on Desktop, MediaSession/Android Auto on Android) | Native media keys, lock-screen controls, and optional DualSense browsing. |

---

## 3. Core Feature Specifications

### 3.1 Physical Media System (CD, Vinyl, Cassette)
* **Format Assignment:** Any album/release can be assigned a physical format: **CD**, **Vinyl LP**, **Cassette**, or **Box Set** (grouping multiple releases/editions together).
* **Drag-and-Drop Graphical Management:** Virtual shelves, racks, and record crates. Default is virtual organization only; toggleable sync to disk folders.
* **Interactive 3D/2.5D Visuals & Toggles:** Aurora Cover Flow, Vinyl turntable/sleeve/crackle/needle-drop, Cassette reels/flip/rewind SFX, CD jewel case/booklet/eject SFX.
* **Custom Physical Extras (per release):** Front cover, back cover, inner sleeve, disc/label art, obi strips, hype stickers, PDF/text liner notes.
* **3D Tag Stickers:** Colorful customizable sticker badges placed directly on a release in 3D space, doubling as functional metadata tags.

### 3.2 Audio Engine & Audiophile Playback
* **Formats:** Native support for `Opus` (priority: 160 kbps), `FLAC`, `MP3`, `ALAC`, `WAV`, `OGG`, `AAC`.
* **Playback Features:** Gapless playback & optional crossfade, ReplayGain (Track/Album), parametric EQ, bit-perfect/exclusive toggle, varispeed/pitch-lock toggle, A-B looping.
* **Built-in Mass Converter:** Batch-convert albums/playlists/folders (`FLAC` → `Opus 160 kbps`) preserving tags, ReplayGain, and artwork.

### 3.3 Metadata Editing, Scraping & Batch Tools (Classic 2D UI)
* **Write Mode Toggle:** Database-only (non-destructive) vs. write directly to audio file tags.
* **Scrapers:** MusicBrainz, Discogs, Cover Art Archive, Last.fm, iTunes & Deezer API, YouTube Music (optional).
* **Batch Operations (with live preview):** Auto-Numbering Wizard, Filename ↔ Tag Converter, Bulk Cover Art Tool, Find & Replace (Simple + Regex), Duplicate Finder & ReplayGain Batch Scanner.

### 3.4 Lyrics, Controls, Sync & Skins
* **Lyrics Engine (Fully Toggleable):** Local `.lrc` + optional auto-scraping with manual override.
* **Multi-Device Sync (Disabled by Default):** Manual `.json` export/import backups + optional local Wi-Fi P2P sync.
* **Switchable Skins:** Aurora 3D, Minimal CD Deck, Hi-Fi Table (foobar2000-style), Classic WMP 7 / iTunes.
* **Controls:** Media keys, global hotkeys, Android lock-screen & Android Auto, toggleable DualSense/Gamepad (`gilrs`).

---

## 4. Database Schema (SQLite Core)

```sql
CREATE TABLE releases (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    edition TEXT,
    year INTEGER,
    media_type TEXT NOT NULL,    -- 'cd' | 'vinyl' | 'cassette' | 'boxset'
    parent_boxset_id TEXT,
    shelf_id TEXT,
    sort_order INTEGER DEFAULT 0,
    custom_extras_json TEXT
);

CREATE TABLE tracks (
    id TEXT PRIMARY KEY,
    release_id TEXT NOT NULL,
    file_path TEXT UNIQUE NOT NULL,
    disc_number INTEGER DEFAULT 1,
    track_number INTEGER,
    title TEXT NOT NULL,
    duration_ms INTEGER,
    format TEXT,
    bitrate_kbps INTEGER,
    replaygain_track REAL,
    replaygain_album REAL
);

CREATE TABLE stickers (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    color_hex TEXT NOT NULL,
    style TEXT                   -- 'round' | 'hype' | 'tape'
);

CREATE TABLE release_stickers (
    release_id TEXT NOT NULL,
    sticker_id TEXT NOT NULL,
    pos_x REAL DEFAULT 0.75,
    pos_y REAL DEFAULT 0.15,
    rotation_deg REAL DEFAULT -8.0,
    PRIMARY KEY (release_id, sticker_id)
);
```

---

## 5. Phased Execution Roadmap

### Phase 1: Core Rust Engine & Library Scanner (Desktop MVP)
- [ ] Scaffold Tauri 2.0 project (Rust backend + React + TypeScript + R3F-ready frontend).
- [ ] Build fast recursive library scanner for `Music/Artist/Album/track.ext` using `lofty` + SQLite (`rusqlite`).
- [ ] Implement pure Rust audio playback engine (`symphonia` + `cpal`) supporting `Opus`, `FLAC`, `MP3` with gapless playback, seek, and varispeed pitch/speed link.
- [ ] Add basic JSON Backup/Export command for library metadata and ratings.
- **Verification:** Scan a folder of 20+ Opus/FLAC albums in `< 2s`, play tracks gaplessly, verify seek & varispeed.

### Phase 2: Switchable Skins & Physical Media 3D Experience
- [ ] Build theme/skin switcher with Minimal CD Deck, Hi-Fi Table, and Aurora 3D Cover Flow (React Three Fiber).
- [ ] Implement CD / Vinyl / Cassette release models with toggleable animations & SFX.
- [ ] Build drag-and-drop shelves/crates and 3D drag-and-drop tag stickers with filtering/sorting.
- [ ] Add Box Set grouping and custom extra image attachments.
- **Verification:** Drag an album to a Vinyl crate, attach a colorful sticker in 3D, filter by that sticker in the 2D table.

### Phase 3: Classic 2D Metadata Editor, Scrapers & Mass Converter
- [ ] Build classic 2D Batch Tag Editor with live diff preview and Write Mode toggle.
- [ ] Integrate MusicBrainz, Discogs, and Cover Art Archive scrapers.
- [ ] Add Auto-Numbering, Filename↔Tag templates, Find/Replace, and Bulk Cover Art wizards.
- [ ] Implement Mass Audio Converter (`FLAC` → `Opus 160 kbps`) preserving tags and artwork.
- **Verification:** Safely batch-edit a test album with preview, scrape cover art, and convert a FLAC album to Opus 160 kbps.

### Phase 4: Toggleable Extras, Android Port & Polish
- [ ] Add toggleable Lyrics Engine (local `.lrc` + optional scraper).
- [ ] Add toggleable DualSense/Gamepad support (`gilrs`).
- [ ] Port and test Tauri 2.0 Android build with touch-friendly Cover Flow, lock-screen controls, and optional Wi-Fi P2P / JSON sync.
- [ ] Final performance pass: thumbnail caching, memory profiling on Linux x86_64, Windows 11, and Android.
