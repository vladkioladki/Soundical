import { useEffect, useState } from "react";
import { invoke as tauriInvoke, convertFileSrc } from "@tauri-apps/api/core";
import { mockInvoke } from "./browserMock";

function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return tauriInvoke<T>(cmd, args);
  }
  return mockInvoke<T>(cmd, args);
}
import type {
  ApplyTagsReport,
  ConversionReport,
  DspConfig,
  LyricsResult,
  LyricsSource,
  PlaybackState,
  PlaybackTick,
  Release,
  ReleaseDetail,
  RepeatMode,
  ScanReport,
  ScrapedRelease,
  Shelf,
  Sticker,
  TagDiffRow,
  TagPatch,
  Track,
  YtAuthConfig,
  YtAuthStatus,
  YtmBrowsePage,
  YtmChannel,
  YtmItem,
  YtMusicItem,
  YtStreamInfo,
} from "./types";

export const api = {
  scanFolder: (path: string) => invoke<ScanReport>("scan_folder", { path }),
  listLibraryFolders: () => invoke<string[]>("list_library_folders"),
  addLibraryFolder: (path: string) => invoke<ScanReport>("add_library_folder", { path }),
  removeLibraryFolder: (path: string, removeTracks = true) =>
    invoke<string[]>("remove_library_folder", { path, removeTracks }),
  listIgnoredFolders: () => invoke<string[]>("list_ignored_folders"),
  addIgnoredFolder: (path: string) => invoke<string[]>("add_ignored_folder", { path }),
  removeIgnoredFolder: (path: string) => invoke<string[]>("remove_ignored_folder", { path }),
  listDirectorySubdirs: (path: string) => invoke<string[]>("list_directory_subdirs", { path }),
  getDspConfig: () => invoke<DspConfig>("get_dsp_config"),
  setDspConfig: (config: DspConfig) => invoke<DspConfig>("set_dsp_config", { config }),
  rescanFolder: (path: string) => invoke<ScanReport>("rescan_folder", { path }),
  rescanAllFolders: () => invoke<ScanReport>("rescan_all_folders"),
  getLastLibraryPath: () => invoke<string | null>("get_last_library_path"),
  getAppSetting: (key: string) => invoke<string | null>("get_app_setting", { key }),
  setAppSetting: (key: string, value: string) =>
    invoke<void>("set_app_setting", { key, value }),
  hideToTray: () => invoke<void>("hide_to_tray"),
  convertTracksToOpus: (
    trackIds: string[],
    bitrateKbps: number,
    outputDir: string,
    preserveMetadata: boolean
  ) =>
    invoke<ConversionReport>("convert_tracks_to_opus", {
      trackIds,
      bitrateKbps,
      outputDir,
      preserveMetadata,
    }),
  replaceTracksWithOpus: (
    trackIds: string[],
    bitrateKbps: number,
    preserveMetadata: boolean
  ) =>
    invoke<ConversionReport>("replace_tracks_with_opus", {
      trackIds,
      bitrateKbps,
      preserveMetadata,
    }),
  ytmusicSearch: (
    query: string,
    filter: string,
    provider: string,
    pipedInstance: string,
    auth?: YtAuthConfig | null
  ) =>
    invoke<YtMusicItem[]>("ytmusic_search", {
      query,
      filter,
      provider,
      pipedInstance,
      auth: auth ?? null,
    }),
  ytmusicResolveStream: (
    videoId: string,
    provider: string,
    pipedInstance: string,
    auth?: YtAuthConfig | null
  ) =>
    invoke<YtStreamInfo>("ytmusic_resolve_stream", {
      videoId,
      provider,
      pipedInstance,
      auth: auth ?? null,
    }),
  ytmusicCheckAuth: (auth: YtAuthConfig) =>
    invoke<YtAuthStatus>("ytmusic_check_auth", { auth }),
  ytmusicGetAuthStatus: (auth?: YtAuthConfig | null) =>
    invoke<YtAuthStatus>("ytmusic_get_auth_status", { auth: auth ?? null }),
  ytmusicOpenLogin: () => invoke<void>("ytmusic_open_login"),
  ytmusicOpenLoginWindow: () => invoke<void>("ytmusic_open_login_window"),
  ytmusicFinishLoginWindow: () =>
    invoke<YtAuthStatus>("ytmusic_finish_login_window"),
  ytmusicSaveCookieAuth: (rawCookie: string) =>
    invoke<YtAuthStatus>("ytmusic_save_cookie_auth", { rawCookie }),
  ytmusicLogout: () => invoke<void>("ytmusic_logout"),
  ytmusicListChannels: () => invoke<YtmChannel[]>("ytmusic_list_channels"),
  ytmusicSelectChannel: (pageId: string | null) =>
    invoke<YtAuthStatus>("ytmusic_select_channel", { pageId }),
  ytmusicHome: () => invoke<YtmBrowsePage>("ytmusic_home"),
  ytmusicExplore: () => invoke<YtmBrowsePage>("ytmusic_explore"),
  ytmusicLibrary: (section: string) =>
    invoke<YtmBrowsePage>("ytmusic_library", { section }),
  ytmusicBrowse: (browseId: string) =>
    invoke<YtmBrowsePage>("ytmusic_browse", { browseId }),
  ytmusicSearchRich: (query: string, filter = "all") =>
    invoke<YtmBrowsePage>("ytmusic_search_rich", { query, filter }),
  ytmusicSuggestions: (query: string) =>
    invoke<string[]>("ytmusic_suggestions", { query }),
  ytmusicRadio: (videoId: string, playlistId?: string | null) =>
    invoke<YtmItem[]>("ytmusic_radio", {
      videoId,
      playlistId: playlistId ?? null,
    }),
  ytmusicSetLike: (videoId: string, liked: boolean) =>
    invoke<void>("ytmusic_set_like", { videoId, liked }),
  getPlaybackTick: () => invoke<PlaybackTick>("get_playback_tick"),
  ytmusicDownloadTrack: (
    videoId: string,
    outputDir: string,
    bitrateKbps: number,
    auth?: YtAuthConfig | null
  ) =>
    invoke<string>("ytmusic_download_track", {
      videoId,
      outputDir,
      bitrateKbps,
      auth: auth ?? null,
    }),
  playYtmusicTrack: (params: {
    videoId: string;
    title: string;
    artist: string;
    durationMs: number | null;
    provider: string;
    pipedInstance: string;
    auth?: YtAuthConfig | null;
  }) =>
    invoke<PlaybackState>("play_ytmusic_track", {
      videoId: params.videoId,
      title: params.title,
      artist: params.artist,
      durationMs: params.durationMs,
      provider: params.provider,
      pipedInstance: params.pipedInstance,
      auth: params.auth ?? null,
    }),
  playYtmusicQueue: (
    items: YtMusicItem[],
    startIndex: number,
    provider: string,
    pipedInstance: string,
    auth?: YtAuthConfig | null,
    autoRadio = true
  ) =>
    invoke<PlaybackState>("play_ytmusic_queue", {
      items,
      startIndex,
      autoRadio,
      provider,
      pipedInstance,
      auth: auth ?? null,
    }),
  listReleases: (search?: string) =>
    invoke<Release[]>("list_releases", { search: search || null }),
  listReleasesFiltered: (filters: {
    search?: string;
    mediaType?: string | null;
    shelfId?: string | null;
    stickerId?: string | null;
  }) =>
    invoke<Release[]>("list_releases_filtered", {
      search: filters.search || null,
      mediaType: filters.mediaType || null,
      shelfId: filters.shelfId || null,
      stickerId: filters.stickerId || null,
    }),
  getReleaseDetail: (releaseId: string) =>
    invoke<ReleaseDetail | null>("get_release_detail", { releaseId }),
  listAllTracks: (search?: string) =>
    invoke<Track[]>("list_all_tracks", { search: search || null }),
  setReleaseRating: (releaseId: string, rating: number) =>
    invoke<void>("set_release_rating", { releaseId, rating }),
  setTrackRating: (trackId: string, rating: number) =>
    invoke<void>("set_track_rating", { trackId, rating }),
  updateReleaseMediaType: (releaseId: string, mediaType: string) =>
    invoke<void>("update_release_media_type", { releaseId, mediaType }),
  updateReleaseShelf: (releaseId: string, shelfId: string | null) =>
    invoke<void>("update_release_shelf", { releaseId, shelfId }),
  updateReleaseEdition: (releaseId: string, edition: string | null) =>
    invoke<void>("update_release_edition", { releaseId, edition }),
  updateReleaseMetadata: (params: {
    releaseId: string;
    title: string | null;
    artist: string | null;
    year: number | null;
    edition: string | null;
    writeToFiles: boolean;
  }) =>
    invoke<ApplyTagsReport>("update_release_metadata", {
      releaseId: params.releaseId,
      title: params.title,
      artist: params.artist,
      year: params.year,
      edition: params.edition,
      writeToFiles: params.writeToFiles,
    }),
  createBoxset: (title: string, artist: string, year?: number | null) =>
    invoke<string>("create_boxset", { title, artist, year: year ?? null }),
  setReleaseParentBoxset: (releaseId: string, parentBoxsetId: string | null) =>
    invoke<void>("set_release_parent_boxset", { releaseId, parentBoxsetId }),
  updateReleaseExtras: (releaseId: string, customExtrasJson: string | null) =>
    invoke<void>("update_release_extras", { releaseId, customExtrasJson }),
  listShelves: () => invoke<Shelf[]>("list_shelves"),
  createShelf: (name: string) => invoke<Shelf>("create_shelf", { name }),
  deleteShelf: (shelfId: string) => invoke<void>("delete_shelf", { shelfId }),
  listStickers: () => invoke<Sticker[]>("list_stickers"),
  createSticker: (label: string, colorHex: string, style?: string) =>
    invoke<Sticker>("create_sticker", { label, colorHex, style: style ?? "round" }),
  deleteSticker: (stickerId: string) => invoke<void>("delete_sticker", { stickerId }),
  attachReleaseSticker: (
    releaseId: string,
    stickerId: string,
    posX: number,
    posY: number,
    rotationDeg: number
  ) =>
    invoke<void>("attach_release_sticker", {
      releaseId,
      stickerId,
      posX,
      posY,
      rotationDeg,
    }),
  removeReleaseSticker: (releaseId: string, stickerId: string) =>
    invoke<void>("remove_release_sticker", { releaseId, stickerId }),
  clearLibrary: () => invoke<void>("clear_library"),
  exportBackupJson: (targetPath: string) =>
    invoke<string>("export_backup_json", { targetPath }),
  importBackupJson: (sourcePath: string) =>
    invoke<number>("import_backup_json", { sourcePath }),
  playRelease: (releaseId: string, startTrackIndex: number) =>
    invoke<PlaybackState>("play_release", { releaseId, startTrackIndex }),
  playTracks: (trackIds: string[], startIndex: number) =>
    invoke<PlaybackState>("play_tracks", { trackIds, startIndex }),
  pause: () => invoke<PlaybackState>("pause_playback"),
  resume: () => invoke<PlaybackState>("resume_playback"),
  stop: () => invoke<PlaybackState>("stop_playback"),
  next: () => invoke<PlaybackState>("next_track"),
  prev: () => invoke<PlaybackState>("prev_track"),
  seek: (positionMs: number) => invoke<PlaybackState>("seek_track", { positionMs }),
  setVolume: (volume: number) => invoke<PlaybackState>("set_volume", { volume }),
  setVarispeed: (speed: number) => invoke<PlaybackState>("set_varispeed", { speed }),
  setGapless: (enabled: boolean) => invoke<PlaybackState>("set_gapless", { enabled }),
  setShuffle: (enabled: boolean) => invoke<PlaybackState>("set_shuffle", { enabled }),
  setRepeatMode: (mode: RepeatMode) => invoke<PlaybackState>("set_repeat_mode", { mode }),
  getPlaybackState: () => invoke<PlaybackState>("get_playback_state"),
  previewBatchAutoNumber: (releaseId: string, start: number, discNumber: number) =>
    invoke<TagDiffRow[]>("preview_batch_auto_number", { releaseId, start, discNumber }),
  previewBatchFindReplace: (
    releaseId: string,
    field: string,
    find: string,
    replace: string,
    useRegex: boolean
  ) =>
    invoke<TagDiffRow[]>("preview_batch_find_replace", {
      releaseId,
      field,
      find,
      replace,
      useRegex,
    }),
  previewBatchFilenameTags: (releaseId: string, pattern: string) =>
    invoke<TagDiffRow[]>("preview_batch_filename_tags", { releaseId, pattern }),
  applyBatchTags: (patches: TagPatch[], writeToFiles: boolean) =>
    invoke<ApplyTagsReport>("apply_batch_tags", { patches, writeToFiles }),
  scrapeMetadata: (
    source: string,
    artist: string,
    title: string,
    discogsToken?: string
  ) =>
    invoke<ScrapedRelease[]>("scrape_metadata", {
      source,
      artist,
      title,
      discogsToken: discogsToken || null,
    }),
  applyScrapedCover: (releaseId: string, coverUrl: string) =>
    invoke<string>("apply_scraped_cover", { releaseId, coverUrl }),
  saveReleaseImageDataUrl: (releaseId: string, target: string, dataUrl: string) =>
    invoke<string>("save_release_image_data_url", { releaseId, target, dataUrl }),
  setReleaseCoverFile: (releaseId: string, sourcePath: string) =>
    invoke<string>("set_release_cover_file", { releaseId, sourcePath }),
  readImageDataUrl: (path: string) =>
    invoke<string>("read_image_data_url", { path }),
  convertReleaseAudio: (
    releaseId: string,
    targetFormat: string,
    bitrateKbps: number,
    outputDir: string,
    preserveMetadata: boolean
  ) =>
    invoke<ConversionReport>("convert_release_audio", {
      releaseId,
      targetFormat,
      bitrateKbps,
      outputDir,
      preserveMetadata,
    }),
  getLocalLyrics: (audioPath: string) =>
    invoke<LyricsResult | null>("get_local_lyrics", { audioPath }),
  loadLrcLyrics: (lrcPath: string) =>
    invoke<LyricsResult>("load_lrc_lyrics", { lrcPath }),
  fetchOnlineLyrics: (
    artist: string,
    title: string,
    source?: LyricsSource,
    videoId?: string | null
  ) =>
    invoke<LyricsResult>("fetch_online_lyrics", {
      artist,
      title,
      source: source ?? "auto",
      videoId: videoId ?? null,
    }),
  deleteReleases: (releaseIds: string[]) =>
    invoke<number>("delete_releases", { releaseIds }),
  mergeArtists: (sourceArtists: string[], targetArtist: string) =>
    invoke<number>("merge_artists", { sourceArtists, targetArtist }),
  bulkSetReleasesArtist: (releaseIds: string[], artist: string) =>
    invoke<number>("bulk_set_releases_artist", { releaseIds, artist }),
  importYtmusicRelease: (params: {
    title: string;
    artist: string;
    coverUrl?: string | null;
    year?: number | null;
    mediaType?: string;
    items: YtMusicItem[];
  }) =>
    invoke<string>("import_ytmusic_release", {
      title: params.title,
      artist: params.artist,
      coverUrl: params.coverUrl ?? null,
      year: params.year ?? null,
      mediaType: params.mediaType ?? "cd",
      items: params.items,
    }),
  readCoverCached: (path: string, thumb: boolean) =>
    invoke<string>("read_cover_cached", { path, thumb }),
  enqueueYtmusicTrack: (item: YtMusicItem, playNext: boolean) =>
    invoke<PlaybackState>("enqueue_ytmusic_track", { item, playNext }),
  logFrontendEvent: (level: string, source: string, message: string) =>
    invoke<void>("log_frontend_event", { level, source, message }),
  getRecentLogs: (maxLines = 120) =>
    invoke<string>("get_recent_logs", { maxLines }),
  getLogFilePath: () => invoke<string>("get_log_file_path"),
  setLoggingEnabled: (enabled: boolean) =>
    invoke<void>("set_logging_enabled", { enabled }),
  clearLogs: () => invoke<void>("clear_logs"),
  getCoverCacheStats: () =>
    invoke<{ total_bytes: number; thumb_bytes: number; file_count: number }>(
      "get_cover_cache_stats"
    ),
  clearCoverThumbCache: () => invoke<number>("clear_cover_thumb_cache"),
  setCoverCacheLimitMb: (limitMb: number) =>
    invoke<number>("set_cover_cache_limit_mb", { limitMb }),
};

function isExternalOrDirectUrl(path: string): boolean {
  return (
    path.startsWith("data:") ||
    path.startsWith("http://") ||
    path.startsWith("https://") ||
    path.startsWith("blob:")
  );
}

export function coverUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (isExternalOrDirectUrl(path)) return path;
  const cached = getCachedCoverUrl(path, false);
  if (cached) return cached;
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return null;
  }
  return path;
}

const MAX_DATA_URL_CACHE = 32;
const resolvedImageCache = new Map<string, string>();

function setBoundedCache(key: string, value: string) {
  if (resolvedImageCache.has(key)) {
    resolvedImageCache.delete(key);
  } else if (resolvedImageCache.size >= MAX_DATA_URL_CACHE) {
    const oldest = resolvedImageCache.keys().next().value;
    if (oldest !== undefined) resolvedImageCache.delete(oldest);
  }
  resolvedImageCache.set(key, value);
}

// Deduplicated, concurrency-limited LRU Blob URL cache for Tauri covers (avoids WebKitGTK asset:// bugs)
const MAX_BLOB_CACHE = 180;
const blobCache = new Map<string, string>();
const inFlightCoverMap = new Map<string, Promise<string | null>>();
const MAX_CONCURRENT_COVER_IPC = 4;
let activeCoverIpc = 0;
const coverIpcQueue: Array<() => void> = [];

function pumpCoverQueue() {
  while (activeCoverIpc < MAX_CONCURRENT_COVER_IPC && coverIpcQueue.length > 0) {
    const run = coverIpcQueue.shift()!;
    activeCoverIpc++;
    run();
  }
}

function runWithCoverSlot<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    coverIpcQueue.push(() => {
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeCoverIpc = Math.max(0, activeCoverIpc - 1);
          pumpCoverQueue();
        });
    });
    pumpCoverQueue();
  });
}

function setBlobCached(key: string, url: string) {
  if (blobCache.has(key)) {
    blobCache.delete(key);
  } else if (blobCache.size >= MAX_BLOB_CACHE) {
    const oldest = blobCache.keys().next().value;
    if (oldest !== undefined) {
      const oldUrl = blobCache.get(oldest);
      blobCache.delete(oldest);
      if (oldUrl && oldUrl.startsWith("blob:")) {
        URL.revokeObjectURL(oldUrl);
      }
    }
  }
  blobCache.set(key, url);
}

function dataUrlToBlobUrl(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return dataUrl;
  const header = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binStr = atob(b64);
  const len = binStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

export function getCachedCoverUrl(
  path: string | null | undefined,
  thumb = false
): string | null {
  if (!path) return null;
  if (isExternalOrDirectUrl(path)) return path;
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!inTauri) return path;

  const exactKey = `${thumb ? "t:" : "f:"}${path}`;
  const exact = blobCache.get(exactKey);
  if (exact) {
    setBlobCached(exactKey, exact);
    return exact;
  }
  // Fallback to full/thumb sibling if already loaded (zero flash on switch)
  const siblingKey = `${thumb ? "f:" : "t:"}${path}`;
  const sibling = blobCache.get(siblingKey);
  if (sibling) {
    return sibling;
  }
  return null;
}

export async function resolveCoverUrl(
  path: string | null | undefined,
  thumb = false
): Promise<string | null> {
  if (!path) return null;
  if (isExternalOrDirectUrl(path)) return path;
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!inTauri) return path;

  const key = `${thumb ? "t:" : "f:"}${path}`;
  const existing = blobCache.get(key);
  if (existing) {
    setBlobCached(key, existing);
    return existing;
  }
  const pending = inFlightCoverMap.get(key);
  if (pending) return pending;

  const promise = runWithCoverSlot(async () => {
    try {
      const dataUrl = await api.readCoverCached(path, thumb);
      if (!dataUrl) return null;
      const blobUrl = dataUrlToBlobUrl(dataUrl);
      setBlobCached(key, blobUrl);
      return blobUrl;
    } catch (err) {
      void api
        .logFrontendEvent("WARN", "cover", `Failed to load cover ${path}: ${String(err)}`)
        .catch(() => {});
      return null;
    } finally {
      inFlightCoverMap.delete(key);
    }
  });
  inFlightCoverMap.set(key, promise);
  return promise;
}

export function warmCoverCache(paths: Array<string | null | undefined>, thumb: boolean): void {
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!inTauri) return;
  let queued = 0;
  for (const p of paths) {
    if (!p || isExternalOrDirectUrl(p)) continue;
    const key = `${thumb ? "t:" : "f:"}${p}`;
    if (blobCache.has(key) || inFlightCoverMap.has(key)) continue;
    void resolveCoverUrl(p, thumb);
    queued++;
    if (queued >= 6) break;
  }
}

/**
 * Resolves a local filesystem path into a CORS-safe data: URL under Tauri 2 (preventing WebKitGTK
 * WebGL/canvas taint failures inside the Art Studio editor). Bounded to 32 entries to cap RAM.
 */
export async function resolveImageSrc(
  path: string | null | undefined
): Promise<string | null> {
  if (!path) return null;
  if (isExternalOrDirectUrl(path)) return path;
  const existing = resolvedImageCache.get(path);
  if (existing) {
    setBoundedCache(path, existing);
    return existing;
  }
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (!inTauri) return path;
  try {
    const dataUrl = await api.readImageDataUrl(path);
    setBoundedCache(path, dataUrl);
    return dataUrl;
  } catch {
    try {
      return convertFileSrc(path);
    } catch {
      return null;
    }
  }
}

export function toImageUrl(path: string | null | undefined): string | null {
  return getCachedCoverUrl(path, false);
}

/**
 * Verified Blob-backed cover hook for <img> tags: returns null while loading so WebKitGTK
 * never flashes broken `[?]` icons or triggers `asset://` GLib-GIO-CRITICAL warnings.
 */
export function useResolvedImage(
  path: string | null | undefined,
  thumb = false
): string | null {
  const [src, setSrc] = useState<string | null>(() => getCachedCoverUrl(path, thumb));

  useEffect(() => {
    if (!path) {
      setSrc(null);
      return;
    }
    const cached = getCachedCoverUrl(path, thumb);
    if (cached) {
      setSrc(cached);
    } else {
      setSrc(null);
    }
    const key = `${thumb ? "t:" : "f:"}${path}`;
    const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!inTauri || isExternalOrDirectUrl(path) || blobCache.has(key)) {
      return;
    }
    let cancelled = false;
    void resolveCoverUrl(path, thumb).then((resolved) => {
      if (!cancelled && resolved) setSrc(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [path, thumb]);

  return src;
}

export function formatTime(ms: number | null | undefined): string {
  if (!ms || ms < 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
