export type ViewMode = "shelf" | "coverflow";

export type LibraryTab = "all" | "albums" | "songs" | "playlists" | "artists" | "ytmusic";

export type SortMode = "title" | "release_date" | "color";

export type RepeatMode = "off" | "all" | "one";

export type MediaType = "cd" | "vinyl" | "cassette" | "boxset";

export type ThemeId =
  | "obsidian"
  | "amoled"
  | "nord"
  | "catppuccin"
  | "tokyonight"
  | "gruvbox"
  | "rosepine"
  | "paper";

export type CornerStyle = "sharp" | "rounded" | "soft";
export type UiDensity = "compact" | "balanced" | "airy";
export type SpineStyle = "vibrant" | "matte" | "minimal";
export type AnimationSpeed = "snappy" | "smooth" | "cinematic";
export type VinylSide = "right" | "left";
export type ReplayGainMode = "off" | "track" | "album";
export type YtProvider = "auto" | "ytdlp" | "piped";
export type CoverScraperSource = "all" | "itunes" | "deezer" | "musicbrainz" | "ytmusic";
export type CatalogIndexMode = "always" | "auto_hide" | "off";
export type TimelineMode = "years" | "alphabet" | "index" | "off";
export type LayoutMode = "auto" | "desktop" | "mobile";
export type YtAuthMode = "none" | "browser_cookies" | "cookies_file";
export type YtBrowser = "firefox" | "chrome" | "chromium" | "brave" | "edge";

export interface CustomThemeTokens {
  bg: string;
  surface: string;
  surfaceElev: string;
  dockBg: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
}

export type ColorAlgo = "histogram" | "vibrant" | "dominant" | "pastel" | "deep";
export type IconPack = "apple" | "material";
export type AppLanguage = "uk" | "en";

export interface YtmChannel {
  name: string;
  handle: string | null;
  page_id: string | null;
  avatar_url: string | null;
  is_selected: boolean;
}

export interface YtAuthConfig {
  auth_mode: YtAuthMode | string;
  browser: YtBrowser | string;
  cookies_path?: string | null;
}

export interface YtAuthStatus {
  authenticated: boolean;
  premium_audio: boolean;
  account_name?: string | null;
  account_handle?: string | null;
  avatar_url?: string | null;
  detail: string;
}

export interface YtmItem {
  id: string;
  video_id: string | null;
  browse_id: string | null;
  playlist_id: string | null;
  title: string;
  subtitle: string;
  artist: string;
  album: string | null;
  album_browse_id?: string | null;
  artist_browse_id?: string | null;
  duration_ms: number | null;
  thumbnail_url: string | null;
  item_type: "song" | "video" | "album" | "playlist" | "artist" | string;
  is_explicit: boolean;
}

export interface YtmSection {
  title: string;
  subtitle: string | null;
  layout: "quick_picks" | "carousel" | "list" | "top_card" | string;
  items: YtmItem[];
  browse_id: string | null;
}

export interface YtmBrowsePage {
  title: string;
  subtitle: string | null;
  description: string | null;
  thumbnail_url: string | null;
  playlist_id: string | null;
  browse_type: string;
  sections: YtmSection[];
  tracks: YtmItem[];
}

export interface PlaybackTick {
  status: string;
  current_track_id: string | null;
  position_ms: number;
  duration_ms: number;
  queue_index: number;
  queue_len: number;
  queue_version: number;
  volume: number;
  speed: number;
  shuffle: boolean;
  repeat_mode: string;
  error: string | null;
}

export type ShelfEntry =
  | { kind: "album"; id: string; title: string; subtitle: string; year: number | null; release: Release }
  | { kind: "playlist"; id: string; title: string; subtitle: string; year: number | null; shelf: Shelf; releases: Release[] };

export interface PlacedSticker {
  sticker_id: string;
  label: string;
  color_hex: string;
  style: string | null;
  pos_x: number;
  pos_y: number;
  rotation_deg: number;
}

export interface Sticker {
  id: string;
  label: string;
  color_hex: string;
  style: string | null;
}

export interface Shelf {
  id: string;
  name: string;
  sort_order: number;
}

export interface CustomExtras {
  spine?: string;
  back_cover?: string;
  inner_sleeve?: string;
  disc_art?: string;
  obi_strip?: string;
  liner_notes?: string;
  color_hex?: string;
  edition_group?: string;
}

export interface Release {
  id: string;
  title: string;
  artist: string;
  edition: string | null;
  year: number | null;
  media_type: MediaType | string;
  parent_boxset_id: string | null;
  shelf_id: string | null;
  sort_order: number;
  custom_extras_json: string | null;
  cover_path: string | null;
  rating: number;
  track_count: number;
  total_duration_ms: number;
  stickers: PlacedSticker[];
}

export interface Track {
  id: string;
  release_id: string;
  file_path: string;
  disc_number: number;
  track_number: number | null;
  title: string;
  artist: string | null;
  duration_ms: number | null;
  format: string | null;
  bitrate_kbps: number | null;
  replaygain_track: number | null;
  replaygain_album: number | null;
  rating: number;
}

export interface ReleaseDetail {
  release: Release;
  tracks: Track[];
  stickers: PlacedSticker[];
  child_releases: Release[];
}

export interface ScanReport {
  root_path: string;
  files_found: number;
  tracks_indexed: number;
  releases_indexed: number;
  errors: number;
  elapsed_ms: number;
}

export interface PlaybackState {
  status: "stopped" | "playing" | "paused" | string;
  current_track: Track | null;
  next_track: Track | null;
  position_ms: number;
  duration_ms: number;
  volume: number;
  speed: number;
  gapless: boolean;
  queue_index: number;
  queue_len: number;
  audio_backend: string;
  error: string | null;
  shuffle?: boolean;
  repeat_mode?: RepeatMode | string;
  queue?: Track[];
}

export interface AppSettings {
  // Themes & Visuals
  theme: ThemeId;
  useAlbumAccent: boolean;
  customAccentHex: string;
  cornerStyle: CornerStyle;
  uiDensity: UiDensity;
  spineStyle: SpineStyle;
  spineWidth: number;
  showSpineThumbnails: boolean;
  showStickers: boolean;
  showCatalogBadges: boolean;
  showGenresAndEditions: boolean;
  showTrackCount: boolean;
  colorAlgo: ColorAlgo;
  iconPack: IconPack;
  language: AppLanguage;
  catalogIndexMode: CatalogIndexMode;
  timelineMode: TimelineMode;
  catalogIndexHideDelaySec: number;
  showTimelineScrubber: boolean;
  washIntensity: number;
  layoutMode: LayoutMode;

  // Advanced Theme & Typography
  customTokens: Partial<CustomThemeTokens>;
  fontFamily: string;
  customFontName: string;
  baseFontSize: number;
  headingWeight: number;
  letterSpacingEm: number;
  customCss: string;

  // Animations & Cover Flow
  animationsEnabled: boolean;
  animationSpeed: AnimationSpeed;
  coverFlowVinylEnabled: boolean;
  coverFlowVinylSide: VinylSide;

  // Audio & Playback
  gapless: boolean;
  replayGainMode: ReplayGainMode;
  autoFetchLyrics: boolean;
  straightLyricsCover: boolean;
  showAudioStats: boolean;

  // YouTube Music (hybrid streaming + downloader + Premium account)
  ytMusicEnabled: boolean;
  ytMusicProvider: YtProvider;
  ytMusicPipedInstance: string;
  ytAuthMode: YtAuthMode;
  ytBrowser: YtBrowser;
  ytCookiesPath: string;
  ytDownloadDir: string;
  ytDownloadBitrate: 64 | 128 | 160;
  pinnedYtTracks: YtMusicItem[];

  // Advanced & System
  preferredScraper: CoverScraperSource;
  autoScanOnStart: boolean;
  minimizeToTray: boolean;
  gamepadEnabled: boolean;
  loggingEnabled: boolean;
  coverCacheLimitMb: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "obsidian",
  useAlbumAccent: true,
  customAccentHex: "#ff6b3d",
  cornerStyle: "rounded",
  uiDensity: "balanced",
  spineStyle: "vibrant",
  spineWidth: 42,
  showSpineThumbnails: true,
  showStickers: true,
  showCatalogBadges: true,
  showGenresAndEditions: true,
  showTrackCount: true,
  colorAlgo: "histogram",
  iconPack: "apple",
  language: "uk",
  catalogIndexMode: "always",
  timelineMode: "years",
  catalogIndexHideDelaySec: 2.5,
  showTimelineScrubber: true,
  washIntensity: 72,
  layoutMode: "auto",

  customTokens: {},
  fontFamily: "system",
  customFontName: "",
  baseFontSize: 13,
  headingWeight: 800,
  letterSpacingEm: -0.02,
  customCss: "",

  animationsEnabled: true,
  animationSpeed: "smooth",
  coverFlowVinylEnabled: true,
  coverFlowVinylSide: "right",

  gapless: true,
  replayGainMode: "off",
  autoFetchLyrics: true,
  straightLyricsCover: false,
  showAudioStats: true,

  ytMusicEnabled: true,
  ytMusicProvider: "auto",
  ytMusicPipedInstance: "https://pipedapi.kavin.rocks",
  ytAuthMode: "none",
  ytBrowser: "firefox",
  ytCookiesPath: "",
  ytDownloadDir: "",
  ytDownloadBitrate: 160,
  pinnedYtTracks: [],

  preferredScraper: "all",
  autoScanOnStart: false,
  minimizeToTray: false,
  gamepadEnabled: false,
  loggingEnabled: true,
  coverCacheLimitMb: 150,
};

export interface YtMusicItem {
  video_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number | null;
  thumbnail_url: string | null;
  item_type: string;
}

export interface YtStreamInfo {
  video_id: string;
  title: string;
  artist: string;
  duration_ms: number;
  thumbnail_url: string | null;
  stream_url: string;
  user_agent?: string | null;
  http_headers?: string | null;
  bitrate_kbps?: number | null;
}

export interface LyricLine {
  time_ms: number;
  text: string;
}

export interface LyricsResult {
  source: string;
  synced: boolean;
  lines: LyricLine[];
  raw_text: string;
}

export interface TagPatch {
  track_id: string;
  title?: string;
  artist?: string;
  track_number?: number;
  disc_number?: number;
}

export interface TagDiffRow {
  track_id: string;
  file_path: string;
  old_title: string;
  new_title: string;
  old_artist: string;
  new_artist: string;
  old_track_number: number | null;
  new_track_number: number | null;
  old_disc_number: number;
  new_disc_number: number;
  changed: boolean;
}

export interface ApplyTagsReport {
  updated_db: number;
  written_files: number;
  file_errors: string[];
  write_to_files: boolean;
}

export interface ScrapedRelease {
  source: string;
  external_id: string;
  title: string;
  artist: string;
  year: number | null;
  country: string | null;
  format: string | null;
  edition: string | null;
  catalog_number: string | null;
  cover_url: string | null;
}

export interface ConversionReport {
  converted: number;
  failed: number;
  output_files: string[];
  errors: string[];
}

export type EqMode = "8band" | "graphic" | "parametric";
export type EqFilterType = "peaking" | "lowshelf" | "highshelf";
export type ReverbPreset = "room" | "hall" | "plate" | "cathedral" | "lofi_tape" | "spring";
export type LyricsSource = "auto" | "lrclib" | "lrclib_search" | "netease" | "lyrics_ovh" | "ytmusic";

export interface EqBandConfig {
  filter_type: EqFilterType;
  freq_hz: number;
  gain_db: number;
  q: number;
}

export interface DspConfig {
  eq_enabled: boolean;
  eq_mode: EqMode;
  preamp_db: number;
  eq_bands: EqBandConfig[];
  varispeed_enabled: boolean;
  varispeed: number;
  reverb_enabled: boolean;
  reverb_preset: ReverbPreset;
  reverb_mix: number;
  reverb_decay: number;
  reverb_damping: number;
  crossfade_sec: number;
}
