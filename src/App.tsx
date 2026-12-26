import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  Compass,
  Disc3,
  FolderOpen,
  Home,
  LayoutGrid,
  ListChecks,
  ListMusic,
  Minimize2,
  Palette,
  Radio,
  RefreshCw,
  Search,
  Settings,
  User,
  X,
} from "lucide-react";
import { api } from "./api";
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type DspConfig,
  type LibraryTab,
  type PlaybackState,
  type Release,
  type ReleaseDetail,
  type RepeatMode,
  type Shelf,
  type ShelfEntry,
  type SortMode,
  type Sticker,
  type Track,
  type ViewMode,
} from "./types";
import { applySettingsToDom } from "./utils/themes";
import { getStrings } from "./utils/i18n";
import { getColorSortKey, getFallbackTheme, useAlbumTheme, useAllAlbumThemes } from "./utils/albumColor";
import { AlbumSpineShelf, type EditionGroupInfo } from "./components/AlbumSpineShelf";
import { CoverFlowView } from "./components/CoverFlowView";
import { FloatingPlayerDock } from "./components/FloatingPlayerDock";
import { NowPlayingOverlay } from "./components/NowPlayingOverlay";
import { ArtistsView, PlaylistsView, SongsListView } from "./components/LibraryViews";
import { AlbumDetailSheet, type DetailSheetMode } from "./components/AlbumDetailSheet";
import { SettingsModal } from "./components/SettingsModal";
import { SoundFxModal } from "./components/SoundFxModal";
import { MobileFolderPickerModal } from "./components/MobileFolderPickerModal";
import { BatchToolsModal } from "./components/BatchToolsModal";
import { LibraryEditModal } from "./components/LibraryEditModal";
import { ImageEditorModal, type EditTarget } from "./components/ImageEditorModal";
import { YtMusicView } from "./components/YtMusicView";
import { useGamepad } from "./hooks/useGamepad";

const SETTINGS_KEY = "soundical_settings";

const INITIAL_PLAYBACK: PlaybackState = {
  status: "stopped",
  current_track: null,
  next_track: null,
  position_ms: 0,
  duration_ms: 0,
  volume: 0.85,
  speed: 1.0,
  gapless: true,
  queue_index: 0,
  queue_len: 0,
  audio_backend: "initializing",
  error: null,
  shuffle: false,
  repeat_mode: "off",
  queue: [],
};

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        customTokens: parsed.customTokens ?? {},
        pinnedYtTracks: parsed.pinnedYtTracks ?? [],
      };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SETTINGS;
}

export function App() {
  const [viewMode, setViewMode] = useState<ViewMode>("shelf");
  const [activeTab, setActiveTab] = useState<LibraryTab>("all");
  const [sortMode, setSortMode] = useState<SortMode>("release_date");
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 768 : false
  );

  const [releases, setReleases] = useState<Release[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [libraryFolders, setLibraryFolders] = useState<string[]>([]);
  const [ignoredFolders, setIgnoredFolders] = useState<string[]>([]);
  const [folderPickerTarget, setFolderPickerTarget] = useState<"library" | "ignored" | null>(null);
  const [fxOpen, setFxOpen] = useState(false);
  const [dspConfig, setDspConfig] = useState<DspConfig>({
    eq_enabled: false,
    eq_mode: "8band",
    preamp_db: 0,
    eq_bands: [60, 170, 310, 600, 1000, 3000, 6000, 12000].map((f) => ({
      filter_type: "peaking",
      freq_hz: f,
      gain_db: 0,
      q: 1.4,
    })),
    varispeed_enabled: false,
    varispeed: 1.0,
    reverb_enabled: false,
    reverb_preset: "hall",
    reverb_mix: 0.28,
    reverb_decay: 0.65,
    reverb_damping: 0.45,
    crossfade_sec: 0,
  });
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReleaseDetail | null>(null);
  const didPickInitial = useRef(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filterShelfId, setFilterShelfId] = useState<string | null>(null);
  const [filterArtist, setFilterArtist] = useState<string | null>(null);

  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<DetailSheetMode>("album");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [libraryEditOpen, setLibraryEditOpen] = useState(false);
  const [tagQueueIds, setTagQueueIds] = useState<string[]>([]);
  const [tagQueueIdx, setTagQueueIdx] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTarget, setEditorTarget] = useState<EditTarget>("cover");

  const [scanning, setScanning] = useState(false);
  const [bootPhase, setBootPhase] = useState<"loading" | "fading" | "done">("loading");
  const [activeEditionByGroup, setActiveEditionByGroup] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [playback, setPlayback] = useState<PlaybackState>(INITIAL_PLAYBACK);
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [ytmCoverByTrackId, setYtmCoverByTrackId] = useState<Record<string, string>>({});

  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3000);
  };

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth <= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Smooth startup fade-out curtain so initial asset loading is never jarring
  useEffect(() => {
    let fadeT: ReturnType<typeof setTimeout> | null = null;
    let doneT: ReturnType<typeof setTimeout> | null = null;
    fadeT = setTimeout(() => {
      setBootPhase("fading");
      doneT = setTimeout(() => setBootPhase("done"), 460);
    }, 360);
    return () => {
      if (fadeT) clearTimeout(fadeT);
      if (doneT) clearTimeout(doneT);
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      void api.setAppSetting(SETTINGS_KEY, JSON.stringify(next)).catch(() => {});
      if ("gapless" in patch && patch.gapless !== undefined) {
        void api.setGapless(patch.gapless).then(setPlayback).catch(() => {});
      }
      if ("minimizeToTray" in patch && patch.minimizeToTray !== undefined) {
        void api
          .setAppSetting("minimize_to_tray", patch.minimizeToTray ? "true" : "false")
          .catch(() => {});
      }
      return next;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(DEFAULT_SETTINGS));
    } catch {
      // ignore
    }
    void api.setAppSetting(SETTINGS_KEY, JSON.stringify(DEFAULT_SETTINGS)).catch(() => {});
    void api.setAppSetting("minimize_to_tray", "false").catch(() => {});
    showToast("Налаштування скинуто");
  }, []);

  useEffect(() => {
    void api
      .getAppSetting(SETTINGS_KEY)
      .then((raw) => {
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<AppSettings>;
          setSettings({
            ...DEFAULT_SETTINGS,
            ...parsed,
            customTokens: parsed.customTokens ?? {},
            pinnedYtTracks: parsed.pinnedYtTracks ?? [],
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!settings.ytMusicEnabled && activeTab === "ytmusic") {
      setActiveTab("albums");
    }
  }, [settings.ytMusicEnabled, activeTab]);

  const refreshLibrary = useCallback(async () => {
    const [rels, allTrk, sh, stk, folders, ignored] = await Promise.all([
      api.listReleases(),
      api.listAllTracks(),
      api.listShelves(),
      api.listStickers(),
      api.listLibraryFolders(),
      api.listIgnoredFolders(),
    ]);
    setReleases(rels);
    setTracks(allTrk);
    setShelves(sh);
    setStickers(stk);
    setLibraryFolders(Array.isArray(folders) ? folders : []);
    setIgnoredFolders(Array.isArray(ignored) ? ignored : []);
    return rels;
  }, []);

  useEffect(() => {
    void refreshLibrary();
    void api.getPlaybackState().then(setPlayback);
    void api.getDspConfig().then(setDspConfig).catch(() => {});
  }, [refreshLibrary]);

  const lastErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (playback.error && playback.error !== lastErrorRef.current) {
      lastErrorRef.current = playback.error;
      showToast(`Помилка відтворення: ${playback.error}`);
    } else if (!playback.error) {
      lastErrorRef.current = null;
    }
  }, [playback.error]);

  const queueVersionRef = useRef<number>(0);
  const currentTrackIdRef = useRef<string | null>(null);
  currentTrackIdRef.current = playback.current_track?.id ?? null;

  // Android WebView HTML5 audio playback bridge + MediaSession (active ONLY when Rust backend is "android-webview")
  const androidAudioRef = useRef<HTMLAudioElement | null>(null);
  const androidLoadedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (playback.audio_backend !== "android-webview") return;
    if (!androidAudioRef.current) {
      const el = document.createElement("audio");
      el.style.display = "none";
      el.preload = "auto";
      el.setAttribute("playsinline", "true");
      document.body.appendChild(el);
      el.onended = () => {
        void api.next().then(setPlayback).catch(() => {});
      };
      el.ontimeupdate = () => {
        if (!Number.isFinite(el.currentTime)) return;
        setPlayback((p) => ({
          ...p,
          position_ms: Math.round(el.currentTime * 1000),
          duration_ms:
            Number.isFinite(el.duration) && el.duration > 0
              ? Math.round(el.duration * 1000)
              : p.duration_ms,
        }));
      };
      androidAudioRef.current = el;
    }
    const audio = androidAudioRef.current;
    audio.volume = Math.max(0, Math.min(1, playback.volume));
    const effSpeed = dspConfig.varispeed_enabled ? dspConfig.varispeed : 1.0;
    audio.playbackRate = effSpeed;
    (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;

    const tr = playback.current_track;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState =
        playback.status === "playing"
          ? "playing"
          : playback.status === "paused"
            ? "paused"
            : "none";
      if (tr) {
        const ytmArt = ytmCoverByTrackId[tr.id];
        navigator.mediaSession.metadata = new MediaMetadata({
          title: tr.title,
          artist: tr.artist ?? "Soundical",
          album: "Soundical",
          artwork: ytmArt ? [{ src: ytmArt, sizes: "512x512", type: "image/jpeg" }] : [],
        });
      }
      try {
        navigator.mediaSession.setActionHandler("play", () => {
          void api.resume().then(setPlayback).catch(() => {});
          void audio.play().catch(() => {});
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          void api.pause().then(setPlayback).catch(() => {});
          audio.pause();
        });
        navigator.mediaSession.setActionHandler("previoustrack", () => {
          void api.prev().then(setPlayback).catch(() => {});
        });
        navigator.mediaSession.setActionHandler("nexttrack", () => {
          void api.next().then(setPlayback).catch(() => {});
        });
        navigator.mediaSession.setActionHandler("seekto", (d) => {
          if (typeof d.seekTime === "number" && Number.isFinite(d.seekTime)) {
            audio.currentTime = d.seekTime;
            void api.seek(Math.round(d.seekTime * 1000)).then(setPlayback).catch(() => {});
          }
        });
      } catch {
        // ignore unsupported mediaSession actions
      }
    }

    if (!tr || playback.status === "stopped") {
      audio.pause();
      androidLoadedIdRef.current = null;
      return;
    }

    if (androidLoadedIdRef.current !== tr.id) {
      androidLoadedIdRef.current = tr.id;
      const loadAndPlay = async () => {
        try {
          let srcUrl = "";
          if (tr.file_path.startsWith("ytm://")) {
            const vid = tr.file_path.slice("ytm://".length);
            const info = await api.ytmusicResolveStream(vid, "auto", "");
            srcUrl = info.stream_url;
          } else if (tr.file_path.startsWith("http://") || tr.file_path.startsWith("https://")) {
            srcUrl = tr.file_path;
          } else {
            const { convertFileSrc } = await import("@tauri-apps/api/core");
            srcUrl = convertFileSrc(tr.file_path);
          }
          if (androidLoadedIdRef.current !== tr.id) return;
          audio.src = srcUrl;
          if (playback.status === "playing") {
            await audio.play().catch(() => {});
          }
        } catch (err) {
          showToast(`Android audio: ${String(err)}`);
        }
      };
      void loadAndPlay();
    } else if (playback.status === "playing") {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [
    playback.audio_backend,
    playback.current_track?.id,
    playback.status,
    playback.volume,
    dspConfig.varispeed_enabled,
    dspConfig.varispeed,
    ytmCoverByTrackId,
  ]);

  // Listen to push playback updates from Rust (tray / MPRIS / SMTC / track changes)
  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | null = null;
    void listen<PlaybackState>("playback-state", (ev) => {
      if (ev.payload) setPlayback(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [inTauri]);

  // Low-CPU polling: 0 timers when paused, stopped, or hidden! Uses lightweight getPlaybackTick().
  useEffect(() => {
    if (playback.status !== "playing") return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const intervalMs = nowPlayingOpen ? 250 : 500;

    const poll = () => {
      if (document.hidden) return;
      void api
        .getPlaybackTick()
        .then((tick) => {
          if (
            tick.queue_version !== queueVersionRef.current ||
            tick.current_track_id !== currentTrackIdRef.current
          ) {
            queueVersionRef.current = tick.queue_version;
            void api.getPlaybackState().then(setPlayback);
            return;
          }
          setPlayback((prev) => {
            if (
              prev.status === tick.status &&
              prev.position_ms === tick.position_ms &&
              prev.duration_ms === tick.duration_ms &&
              prev.queue_index === tick.queue_index &&
              prev.error === tick.error
            ) {
              return prev;
            }
            return {
              ...prev,
              status: tick.status,
              position_ms: tick.position_ms,
              duration_ms: tick.duration_ms,
              queue_index: tick.queue_index,
              queue_len: tick.queue_len,
              volume: tick.volume,
              speed: tick.speed,
              shuffle: tick.shuffle,
              repeat_mode: tick.repeat_mode,
              error: tick.error,
            };
          });
        })
        .catch(() => {});
    };

    const start = () => {
      if (!timer && !document.hidden) {
        timer = setInterval(poll, intervalMs);
      }
    };
    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };
    const onVis = () => {
      if (document.hidden) stop();
      else {
        poll();
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [playback.status, nowPlayingOpen]);

  const releasesById = useMemo(() => {
    const map: Record<string, Release> = {};
    for (const r of releases) map[r.id] = r;
    return map;
  }, [releases]);

  const artistCount = useMemo(() => {
    return new Set(releases.map((r) => r.artist || "Unknown Artist")).size;
  }, [releases]);

  const allColorThemes = useAllAlbumThemes(releases, sortMode === "color");

  const filteredReleases = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = releases.filter((r) => {
      if (filterShelfId && r.shelf_id !== filterShelfId) return false;
      if (filterArtist && r.artist !== filterArtist) return false;
      if (q && !`${r.title} ${r.artist} ${r.edition ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortMode === "title") return a.title.localeCompare(b.title);
      if (sortMode === "color") {
        const ka = getColorSortKey(allColorThemes[a.id] ?? getFallbackTheme(a));
        const kb = getColorSortKey(allColorThemes[b.id] ?? getFallbackTheme(b));
        return ka !== kb ? ka - kb : a.title.localeCompare(b.title);
      }
      const ay = a.year ?? 0;
      const by = b.year ?? 0;
      if (ay !== by) return ay - by;
      return a.sort_order - b.sort_order;
    });
  }, [releases, filterShelfId, filterArtist, search, sortMode, allColorThemes]);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tracks.filter((t) => {
      const rel = releasesById[t.release_id];
      if (filterShelfId && rel?.shelf_id !== filterShelfId) return false;
      if (filterArtist && (t.artist ?? rel?.artist) !== filterArtist) return false;
      if (q && !`${t.title} ${t.artist ?? ""} ${rel?.title ?? ""}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tracks, releasesById, filterShelfId, filterArtist, search]);

  const { groupedReleases, editionsByReleaseId } = useMemo(() => {
    const parseGroup = (r: Release): string | null => {
      if (!r.custom_extras_json) return null;
      try {
        const ex = JSON.parse(r.custom_extras_json) as { edition_group?: string };
        const g = ex?.edition_group?.trim();
        return g ? g : null;
      } catch {
        return null;
      }
    };
    const GENERIC_GENRES = new Set([
      "rock", "pop", "psychedelic", "psychedelic rock", "classic rock", "hard rock",
      "metal", "death metal", "heavy metal", "jazz", "blues", "folk", "folk rock",
      "electronic", "hip-hop", "hip hop", "rap", "indie", "indie rock", "alternative",
      "alternative rock", "punk", "punk rock", "soul", "funk", "r&b", "country",
      "classical", "soundtrack", "ambient", "yt music", "grunge", "progressive rock",
    ]);
    const inferLabel = (r: Release, groupName: string): string => {
      const matches = Array.from(r.title.matchAll(/[\(\[]([^\)\]]+)[\)\]]/g))
        .map((m) => m[1]?.trim())
        .filter(Boolean);
      if (matches.length > 0) return matches.join(" · ");
      const stripped = r.title
        .replace(new RegExp(groupName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), "")
        .replace(/^[\s\-–:]+/, "")
        .trim();
      if (stripped) return stripped;
      const ed = r.edition?.trim() ?? "";
      if (ed && !GENERIC_GENRES.has(ed.toLowerCase())) return ed;
      return "Original";
    };

    const buckets = new Map<string, { groupName: string; members: Release[] }>();
    const orderKeys: Array<{ type: "single"; rel: Release } | { type: "group"; key: string }> = [];
    for (const rel of filteredReleases) {
      const grp = parseGroup(rel);
      if (!grp) {
        orderKeys.push({ type: "single", rel });
      } else {
        const key = `${rel.artist.toLowerCase()}::${grp.toLowerCase()}`;
        const existing = buckets.get(key);
        if (existing) {
          existing.members.push(rel);
        } else {
          buckets.set(key, { groupName: grp, members: [rel] });
          orderKeys.push({ type: "group", key });
        }
      }
    }

    const out: Release[] = [];
    const edMap: Record<string, EditionGroupInfo> = {};
    for (const item of orderKeys) {
      if (item.type === "single") {
        out.push(item.rel);
      } else {
        const b = buckets.get(item.key)!;
        const preferredId = activeEditionByGroup[item.key];
        const activeRel = b.members.find((m) => m.id === preferredId) ?? b.members[0];
        out.push(activeRel);
        if (b.members.length > 1) {
          const info: EditionGroupInfo = {
            groupKey: item.key,
            groupName: b.groupName,
            items: b.members.map((m) => ({ release: m, label: inferLabel(m, b.groupName) })),
          };
          for (const m of b.members) edMap[m.id] = info;
        }
      }
    }
    return { groupedReleases: out, editionsByReleaseId: edMap };
  }, [filteredReleases, activeEditionByGroup]);

  const handleSelectEdition = useCallback((groupKey: string, releaseId: string) => {
    setActiveEditionByGroup((prev) => ({ ...prev, [groupKey]: releaseId }));
    setSelectedAlbumId(releaseId);
    setSelectedEntryId(releaseId);
  }, []);

  const shelfEntries = useMemo<ShelfEntry[]>(() => {
    const albumItems: ShelfEntry[] = groupedReleases.map((release) => ({
      kind: "album",
      id: release.id,
      title: editionsByReleaseId[release.id]?.groupName ?? release.title,
      subtitle: release.artist,
      year: release.year,
      release,
    }));

    if (activeTab !== "all" || filterShelfId || filterArtist) {
      return albumItems;
    }

    const q = search.trim().toLowerCase();
    const playlistItems: ShelfEntry[] = shelves
      .filter((sh) => !q || sh.name.toLowerCase().includes(q))
      .map((shelf) => {
        const members = releases.filter((r) => r.shelf_id === shelf.id);
        const artists = Array.from(new Set(members.map((m) => m.artist))).slice(0, 2).join(", ");
        return {
          kind: "playlist",
          id: `pl:${shelf.id}`,
          title: shelf.name,
          subtitle: artists || "Empty Playlist",
          year: null,
          shelf,
          releases: members,
        };
      });

    if (sortMode === "title") {
      return [...playlistItems, ...albumItems].sort((a, b) => a.title.localeCompare(b.title));
    }
    return [...playlistItems, ...albumItems];
  }, [
    activeTab,
    groupedReleases,
    editionsByReleaseId,
    shelves,
    releases,
    filterShelfId,
    filterArtist,
    search,
    sortMode,
  ]);

  useEffect(() => {
    if (shelfEntries.length === 0) return;
    if (!didPickInitial.current) {
      didPickInitial.current = true;
      const moon = shelfEntries.find((e) => e.id === "rel-moonriver");
      const pick = moon ?? shelfEntries[Math.floor(shelfEntries.length / 2)];
      setSelectedEntryId(pick.id);
      if (pick.kind === "album") setSelectedAlbumId(pick.release.id);
      return;
    }
    if (!shelfEntries.some((e) => e.id === selectedEntryId)) {
      const first = shelfEntries[0];
      setSelectedEntryId(first.id);
      if (first.kind === "album") setSelectedAlbumId(first.release.id);
    }
  }, [shelfEntries, selectedEntryId]);

  useEffect(() => {
    if (!selectedAlbumId && filteredReleases.length > 0) {
      setSelectedAlbumId(filteredReleases[0].id);
    }
  }, [selectedAlbumId, filteredReleases]);

  useEffect(() => {
    if (!selectedAlbumId) {
      setDetail(null);
      return;
    }
    const delay = sheetOpen ? 0 : 140;
    const t = setTimeout(() => {
      void api.getReleaseDetail(selectedAlbumId).then(setDetail);
    }, delay);
    return () => clearTimeout(t);
  }, [selectedAlbumId, releases, sheetOpen]);

  const handleSelectEntry = useCallback(
    (entryId: string) => {
      setSelectedEntryId(entryId);
      const found = shelfEntries.find((e) => e.id === entryId);
      if (found?.kind === "album") setSelectedAlbumId(found.release.id);
      else if (found?.kind === "playlist" && found.releases[0]) {
        setSelectedAlbumId(found.releases[0].id);
      }
    },
    [shelfEntries]
  );

  const playingReleaseId =
    playback.status === "stopped" ? null : (playback.current_track?.release_id ?? null);
  const activeBarRelease = useMemo<Release | null>(() => {
    const cur = playback.current_track;
    if (playback.status !== "stopped" && cur && cur.release_id.startsWith("ytm-rel-")) {
      const videoId = cur.id.replace(/^ytm-/, "");
      const cover =
        ytmCoverByTrackId[cur.id] ??
        (videoId && !videoId.startsWith("radio-")
          ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
          : null);
      return {
        id: cur.release_id,
        title: cur.title,
        artist: cur.artist ?? "YouTube Music",
        edition: null,
        year: null,
        media_type: "cd",
        parent_boxset_id: null,
        shelf_id: null,
        sort_order: 0,
        custom_extras_json: null,
        cover_path: cover,
        rating: cur.rating ?? 0,
        track_count: 1,
        total_duration_ms: cur.duration_ms ?? 0,
        stickers: [],
      };
    }
    return (
      (playingReleaseId ? releasesById[playingReleaseId] : null) ??
      (selectedAlbumId ? releasesById[selectedAlbumId] : null) ??
      filteredReleases[0] ??
      null
    );
  }, [playback.status, playback.current_track, ytmCoverByTrackId, playingReleaseId, releasesById, selectedAlbumId, filteredReleases]);

  const activeTheme = useAlbumTheme(activeBarRelease);
  // Apply settings/layout immediately, debounce only dynamic accent churn while scrolling fast
  useEffect(() => {
    applySettingsToDom(settings, activeTheme.spineBg, isMobileViewport);
  }, [settings, isMobileViewport]);
  useEffect(() => {
    if (!settings.useAlbumAccent) return;
    const t = setTimeout(() => {
      applySettingsToDom(settings, activeTheme.spineBg, isMobileViewport);
    }, 90);
    return () => clearTimeout(t);
  }, [activeTheme.spineBg]);

  const currentReleaseTracks = useMemo<Track[]>(() => {
    const rid = activeBarRelease?.id;
    if (!rid) return [];
    return tracks.filter((t) => t.release_id === rid);
  }, [activeBarRelease?.id, tracks]);

  const togglePlayPause = useCallback(async () => {
    if (playback.status === "playing") {
      setPlayback(await api.pause());
    } else if (playback.status === "paused") {
      setPlayback(await api.resume());
    } else if (selectedAlbumId) {
      try {
        setPlayback(await api.playRelease(selectedAlbumId, 0));
      } catch (err) {
        showToast(`Помилка відтворення: ${String(err)}`);
      }
    }
  }, [playback.status, selectedAlbumId]);

  // Web Media Session API for Android / Browser lockscreen & media keys
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const tr = playback.current_track;
    if (tr && typeof MediaMetadata !== "undefined") {
      ms.metadata = new MediaMetadata({
        title: tr.title,
        artist: tr.artist ?? activeBarRelease?.artist ?? "Soundical",
        album: activeBarRelease?.title ?? "Soundical",
      });
    }
    ms.playbackState =
      playback.status === "playing"
        ? "playing"
        : playback.status === "paused"
          ? "paused"
          : "none";
    try {
      ms.setActionHandler("play", () => void api.resume().then(setPlayback));
      ms.setActionHandler("pause", () => void api.pause().then(setPlayback));
      ms.setActionHandler("previoustrack", () => void api.prev().then(setPlayback));
      ms.setActionHandler("nexttrack", () => void api.next().then(setPlayback));
      ms.setActionHandler("seekto", (d) => {
        if (typeof d.seekTime === "number") {
          void api.seek(Math.round(d.seekTime * 1000)).then(setPlayback);
        }
      });
    } catch {
      // ignore unsupported handlers
    }
  }, [playback.current_track?.id, playback.status, activeBarRelease?.title]);

  const handlePlayPauseRelease = useCallback(
    async (releaseId: string) => {
      setSelectedAlbumId(releaseId);
      if (shelfEntries.some((e) => e.id === releaseId)) setSelectedEntryId(releaseId);
      if (playingReleaseId === releaseId) {
        if (playback.status === "playing") setPlayback(await api.pause());
        else setPlayback(await api.resume());
        return;
      }
      try {
        setPlayback(await api.playRelease(releaseId, 0));
      } catch (err) {
        showToast(`Помилка відтворення: ${String(err)}`);
      }
    },
    [playingReleaseId, playback.status, shelfEntries]
  );

  const handlePlayPlaylist = useCallback(
    async (shelfId: string) => {
      const members = releases.filter((r) => r.shelf_id === shelfId);
      const ids = tracks
        .filter((t) => members.some((m) => m.id === t.release_id))
        .map((t) => t.id);
      if (ids.length === 0) {
        showToast("У цьому плейлисті ще немає треків");
        return;
      }
      try {
        setPlayback(await api.playTracks(ids, 0));
        const name = shelves.find((s) => s.id === shelfId)?.name ?? "Плейлист";
        showToast(`Грає: ${name}`);
      } catch (err) {
        showToast(`Помилка плейлиста: ${String(err)}`);
      }
    },
    [releases, tracks, shelves]
  );

  const handlePlayTrackList = useCallback(async (list: Track[], index: number) => {
    if (list.length === 0) return;
    try {
      setPlayback(await api.playTracks(list.map((t) => t.id), index));
    } catch (err) {
      showToast(`Помилка відтворення: ${String(err)}`);
    }
  }, []);

  const handleStopPlayback = useCallback(async () => {
    setPlayback(await api.stop());
    showToast("Відтворення зупинено");
  }, []);

  const handleToggleShuffle = useCallback(async () => {
    setPlayback(await api.setShuffle(!playback.shuffle));
  }, [playback.shuffle]);

  const handleCycleRepeat = useCallback(async () => {
    const cur = (playback.repeat_mode ?? "off") as RepeatMode;
    const next: RepeatMode = cur === "off" ? "all" : cur === "all" ? "one" : "off";
    setPlayback(await api.setRepeatMode(next));
  }, [playback.repeat_mode]);

  const handleToggleLike = useCallback(async (track: Track) => {
    const nextRating = track.rating >= 4 ? 0 : 5;
    await api.setTrackRating(track.id, nextRating);
    setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, rating: nextRating } : t)));
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            tracks: prev.tracks.map((t) => (t.id === track.id ? { ...t, rating: nextRating } : t)),
          }
        : prev
    );
    setPlayback((prev) => ({
      ...prev,
      current_track:
        prev.current_track?.id === track.id
          ? { ...prev.current_track, rating: nextRating }
          : prev.current_track,
      queue: prev.queue?.map((t) => (t.id === track.id ? { ...t, rating: nextRating } : t)),
    }));
  }, []);

  const navigateShelf = useCallback(
    (delta: number) => {
      if (viewMode === "coverflow") {
        if (filteredReleases.length === 0) return;
        const idx = Math.max(0, filteredReleases.findIndex((r) => r.id === selectedAlbumId));
        const nextIdx = Math.max(0, Math.min(filteredReleases.length - 1, idx + delta));
        setSelectedAlbumId(filteredReleases[nextIdx].id);
        return;
      }
      if (shelfEntries.length === 0) return;
      const idx = Math.max(0, shelfEntries.findIndex((e) => e.id === selectedEntryId));
      const nextIdx = Math.max(0, Math.min(shelfEntries.length - 1, idx + delta));
      handleSelectEntry(shelfEntries[nextIdx].id);
    },
    [viewMode, filteredReleases, selectedAlbumId, shelfEntries, selectedEntryId, handleSelectEntry]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "Escape") {
        setToolsOpen(false);
        setEditorOpen(false);
        setSettingsOpen(false);
        setSheetOpen(false);
        setNowPlayingOpen(false);
      } else if (e.key === " ") {
        e.preventDefault();
        void togglePlayPause();
      } else if (e.key === "ArrowLeft") {
        navigateShelf(-1);
      } else if (e.key === "ArrowRight") {
        navigateShelf(1);
      } else if (e.key === "/") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === "l" || e.key === "L") {
        setNowPlayingOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlayPause, navigateShelf]);

  useGamepad(settings.gamepadEnabled, {
    onPrevRelease: () => navigateShelf(-1),
    onNextRelease: () => navigateShelf(1),
    onPlayPause: () => void togglePlayPause(),
    onPrevTrack: () => void api.prev().then(setPlayback),
    onNextTrack: () => void api.next().then(setPlayback),
    onBack: () => {
      setToolsOpen(false);
      setSettingsOpen(false);
      setSheetOpen(false);
      setNowPlayingOpen(false);
    },
  });

  const isAndroidRuntime =
    playback.audio_backend === "android-webview" ||
    (typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent));

  const scanPickedFolder = async (picked: string) => {
    setScanning(true);
    showToast("Додавання та сканування папки...");
    try {
      const report = await api.addLibraryFolder(picked);
      showToast(`Додано ${report.releases_indexed} релізів (${report.tracks_indexed} треків)`);
      didPickInitial.current = false;
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка сканування: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const handleAddFolder = async () => {
    if (isAndroidRuntime) {
      setFolderPickerTarget("library");
      return;
    }
    let picked: string | null = null;
    if (inTauri) {
      try {
        const res = await open({
          directory: true,
          multiple: false,
          title: "Виберіть папку з музикою",
        });
        if (!res || Array.isArray(res)) return;
        picked = res;
      } catch {
        setFolderPickerTarget("library");
        return;
      }
    } else {
      picked = `/Music/Folder-${libraryFolders.length + 1}`;
    }
    await scanPickedFolder(picked);
  };

  const handleRescanFolder = async (folder: string) => {
    setScanning(true);
    try {
      const rep = await api.rescanFolder(folder);
      showToast(`Оновлено: ${rep.tracks_indexed} треків (${rep.elapsed_ms} мс)`);
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка рескану: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const handleRescanAllFolders = async () => {
    if (libraryFolders.length === 0) {
      await handleAddFolder();
      return;
    }
    setScanning(true);
    try {
      const rep = await api.rescanAllFolders();
      showToast(`Рескан завершено: ${rep.tracks_indexed} треків (${rep.elapsed_ms} мс)`);
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка рескану: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const addPickedIgnoredFolder = async (picked: string) => {
    try {
      const updated = await api.addIgnoredFolder(picked);
      setIgnoredFolders(updated);
      showToast("Папку додано до ігнорованих, треки вилучено");
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка: ${String(err)}`);
    }
  };

  const handleAddIgnoredFolder = async () => {
    if (isAndroidRuntime) {
      setFolderPickerTarget("ignored");
      return;
    }
    let picked: string | null = null;
    if (inTauri) {
      try {
        const res = await open({
          directory: true,
          multiple: false,
          title: "Виберіть папку для ігнорування (разом із підпапками)",
        });
        if (!res || Array.isArray(res)) return;
        picked = res;
      } catch {
        setFolderPickerTarget("ignored");
        return;
      }
    } else {
      picked = `/Music/Ignored-${ignoredFolders.length + 1}`;
    }
    await addPickedIgnoredFolder(picked);
  };

  const handleRemoveIgnoredFolder = async (folder: string) => {
    try {
      const updated = await api.removeIgnoredFolder(folder);
      setIgnoredFolders(updated);
      showToast("Папку прибрано зі списку ігнорування (зробіть рескан за потреби)");
    } catch (err) {
      showToast(`Помилка: ${String(err)}`);
    }
  };

  const handleDspChange = useCallback((next: DspConfig) => {
    setDspConfig(next);
    void api.setDspConfig(next).catch(() => {});
  }, []);

  const handleRemoveFolder = async (folder: string) => {
    try {
      await api.removeLibraryFolder(folder, true);
      showToast("Папку видалено з індексу");
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка видалення: ${String(err)}`);
    }
  };

  const handleHideToTray = async () => {
    if (!inTauri) {
      showToast("Системний трей доступний у desktop-застосунку Soundical");
      return;
    }
    try {
      await api.hideToTray();
    } catch (err) {
      showToast(`Не вдалося згорнути в трей: ${String(err)}`);
    }
  };

  const handleExportBackup = async () => {
    const target = await save({
      defaultPath: "soundical-backup.json",
      filters: [{ name: "JSON Backup", extensions: ["json"] }],
    });
    if (!target) return;
    try {
      await api.exportBackupJson(target);
      showToast("Резервну копію збережено");
    } catch (err) {
      showToast(`Помилка експорту: ${String(err)}`);
    }
  };

  const handleImportBackup = async () => {
    const src = await open({
      multiple: false,
      filters: [{ name: "JSON Backup", extensions: ["json"] }],
    });
    if (!src || Array.isArray(src)) return;
    try {
      const count = await api.importBackupJson(src);
      showToast(`Імпортовано ${count} релізів`);
      await refreshLibrary();
    } catch (err) {
      showToast(`Помилка імпорту: ${String(err)}`);
    }
  };

  const handleSaveEditedImage = async (target: EditTarget, dataUrl: string) => {
    if (!detail) return;
    const rid = detail.release.id;
    await api.saveReleaseImageDataUrl(rid, target, dataUrl);
    showToast(target === "spine" ? "Корінець збережено" : "Обкладинку збережено");
    await refreshLibrary();
    const updated = await api.getReleaseDetail(rid);
    if (updated) setDetail(updated);
  };

  const handleSetCoverFile = async (releaseId: string, sourcePath: string) => {
    try {
      await api.setReleaseCoverFile(releaseId, sourcePath);
      showToast("Обкладинку оновлено");
      await refreshLibrary();
      const updated = await api.getReleaseDetail(releaseId);
      if (updated) setDetail(updated);
    } catch (err) {
      showToast(`Помилка обкладинки: ${String(err)}`);
    }
  };

  const handleApplyExternalCover = async (url: string) => {
    if (!activeBarRelease) return;
    try {
      await api.applyScrapedCover(activeBarRelease.id, url);
      showToast(`Обкладинку оновлено: ${activeBarRelease.title}`);
      await refreshLibrary();
      const updated = await api.getReleaseDetail(activeBarRelease.id);
      if (updated) setDetail(updated);
    } catch (err) {
      showToast(`Помилка обкладинки: ${String(err)}`);
    }
  };

  const t = useMemo(() => getStrings(settings.language), [settings.language]);

  const tabs: { id: LibraryTab; label: string }[] = useMemo(() => {
    const base: { id: LibraryTab; label: string }[] = [
      { id: "all", label: t.tabs.all },
      { id: "albums", label: t.tabs.albums },
      { id: "songs", label: t.tabs.songs },
      { id: "playlists", label: t.tabs.playlists },
      { id: "artists", label: t.tabs.artists },
    ];
    if (settings.ytMusicEnabled) {
      base.push({ id: "ytmusic", label: "YT Music" });
    }
    return base;
  }, [settings.ytMusicEnabled, t]);

  const counts: Record<LibraryTab, number> = {
    all: groupedReleases.length + shelves.length,
    albums: groupedReleases.length,
    songs: tracks.length,
    playlists: shelves.length,
    artists: artistCount,
    ytmusic: settings.pinnedYtTracks.length,
  };

  const activeFilterLabel = filterShelfId
    ? shelves.find((s) => s.id === filterShelfId)?.name ?? t.tabs.playlists
    : filterArtist
      ? filterArtist
      : null;

  const isShelfTab = activeTab === "all" || activeTab === "albums";

  return (
    <div className="app-shell">
      {bootPhase !== "done" && (
        <div className={`app-boot-curtain ${bootPhase === "fading" ? "is-fading" : ""}`}>
          <div className="boot-curtain-inner">
            <Disc3 size={28} strokeWidth={1.7} className="spin-icon" />
            <span>Soundical</span>
          </div>
        </div>
      )}
      {toast && <div className="toast-pill">{toast}</div>}

      {viewMode === "coverflow" && groupedReleases.length > 0 ? (
        <CoverFlowView
          releases={groupedReleases}
          selectedId={selectedAlbumId}
          activeTab={activeTab}
          tabs={tabs}
          counts={counts}
          isPlayingReleaseId={playingReleaseId}
          isPlaying={playback.status === "playing"}
          vinylEnabled={settings.coverFlowVinylEnabled}
          vinylSide={settings.coverFlowVinylSide}
          animationsEnabled={settings.animationsEnabled}
          washIntensity={settings.washIntensity}
          showStickers={settings.showStickers}
          showGenresAndEditions={settings.showGenresAndEditions ?? true}
          editionsByReleaseId={editionsByReleaseId}
          playLabel={t.play}
          pauseLabel={t.pause}
          onSelect={(id) => {
            setSelectedAlbumId(id);
            if (shelfEntries.some((e) => e.id === id)) setSelectedEntryId(id);
          }}
          onSelectEdition={handleSelectEdition}
          onPlayPauseRelease={(id) => void handlePlayPauseRelease(id)}
          onToggleVinyl={() =>
            updateSettings({ coverFlowVinylEnabled: !settings.coverFlowVinylEnabled })
          }
          onOpenAlbumDetail={(id) => {
            setSelectedAlbumId(id);
            setSheetMode("album");
            setSheetOpen(true);
          }}
          onTabSelect={(tab) => {
            setActiveTab(tab);
            setViewMode("shelf");
          }}
          onExitCoverFlow={() => setViewMode("shelf")}
        />
      ) : (
        <div className="shelf-layout">
          <aside className="side-rail" aria-label="Навігація">
            <nav className="rail-nav">
              <button
                className={`rail-btn ${activeTab === "all" && !activeFilterLabel ? "is-active" : ""}`}
                onClick={() => {
                  setFilterShelfId(null);
                  setFilterArtist(null);
                  setActiveTab("all");
                  setViewMode("shelf");
                }}
                title="Усі альбоми й плейлисти"
                aria-label="All"
              >
                <Home size={18} strokeWidth={1.75} />
              </button>
              <button
                className="rail-btn"
                onClick={() => setViewMode("coverflow")}
                title="Cover Flow з вінілом"
                aria-label="Cover Flow"
              >
                <Compass size={18} strokeWidth={1.75} />
              </button>
              <button
                className={`rail-btn ${activeTab === "albums" ? "is-active" : ""}`}
                onClick={() => {
                  setViewMode("shelf");
                  setActiveTab("albums");
                }}
                title="Полиця альбомів"
                aria-label="Albums Shelf"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                >
                  <line x1="6" y1="5" x2="6" y2="19" />
                  <line x1="10.5" y1="5" x2="10.5" y2="19" />
                  <line x1="15" y1="5.5" x2="19" y2="18.5" />
                </svg>
              </button>
              <button
                className={`rail-btn ${searchOpen ? "is-active" : ""}`}
                onClick={() => setSearchOpen((v) => !v)}
                title="Пошук (/)"
                aria-label="Search"
              >
                <Search size={18} strokeWidth={1.75} />
              </button>
            </nav>

            <div className="rail-bottom">
              {inTauri && (
                <button
                  className="rail-btn"
                  onClick={() => void handleHideToTray()}
                  title="Сховати в системний трей"
                  aria-label="Hide to tray"
                >
                  <Minimize2 size={16} strokeWidth={1.8} />
                </button>
              )}
              <button
                className="rail-btn"
                onClick={() => setSettingsOpen(true)}
                title="Налаштування, теми, папки, Opus, YT Music"
                aria-label="Settings"
              >
                <Settings size={18} strokeWidth={1.75} />
              </button>
            </div>
          </aside>

          <div className="shelf-main">
            <header className={`top-bar ${activeTab === "ytmusic" ? "is-in-ytm" : ""}`}>
              <nav className="top-tabs">
                {tabs.map((tabItem) => (
                  <button
                    key={tabItem.id}
                    className={`top-tab ${activeTab === tabItem.id ? "active" : ""} ${
                      tabItem.id === "ytmusic" ? "is-ytm-tab" : ""
                    }`}
                    onClick={() => setActiveTab(tabItem.id)}
                    title={tabItem.label}
                    aria-label={tabItem.label}
                  >
                    <span className="top-tab-icon" aria-hidden="true">
                      {tabItem.id === "all" && <Home size={16} strokeWidth={1.9} />}
                      {tabItem.id === "albums" && <Disc3 size={16} strokeWidth={1.9} />}
                      {tabItem.id === "songs" && <ListMusic size={16} strokeWidth={1.9} />}
                      {tabItem.id === "playlists" && <FolderOpen size={16} strokeWidth={1.9} />}
                      {tabItem.id === "artists" && <User size={16} strokeWidth={1.9} />}
                      {tabItem.id === "ytmusic" && <Radio size={14} strokeWidth={2} />}
                    </span>
                    <span className="top-tab-label">{tabItem.label}</span>
                    {!(tabItem.id === "ytmusic" && counts.ytmusic === 0) && (
                      <sup className="tab-count">{counts[tabItem.id].toLocaleString()}</sup>
                    )}
                  </button>
                ))}
              </nav>

              <div className="top-right">
                {activeFilterLabel && (
                  <button
                    className="filter-chip"
                    onClick={() => {
                      setFilterShelfId(null);
                      setFilterArtist(null);
                    }}
                    title="Скинути фільтр"
                  >
                    <span>{activeFilterLabel}</span>
                    <X size={12} strokeWidth={2.2} />
                  </button>
                )}

                {searchOpen && (
                  <div className="top-search-wrap">
                    <input
                      autoFocus
                      className="top-search-input"
                      placeholder="Пошук альбому чи треку..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setSearch("");
                          setSearchOpen(false);
                        }
                      }}
                    />
                    {search && (
                      <button
                        className="search-clear"
                        onClick={() => setSearch("")}
                        aria-label="Clear search"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                )}

                {isShelfTab && (
                  <div className="sort-group">
                    <button
                      className={`sort-btn ${sortMode === "title" ? "active" : ""}`}
                      onClick={() => setSortMode("title")}
                    >
                      {t.sort.title}
                    </button>
                    <button
                      className={`sort-btn ${sortMode === "release_date" ? "active" : ""}`}
                      onClick={() => setSortMode("release_date")}
                    >
                      {t.sort.release_date}
                    </button>
                    <button
                      className={`sort-btn ${sortMode === "color" ? "active" : ""}`}
                      onClick={() => setSortMode("color")}
                      title={t.sort.color}
                    >
                      <Palette size={12} strokeWidth={2} style={{ marginRight: 4, verticalAlign: -2 }} />
                      {t.sort.color}
                    </button>
                  </div>
                )}

                <button
                  className="circle-ghost-btn"
                  onClick={() => setLibraryEditOpen(true)}
                  title="Редактор бібліотеки: вибір, видалення, об'єднання артистів та теги в черзі"
                  aria-label="Edit library"
                >
                  <ListChecks size={15} strokeWidth={1.9} />
                </button>

                <button
                  className="circle-ghost-btn"
                  onClick={() => void handleRescanAllFolders()}
                  disabled={scanning}
                  title="Пересканувати всі папки з музикою"
                  aria-label="Rescan library"
                >
                  <RefreshCw size={14} strokeWidth={1.9} className={scanning ? "spin-icon" : ""} />
                </button>

                <button
                  className="circle-ghost-btn"
                  onClick={() => setViewMode("coverflow")}
                  title="Перейти в Cover Flow"
                  aria-label="Open Cover Flow"
                >
                  <LayoutGrid size={15} strokeWidth={1.8} />
                </button>
              </div>
            </header>

            <main className="main-stage">
              {releases.length === 0 && activeTab !== "ytmusic" ? (
                <div className="empty-onboarding">
                  <div className="empty-card">
                    <h1>Soundical</h1>
                    <p>
                      Додайте одну або кілька папок із музикою (FLAC, MP3, Opus, M4A), щоб побачити
                      колекцію у вигляді полиці корінців, Cover Flow з вінілом і текстів пісень.
                    </p>
                    <button
                      className="pill-white-btn"
                      onClick={() => void handleAddFolder()}
                      disabled={scanning}
                    >
                      <FolderOpen size={16} strokeWidth={2} />
                      <span>{scanning ? "Сканування..." : "Додати папку з музикою"}</span>
                    </button>
                  </div>
                </div>
              ) : isShelfTab ? (
                <AlbumSpineShelf
                  entries={shelfEntries}
                  selectedEntryId={selectedEntryId}
                  sortMode={sortMode}
                  isPlayingReleaseId={playingReleaseId}
                  isPlaying={playback.status === "playing"}
                  spineStyle={settings.spineStyle}
                  spineWidth={settings.spineWidth}
                  showSpineThumbnails={settings.showSpineThumbnails}
                  showStickers={settings.showStickers}
                  showCatalogBadges={settings.showCatalogBadges}
                  showGenresAndEditions={settings.showGenresAndEditions ?? true}
                  showTrackCount={settings.showTrackCount ?? true}
                  catalogIndexMode={settings.catalogIndexMode}
                  timelineMode={settings.timelineMode}
                  catalogIndexHideDelaySec={settings.catalogIndexHideDelaySec}
                  showTimelineScrubber={settings.showTimelineScrubber}
                  editionsByReleaseId={editionsByReleaseId}
                  onSelectEntry={handleSelectEntry}
                  onSelectEdition={handleSelectEdition}
                  onPlayPauseRelease={(id) => void handlePlayPauseRelease(id)}
                  onPlayPlaylist={(sid) => void handlePlayPlaylist(sid)}
                  onOpenPlaylist={(sid) => {
                    setFilterArtist(null);
                    setFilterShelfId(sid);
                    setActiveTab("albums");
                  }}
                  onOpenAlbumDetail={(id) => {
                    setSelectedAlbumId(id);
                    setSheetMode("album");
                    setSheetOpen(true);
                  }}
                />
              ) : activeTab === "songs" ? (
                <SongsListView
                  tracks={filteredTracks}
                  releasesById={releasesById}
                  currentTrackId={playback.current_track?.id ?? null}
                  onPlayTrack={(list, idx) => void handlePlayTrackList(list, idx)}
                  onToggleLike={(tr) => void handleToggleLike(tr)}
                />
              ) : activeTab === "playlists" ? (
                <PlaylistsView
                  shelves={shelves}
                  releases={releases}
                  onCreatePlaylist={(name) =>
                    void api.createShelf(name).then(() => refreshLibrary())
                  }
                  onDeletePlaylist={(id) =>
                    void api.deleteShelf(id).then(() => {
                      if (filterShelfId === id) setFilterShelfId(null);
                      return refreshLibrary();
                    })
                  }
                  onOpenPlaylist={(shelfId) => {
                    setFilterArtist(null);
                    setFilterShelfId(shelfId);
                    setActiveTab("albums");
                  }}
                />
              ) : activeTab === "artists" ? (
                <ArtistsView
                  releases={releases}
                  onOpenArtist={(artist) => {
                    setFilterShelfId(null);
                    setFilterArtist(artist);
                    setActiveTab("albums");
                  }}
                  onMergeArtists={(sourceArtists, targetArtist) => {
                    void api
                      .mergeArtists(sourceArtists, targetArtist)
                      .then((n) => {
                        showToast(`Об'єднано ${n} альбом(ів) у «${targetArtist}»`);
                        return refreshLibrary();
                      })
                      .catch((e) => showToast(`Помилка об'єднання: ${String(e)}`));
                  }}
                />
              ) : (
                <YtMusicView
                  settings={settings}
                  selectedRelease={activeBarRelease}
                  onUpdateSettings={updateSettings}
                  onPlaybackChange={(st, coverUrl) => {
                    if (coverUrl && st.current_track?.id) {
                      const trackId = st.current_track.id;
                      setYtmCoverByTrackId((prev) => {
                        const entries = Object.entries(prev).filter(([k]) => k !== trackId);
                        entries.push([trackId, coverUrl]);
                        if (entries.length > 40) entries.splice(0, entries.length - 40);
                        return Object.fromEntries(entries);
                      });
                    }
                    currentTrackIdRef.current = st.current_track?.id ?? null;
                    setPlayback(st);
                  }}
                  onRefreshLibrary={() => void refreshLibrary()}
                  onApplyCoverToSelected={(url) => void handleApplyExternalCover(url)}
                  onToast={showToast}
                />
              )}
            </main>
          </div>
        </div>
      )}

      {!nowPlayingOpen && (
        <FloatingPlayerDock
          playback={playback}
          activeRelease={activeBarRelease}
          showBackButton={viewMode === "coverflow"}
          onBack={() => setViewMode("shelf")}
          onOpenNowPlaying={() => setNowPlayingOpen(true)}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void api.prev().then(setPlayback)}
          onNext={() => void api.next().then(setPlayback)}
          onSeek={(ms) => {
            if (androidAudioRef.current && playback.audio_backend === "android-webview") {
              androidAudioRef.current.currentTime = ms / 1000;
            }
            setPlayback((p) => ({ ...p, position_ms: ms }));
            void api.seek(ms).then(setPlayback);
          }}
          onToggleShuffle={() => void handleToggleShuffle()}
          onCycleRepeat={() => void handleCycleRepeat()}
          onToggleLike={(tr) => void handleToggleLike(tr)}
          onVolume={(v) => void api.setVolume(v).then(setPlayback)}
          onToggleQueue={() => {
            if (sheetOpen && sheetMode === "queue") setSheetOpen(false);
            else {
              setSheetMode("queue");
              setSheetOpen(true);
            }
          }}
          fxActive={
            dspConfig.eq_enabled ||
            dspConfig.varispeed_enabled ||
            dspConfig.reverb_enabled ||
            dspConfig.crossfade_sec > 0.05
          }
          onOpenFx={() => setFxOpen(true)}
        />
      )}

      {!nowPlayingOpen && (
        <nav className="mobile-bottom-nav" aria-label="Мобільна навігація">
          <button
            className={viewMode === "shelf" && isShelfTab ? "active" : ""}
            onClick={() => {
              setViewMode("shelf");
              setActiveTab("all");
            }}
          >
            <Home size={19} strokeWidth={1.85} />
            <span>All</span>
          </button>
          <button
            className={viewMode === "coverflow" ? "active" : ""}
            onClick={() => setViewMode("coverflow")}
          >
            <Disc3 size={19} strokeWidth={1.85} />
            <span>Flow</span>
          </button>
          <button
            className={viewMode === "shelf" && activeTab === "ytmusic" ? "active" : ""}
            onClick={() => {
              setViewMode("shelf");
              setActiveTab("ytmusic");
            }}
          >
            <Radio size={19} strokeWidth={1.85} />
            <span>YT Music</span>
          </button>
          <button
            onClick={() => {
              setViewMode("shelf");
              setSearchOpen(true);
            }}
          >
            <Search size={19} strokeWidth={1.85} />
            <span>Пошук</span>
          </button>
          <button onClick={() => setSettingsOpen(true)}>
            <Settings size={19} strokeWidth={1.85} />
            <span>Ще</span>
          </button>
        </nav>
      )}

      {nowPlayingOpen && (
        <NowPlayingOverlay
          playback={playback}
          currentRelease={activeBarRelease}
          releaseTracks={currentReleaseTracks}
          allReleases={releases}
          autoFetchLyrics={settings.autoFetchLyrics}
          straightCover={settings.straightLyricsCover}
          showAudioStats={settings.showAudioStats}
          onToggleStraightCover={() =>
            updateSettings({ straightLyricsCover: !settings.straightLyricsCover })
          }
          onClose={() => setNowPlayingOpen(false)}
          onTogglePlay={() => void togglePlayPause()}
          onPrev={() => void api.prev().then(setPlayback)}
          onNext={() => void api.next().then(setPlayback)}
          onSeek={(ms) => {
            if (androidAudioRef.current && playback.audio_backend === "android-webview") {
              androidAudioRef.current.currentTime = ms / 1000;
            }
            setPlayback((p) => ({ ...p, position_ms: ms }));
            void api.seek(ms).then(setPlayback);
          }}
          onToggleShuffle={() => void handleToggleShuffle()}
          onCycleRepeat={() => void handleCycleRepeat()}
          onToggleLike={(tr) => void handleToggleLike(tr)}
          onVolume={(v) => void api.setVolume(v).then(setPlayback)}
          onPlayTrackFromList={(list, idx) => void handlePlayTrackList(list, idx)}
          onPlayRelease={(id) => void handlePlayPauseRelease(id)}
        />
      )}

      {sheetOpen && !nowPlayingOpen && (
        <AlbumDetailSheet
          mode={sheetMode}
          detail={detail}
          shelves={shelves}
          stickers={stickers}
          playback={playback}
          onModeChange={setSheetMode}
          onClose={() => setSheetOpen(false)}
          onPlayTrack={(list, idx) => void handlePlayTrackList(list, idx)}
          onStopPlayback={() => void handleStopPlayback()}
          onToggleLike={(tr) => void handleToggleLike(tr)}
          onAssignPlaylist={(rid, sid) =>
            void api.updateReleaseShelf(rid, sid).then(() => {
              showToast("Плейлист оновлено");
              return refreshLibrary();
            })
          }
          onUpdateEdition={(rid, ed) =>
            void api.updateReleaseEdition(rid, ed).then(() => {
              showToast("Видання / лейбл оновлено");
              return refreshLibrary();
            })
          }
          onUpdateExtras={(rid, json) =>
            void api.updateReleaseExtras(rid, json).then(async () => {
              showToast("Колір альбому оновлено");
              await refreshLibrary();
              const d = await api.getReleaseDetail(rid);
              if (d) setDetail(d);
            })
          }
          onAttachSticker={(rid, stkId) =>
            void api.attachReleaseSticker(rid, stkId, 0.78, 0.16, -4).then(() => {
              showToast("Стікер прикріплено");
              return refreshLibrary();
            })
          }
          onRemoveSticker={(rid, stkId) =>
            void api.removeReleaseSticker(rid, stkId).then(() => refreshLibrary())
          }
          onCreateAndAttachSticker={(rid, label, color, style) =>
            void api.createSticker(label, color, style).then(async (stk) => {
              await api.attachReleaseSticker(rid, stk.id, 0.76, 0.16, -3);
              showToast(`Стікер "${label}" додано`);
              await refreshLibrary();
            })
          }
          onSetCoverFile={(rid, path) => void handleSetCoverFile(rid, path)}
          onOpenEditor={(tgt) => {
            setEditorTarget(tgt);
            setEditorOpen(true);
          }}
          onOpenTools={() => setToolsOpen(true)}
          onAfterConvert={(rid) => {
            void refreshLibrary();
            void api.getReleaseDetail(rid).then((d) => setDetail(d));
          }}
          onToast={showToast}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          speed={playback.speed}
          scanning={scanning}
          hasDetail={Boolean(detail)}
          libraryFolders={libraryFolders}
          ignoredFolders={ignoredFolders}
          onUpdateSettings={updateSettings}
          onResetSettings={resetSettings}
          onAddFolder={() => void handleAddFolder()}
          onRescanFolder={(p) => void handleRescanFolder(p)}
          onRescanAllFolders={() => void handleRescanAllFolders()}
          onRemoveFolder={(p) => void handleRemoveFolder(p)}
          onAddIgnoredFolder={() => void handleAddIgnoredFolder()}
          onRemoveIgnoredFolder={(p) => void handleRemoveIgnoredFolder(p)}
          onExportBackup={() => void handleExportBackup()}
          onImportBackup={() => void handleImportBackup()}
          onClearLibrary={() =>
            void api.clearLibrary().then(() => {
              setSelectedEntryId(null);
              setSelectedAlbumId(null);
              setDetail(null);
              didPickInitial.current = false;
              showToast("Бібліотеку очищено");
              return refreshLibrary();
            })
          }
          onOpenTools={() => {
            setSettingsOpen(false);
            setToolsOpen(true);
          }}
          onOpenEditor={() => {
            setSettingsOpen(false);
            setEditorTarget("cover");
            setEditorOpen(true);
          }}
          onHideToTray={() => void handleHideToTray()}
          onSpeed={(s) => void api.setVarispeed(s).then(setPlayback)}
          onToast={showToast}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      <SoundFxModal
        open={fxOpen}
        config={dspConfig}
        onChange={handleDspChange}
        onClose={() => setFxOpen(false)}
      />

      <MobileFolderPickerModal
        open={folderPickerTarget !== null}
        title={
          folderPickerTarget === "ignored"
            ? "Ігнорувати папку (Android)"
            : "Обрати папку з музикою (Android)"
        }
        onSelect={(picked) => {
          const mode = folderPickerTarget;
          setFolderPickerTarget(null);
          if (mode === "ignored") void addPickedIgnoredFolder(picked);
          else if (mode === "library") void scanPickedFolder(picked);
        }}
        onClose={() => setFolderPickerTarget(null)}
      />

      {toolsOpen && detail && (
        <>
          {tagQueueIds.length > 1 && (
            <div className="tag-queue-banner">
              <span>
                Черга тегів: {tagQueueIdx + 1} / {tagQueueIds.length}
              </span>
              <button
                className="ghost-btn"
                disabled={tagQueueIdx <= 0}
                onClick={() => {
                  const next = tagQueueIdx - 1;
                  setTagQueueIdx(next);
                  setSelectedAlbumId(tagQueueIds[next]);
                }}
              >
                Попередній
              </button>
              <button
                className="pill-white-btn"
                disabled={tagQueueIdx >= tagQueueIds.length - 1}
                onClick={() => {
                  const next = tagQueueIdx + 1;
                  setTagQueueIdx(next);
                  setSelectedAlbumId(tagQueueIds[next]);
                }}
              >
                Наступний
              </button>
              <button
                className="icon-x"
                onClick={() => {
                  setTagQueueIds([]);
                  setTagQueueIdx(0);
                  setToolsOpen(false);
                }}
                aria-label="Завершити чергу"
              >
                <X size={15} />
              </button>
            </div>
          )}
          <BatchToolsModal
            detail={detail}
            onRefresh={() => {
              void refreshLibrary();
              if (selectedAlbumId) {
                void api.getReleaseDetail(selectedAlbumId).then((updated) => {
                  if (updated) setDetail(updated);
                });
              }
            }}
            onClose={() => {
              setToolsOpen(false);
              setTagQueueIds([]);
              setTagQueueIdx(0);
            }}
            onStatus={showToast}
          />
        </>
      )}

      {libraryEditOpen && (
        <LibraryEditModal
          releases={releases}
          shelves={shelves}
          onClose={() => setLibraryEditOpen(false)}
          onRefresh={() => void refreshLibrary()}
          onStartTagQueue={(ids) => {
            if (ids.length === 0) return;
            setTagQueueIds(ids);
            setTagQueueIdx(0);
            setSelectedAlbumId(ids[0]);
            setToolsOpen(true);
          }}
          onToast={showToast}
        />
      )}

      {editorOpen && detail && (
        <ImageEditorModal
          release={detail.release}
          stickers={stickers}
          initialTarget={editorTarget}
          onSaveDataUrl={(t, url) => handleSaveEditedImage(t, url)}
          onClose={() => setEditorOpen(false)}
        />
      )}
    </div>
  );
}
