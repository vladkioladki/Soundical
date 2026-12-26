import { memo, useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Compass,
  Disc3,
  Download,
  ExternalLink,
  FolderOpen,
  Heart,
  Home,
  ImagePlus,
  Library,
  ListEnd,
  ListPlus,
  LogIn,
  LogOut,
  MoreVertical,
  Pin,
  Play,
  Radio,
  Search,
  ShieldCheck,
  Shuffle,
  Trash2,
  User,
  X,
} from "lucide-react";
import { api, formatTime } from "../api";
import type {
  AppSettings,
  PlaybackState,
  Release,
  YtAuthConfig,
  YtAuthStatus,
  YtBrowser,
  YtmBrowsePage,
  YtmChannel,
  YtmItem,
  YtmSection,
  YtMusicItem,
} from "../types";

type YtmTab = "home" | "explore" | "library" | "search";
type YtmLibSection = "liked" | "playlists" | "albums" | "artists" | "history" | "pinned";
type YtmSearchFilter = "all" | "songs" | "albums" | "artists" | "playlists" | "videos";

interface YtMusicViewProps {
  settings: AppSettings;
  selectedRelease: Release | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onPlaybackChange: (state: PlaybackState, coverUrl?: string | null) => void;
  onRefreshLibrary: () => void;
  onApplyCoverToSelected: (url: string) => void;
  onToast: (msg: string) => void;
}

function YtmImg({ src, className }: { src: string | null | undefined; className?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  if (!src || broken) {
    return <Radio size={15} />;
  }
  return (
    <img
      src={src}
      alt=""
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
    />
  );
}

function toLegacyItem(item: YtmItem): YtMusicItem {
  return {
    video_id: item.video_id ?? item.id,
    title: item.title,
    artist: item.artist || item.subtitle || "YouTube Music",
    album: item.album,
    duration_ms: item.duration_ms,
    thumbnail_url: item.thumbnail_url,
    item_type: item.item_type,
  };
}

function fromLegacyItem(item: YtMusicItem): YtmItem {
  return {
    id: item.video_id,
    video_id: item.video_id,
    browse_id: null,
    playlist_id: null,
    title: item.title,
    subtitle: item.artist,
    artist: item.artist,
    album: item.album,
    duration_ms: item.duration_ms,
    thumbnail_url: item.thumbnail_url,
    item_type: item.item_type || "song",
    is_explicit: false,
  };
}

export const YtMusicView = memo(function YtMusicView({
  settings,
  selectedRelease,
  onUpdateSettings,
  onPlaybackChange,
  onRefreshLibrary,
  onApplyCoverToSelected,
  onToast,
}: YtMusicViewProps) {
  const [tab, setTab] = useState<YtmTab>("home");
  const [libSection, setLibSection] = useState<YtmLibSection>("liked");
  const [searchFilter, setSearchFilter] = useState<YtmSearchFilter>("all");
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [accountOpen, setAccountOpen] = useState(false);
  const [loginWindowOpened, setLoginWindowOpened] = useState(false);
  const [rawCookieInput, setRawCookieInput] = useState("");
  const [showAdvancedCookies, setShowAdvancedCookies] = useState(false);

  const [authStatus, setAuthStatus] = useState<YtAuthStatus | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [channels, setChannels] = useState<YtmChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);

  // Cached pages for instant zero-CPU tab switching
  const [homePage, setHomePage] = useState<YtmBrowsePage | null>(null);
  const [explorePage, setExplorePage] = useState<YtmBrowsePage | null>(null);
  const [libPages, setLibPages] = useState<Record<string, YtmBrowsePage>>({});
  const [searchPage, setSearchPage] = useState<YtmBrowsePage | null>(null);
  const [browseStack, setBrowseStack] = useState<YtmBrowsePage[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [openMenu, setOpenMenu] = useState<{ item: YtmItem; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onClose = () => setOpenMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("click", onClose);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  const openTrackMenu = (item: YtmItem, clientX: number, clientY: number) => {
    const menuW = 240;
    const menuH = 320;
    const x = Math.max(8, Math.min(window.innerWidth - menuW - 8, clientX));
    const y = Math.max(8, Math.min(window.innerHeight - menuH - 8, clientY));
    setOpenMenu({ item, x, y });
  };

  const goToAlbum = (item: YtmItem) => {
    setOpenMenu(null);
    if (item.album_browse_id) {
      void openBrowse(item.album_browse_id);
      return;
    }
    const q = item.album || `${item.artist} ${item.title}`.trim();
    if (!q) return;
    setTab("search");
    setSearchFilter("albums");
    setQuery(q);
    void runSearch(q, "albums");
  };

  const goToArtist = (item: YtmItem) => {
    setOpenMenu(null);
    if (item.artist_browse_id) {
      void openBrowse(item.artist_browse_id);
      return;
    }
    const q = (item.artist || item.subtitle || "").trim();
    if (!q) return;
    setTab("search");
    setSearchFilter("artists");
    setQuery(q);
    void runSearch(q, "artists");
  };

  const enqueueTrack = async (item: YtmItem, playNext: boolean) => {
    setOpenMenu(null);
    if (!item.video_id) return;
    try {
      const st = await api.enqueueYtmusicTrack(toLegacyItem(item), playNext);
      onPlaybackChange(st, item.thumbnail_url);
      onToast(playNext ? `Наступним: ${item.title}` : `У черзі: ${item.title}`);
    } catch (e) {
      onToast(`Помилка черги: ${String(e)}`);
    }
  };

  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

  const authCfg: YtAuthConfig = {
    auth_mode: settings.ytAuthMode,
    browser: settings.ytBrowser,
    cookies_path: settings.ytCookiesPath || null,
  };

  // Load current session status once
  const refreshAuth = useCallback(async () => {
    try {
      const st = await api.ytmusicGetAuthStatus(authCfg);
      setAuthStatus(st);
      if (st.authenticated) {
        setChannelsLoading(true);
        api
          .ytmusicListChannels()
          .then(setChannels)
          .catch(() => {})
          .finally(() => setChannelsLoading(false));
      } else {
        setChannels([]);
      }
    } catch {
      // ignore initial offline error
    }
  }, [settings.ytAuthMode, settings.ytBrowser, settings.ytCookiesPath]);

  const handleSelectChannel = async (ch: YtmChannel) => {
    setAuthBusy(true);
    try {
      const st = await api.ytmusicSelectChannel(ch.page_id);
      setAuthStatus(st);
      setChannels((prev) =>
        prev.map((c) => ({ ...c, is_selected: c.page_id === ch.page_id && c.name === ch.name }))
      );
      setHomePage(null);
      setLibPages({});
      setBrowseStack([]);
      onToast(`Канал YT Music: ${ch.name}`);
      if (tab === "home") void loadHome(true);
      else if (tab === "library") void loadLibrarySection(libSection, true);
    } catch (e) {
      onToast(`Не вдалося перемкнути канал: ${String(e)}`);
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    void refreshAuth();
  }, []);

  const loadHome = useCallback(async (force = false) => {
    if (homePage && !force) return;
    setLoading(true);
    setError(null);
    try {
      const page = await api.ytmusicHome();
      setHomePage(page);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [homePage]);

  const loadExplore = useCallback(async (force = false) => {
    if (explorePage && !force) return;
    setLoading(true);
    setError(null);
    try {
      const page = await api.ytmusicExplore();
      setExplorePage(page);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [explorePage]);

  const loadLibrarySection = useCallback(
    async (sec: YtmLibSection, force = false) => {
      if (sec === "pinned") {
        setError(null);
        return;
      }
      if (!authStatus?.authenticated) {
        setError(null);
        return;
      }
      if (libPages[sec] && !force) return;
      setLoading(true);
      setError(null);
      try {
        const page = await api.ytmusicLibrary(sec);
        setLibPages((prev) => ({ ...prev, [sec]: page }));
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    },
    [authStatus?.authenticated, libPages]
  );

  useEffect(() => {
    if (browseStack.length > 0) return;
    if (tab === "home") void loadHome();
    else if (tab === "explore") void loadExplore();
    else if (tab === "library") void loadLibrarySection(libSection);
  }, [tab, libSection, browseStack.length, authStatus?.authenticated]);

  // Debounced live autocomplete suggestions
  useEffect(() => {
    if (tab !== "search") return;
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions([]);
      return;
    }
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    suggestTimer.current = setTimeout(() => {
      void api
        .ytmusicSuggestions(q)
        .then(setSuggestions)
        .catch(() => setSuggestions([]));
    }, 260);
    return () => {
      if (suggestTimer.current) clearTimeout(suggestTimer.current);
    };
  }, [query, tab]);

  const runSearch = async (overrideQuery?: string, overrideFilter?: YtmSearchFilter) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    const flt = overrideFilter ?? searchFilter;
    setBrowseStack([]);
    setSuggestions([]);
    setLoading(true);
    setError(null);
    try {
      const page = await api.ytmusicSearchRich(q, flt);
      setSearchPage(page);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const openBrowse = async (browseId: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.ytmusicBrowse(browseId);
      setBrowseStack((prev) => [...prev, page]);
    } catch (e) {
      onToast(`Не вдалося відкрити: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  const playTracks = async (items: YtmItem[], index: number, autoRadio = false) => {
    const playable = items.filter((i) => Boolean(i.video_id));
    if (playable.length === 0) return;
    const target = playable[Math.min(index, playable.length - 1)] ?? playable[0];
    if (!target.video_id) return;
    setPlayingId(target.video_id);
    try {
      const legacy = playable.map(toLegacyItem);
      const startIdx = playable.findIndex((x) => x.video_id === target.video_id);
      const st = await api.playYtmusicQueue(
        legacy,
        Math.max(0, startIdx),
        settings.ytMusicProvider,
        settings.ytMusicPipedInstance,
        authCfg,
        autoRadio || playable.length === 1
      );
      onPlaybackChange(st, target.thumbnail_url);
      onToast(
        autoRadio || playable.length === 1
          ? `▶ ${target.title}`
          : `▶ ${target.title} (${playable.length})`
      );
    } catch (err) {
      onToast(`Помилка потоку: ${String(err)}`);
    } finally {
      setPlayingId(null);
    }
  };

  const handleCardClick = (item: YtmItem) => {
    if (item.video_id && !item.browse_id) {
      void playTracks([item], 0, true);
    } else if (item.browse_id) {
      void openBrowse(item.browse_id);
    } else if (item.video_id) {
      void playTracks([item], 0, true);
    }
  };

  const toggleLike = async (item: YtmItem) => {
    if (!item.video_id) return;
    if (!authStatus?.authenticated) {
      setAccountOpen(true);
      onToast("Увійдіть у YouTube Music, щоб лайкати треки");
      return;
    }
    const currentlyLiked = likedIds.has(item.video_id) || (tab === "library" && libSection === "liked");
    const nextLiked = !currentlyLiked;
    setLikedIds((prev) => {
      const n = new Set(prev);
      if (nextLiked) n.add(item.video_id!);
      else n.delete(item.video_id!);
      return n;
    });
    try {
      await api.ytmusicSetLike(item.video_id, nextLiked);
      onToast(nextLiked ? "Додано у Вподобані YT Music" : "Прибрано з Вподобаних");
    } catch (e) {
      onToast(`Помилка: ${String(e)}`);
    }
  };

  const importCollectionToLibrary = async (page: YtmBrowsePage) => {
    const playable = page.tracks.filter((t) => Boolean(t.video_id));
    if (playable.length === 0) return;
    try {
      const yearMatch = (page.subtitle ?? "").match(/\b(19|20)\d{2}\b/);
      const year = yearMatch ? Number(yearMatch[0]) : null;
      const genericKinds = new Set([
        "album", "альбом", "ep", "single", "сингл", "playlist", "плейлист", "mix", "мікс",
      ]);
      const subParts = (page.subtitle ?? "")
        .split("•")
        .map((s) => s.trim())
        .filter((s) => s && !/^\d{4}$/.test(s) && !genericKinds.has(s.toLowerCase()));
      const trackArtist = playable
        .map((t) => t.artist?.trim())
        .find((a) => a && a !== "YouTube Music");
      const artist = subParts[0] || trackArtist || "YouTube Music";
      await api.importYtmusicRelease({
        title: page.title || "YT Music",
        artist,
        coverUrl: page.thumbnail_url,
        year,
        mediaType: "cd",
        items: playable.map(toLegacyItem),
      });
      onRefreshLibrary();
      onToast(`Додано в бібліотеку: «${page.title}» — ${artist} (${playable.length} тр.)`);
    } catch (err) {
      onToast(`Помилка імпорту: ${String(err)}`);
    }
  };

  const downloadAllTracks = async (page: YtmBrowsePage) => {
    const playable = page.tracks.filter((t) => Boolean(t.video_id));
    if (playable.length === 0) return;
    let dir = settings.ytDownloadDir.trim();
    if (!dir) {
      if (inTauri) {
        const picked = await open({
          directory: true,
          multiple: false,
          title: "Виберіть папку для завантаження альбому / плейлиста",
        });
        if (!picked || Array.isArray(picked)) return;
        dir = picked;
        onUpdateSettings({ ytDownloadDir: dir });
      } else {
        dir = "/Music/YT-Downloads";
      }
    }
    let ok = 0;
    for (let i = 0; i < playable.length; i++) {
      const item = playable[i];
      if (!item.video_id) continue;
      setDownloadingId(item.video_id);
      onToast(`Завантаження ${i + 1}/${playable.length}: ${item.title}`);
      try {
        await api.ytmusicDownloadTrack(
          item.video_id,
          dir,
          settings.ytDownloadBitrate,
          authCfg
        );
        ok++;
      } catch {
        // continue downloading remaining tracks
      }
    }
    setDownloadingId(null);
    onRefreshLibrary();
    onToast(`Готово: завантажено ${ok}/${playable.length} треків (${settings.ytDownloadBitrate}k Opus)`);
  };

  const downloadItem = async (item: YtmItem) => {
    const vid = item.video_id;
    if (!vid) return;
    let dir = settings.ytDownloadDir.trim();
    if (!dir) {
      if (inTauri) {
        const picked = await open({
          directory: true,
          multiple: false,
          title: "Виберіть папку для завантажень Opus",
        });
        if (!picked || Array.isArray(picked)) return;
        dir = picked;
        onUpdateSettings({ ytDownloadDir: dir });
      } else {
        dir = "/Music/YT-Downloads";
      }
    }
    setDownloadingId(vid);
    try {
      const saved = await api.ytmusicDownloadTrack(
        vid,
        dir,
        settings.ytDownloadBitrate,
        authCfg
      );
      onToast(`Завантажено (${settings.ytDownloadBitrate}k Opus): ${saved.split("/").pop()}`);
      onRefreshLibrary();
    } catch (err) {
      onToast(`Помилка завантаження: ${String(err)}`);
    } finally {
      setDownloadingId(null);
    }
  };

  const togglePin = (item: YtmItem) => {
    const legacy = toLegacyItem(item);
    const exists = settings.pinnedYtTracks.some((t) => t.video_id === legacy.video_id);
    const next = exists
      ? settings.pinnedYtTracks.filter((t) => t.video_id !== legacy.video_id)
      : [legacy, ...settings.pinnedYtTracks];
    onUpdateSettings({ pinnedYtTracks: next });
    onToast(exists ? "Видалено із закріплених" : "Закріплено у Soundical");
  };

  // --- Built-in 1-click Login actions ---
  const handleOpenLoginWindow = async () => {
    setAuthBusy(true);
    try {
      await api.ytmusicOpenLoginWindow();
      setLoginWindowOpened(true);
      onToast(
        inTauri
          ? "Увійдіть у відкритому вікні та натисніть «Я увійшов»"
          : "Демо-режим: натисніть «Я увійшов — підключити акаунт»"
      );
    } catch (e) {
      onToast(`Не вдалося відкрити вікно входу: ${String(e)}`);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFinishLogin = async () => {
    setAuthBusy(true);
    try {
      const st = await api.ytmusicFinishLoginWindow();
      setAuthStatus(st);
      setLoginWindowOpened(false);
      setAccountOpen(false);
      setHomePage(null);
      setLibPages({});
      onToast(st.detail);
      void loadHome(true);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveRawCookies = async () => {
    if (!rawCookieInput.trim()) return;
    setAuthBusy(true);
    try {
      const st = await api.ytmusicSaveCookieAuth(rawCookieInput.trim());
      setAuthStatus(st);
      setRawCookieInput("");
      setHomePage(null);
      setLibPages({});
      onToast(st.detail);
      if (st.authenticated) {
        setAccountOpen(false);
        void loadHome(true);
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePickCookiesFile = async () => {
    if (!inTauri) {
      onUpdateSettings({ ytCookiesPath: "/home/user/cookies.txt", ytAuthMode: "cookies_file" });
      return;
    }
    const picked = await open({
      multiple: false,
      filters: [{ name: "Cookies", extensions: ["txt"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    onUpdateSettings({ ytCookiesPath: picked, ytAuthMode: "cookies_file" });
    setAuthBusy(true);
    try {
      const st = await api.ytmusicSaveCookieAuth(picked);
      setAuthStatus(st);
      setHomePage(null);
      setLibPages({});
      onToast(st.detail);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    setAuthBusy(true);
    try {
      await api.ytmusicLogout();
      onUpdateSettings({ ytAuthMode: "none", ytCookiesPath: "" });
      setAuthStatus({
        authenticated: false,
        premium_audio: false,
        detail: "Ви вийшли з акаунту YouTube Music",
      });
      setLibPages({});
      setHomePage(null);
      onToast("Ви вийшли з акаунту");
      void loadHome(true);
    } finally {
      setAuthBusy(false);
    }
  };

  const pickDownloadDir = async () => {
    if (inTauri) {
      const picked = await open({ directory: true, multiple: false });
      if (!picked || Array.isArray(picked)) return;
      onUpdateSettings({ ytDownloadDir: picked });
    } else {
      onUpdateSettings({ ytDownloadDir: "/Music/YT-Downloads" });
    }
  };

  const renderTrackRow = (item: YtmItem, list: YtmItem[], idx: number, showRank = false) => {
    const vid = item.video_id;
    const isPinned = vid ? settings.pinnedYtTracks.some((t) => t.video_id === vid) : false;
    const isLiked = vid ? likedIds.has(vid) : false;
    return (
      <div
        key={`${item.id}-${idx}`}
        className="ytm-row"
        onClick={() => (vid ? void playTracks(list, idx, false) : handleCardClick(item))}
        onContextMenu={(e) => {
          if (!vid) return;
          e.preventDefault();
          openTrackMenu(item, e.clientX, e.clientY);
        }}
      >
        {showRank && <span className="ytm-rank">{idx + 1}</span>}
        <div className="ytm-thumb">
          <YtmImg src={item.thumbnail_url} />
        </div>
        <div className="ytm-meta">
          <strong className="truncate">
            {item.title}
            {item.is_explicit && <span className="ytm-exp">E</span>}
          </strong>
          <span className="muted truncate">
            {item.artist || item.subtitle}
            {item.album ? ` · ${item.album}` : ""}
            {item.duration_ms ? ` · ${formatTime(item.duration_ms)}` : ""}
          </span>
        </div>
        {vid && (
          <div className="ytm-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="icon-tiny-btn"
              onClick={() => void toggleLike(item)}
              title="Вподобати у YouTube Music"
            >
              <Heart
                size={13}
                fill={isLiked ? "#ff5c8a" : "none"}
                color={isLiked ? "#ff5c8a" : "currentColor"}
              />
            </button>
            <button
              className="icon-tiny-btn"
              onClick={() => void playTracks([item], 0, true)}
              title="Запустити радіо з цього треку"
            >
              <Radio size={13} />
            </button>
            <button
              onClick={() => void downloadItem(item)}
              disabled={downloadingId === vid}
              title={`Завантажити в ${settings.ytDownloadBitrate}k Opus`}
            >
              <Download size={12} />
              <span>{downloadingId === vid ? "..." : `${settings.ytDownloadBitrate}k`}</span>
            </button>
            <button
              className={isPinned ? "active-pill" : "icon-tiny-btn"}
              onClick={() => togglePin(item)}
              title={isPinned ? "Відкріпити" : "Закріпити в Soundical"}
            >
              {isPinned ? <Trash2 size={12} /> : <Pin size={12} />}
            </button>
            {selectedRelease && item.thumbnail_url && (
              <button
                className="icon-tiny-btn"
                onClick={() => onApplyCoverToSelected(item.thumbnail_url!)}
                title={`Обкладинка для "${selectedRelease.title}"`}
              >
                <ImagePlus size={12} />
              </button>
            )}
            <button
              className="icon-tiny-btn"
              onClick={(e) => {
                e.stopPropagation();
                openTrackMenu(item, e.clientX, e.clientY);
              }}
              title="Меню треку"
              aria-label="Track options"
            >
              <MoreVertical size={14} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderSection = (sec: YtmSection, secIdx: number, isExplore = false) => {
    if (sec.items.length === 0) return null;

    if (sec.layout === "top_card") {
      const hero = sec.items[0];
      const extras = sec.items.slice(1);
      return (
        <div key={`${sec.title}-${secIdx}`} className="ytm-section">
          <div className="ytm-sec-head">
            <h3>{sec.title}</h3>
          </div>
          <div className="ytm-top-grid">
            <div className="ytm-top-card" onClick={() => handleCardClick(hero)}>
              <div className={`ytm-top-art ${hero.item_type === "artist" ? "is-round" : ""}`}>
                <YtmImg src={hero.thumbnail_url} />
              </div>
              <div className="ytm-top-info">
                <strong>{hero.title}</strong>
                <span className="muted">{hero.subtitle || hero.artist}</span>
                <button
                  className="pill-white-btn"
                  style={{ alignSelf: "flex-start", marginTop: 8 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCardClick(hero);
                  }}
                >
                  <Play size={13} fill="currentColor" strokeWidth={0} />
                  <span>{hero.video_id ? "Грати" : "Відкрити"}</span>
                </button>
              </div>
            </div>
            {extras.length > 0 && (
              <div className="ytm-results">
                {extras.map((it, i) => renderTrackRow(it, extras, i, false))}
              </div>
            )}
          </div>
        </div>
      );
    }

    if (sec.layout === "quick_picks") {
      return (
        <div key={`${sec.title}-${secIdx}`} className="ytm-section">
          <div className="ytm-sec-head">
            <div>
              {sec.subtitle && <small className="muted">{sec.subtitle}</small>}
              <h3>{sec.title}</h3>
            </div>
            <button
              className="sort-btn"
              onClick={() => void playTracks(sec.items, 0, false)}
            >
              Грати все
            </button>
          </div>
          <div className="ytm-quickpicks-grid">
            {sec.items.map((item, i) => (
              <button
                key={`${item.id}-${i}`}
                className="ytm-qp-item"
                onClick={() => void playTracks(sec.items, i, true)}
                onContextMenu={(e) => {
                  if (!item.video_id) return;
                  e.preventDefault();
                  openTrackMenu(item, e.clientX, e.clientY);
                }}
              >
                <span className="ytm-qp-thumb">
                  <YtmImg src={item.thumbnail_url} />
                </span>
                <span className="ytm-qp-text">
                  <strong className="truncate">{item.title}</strong>
                  <small className="muted truncate">{item.artist || item.subtitle}</small>
                </span>
                {playingId === item.video_id ? (
                  <Radio size={12} className="spin-icon" />
                ) : (
                  item.video_id && (
                    <span
                      className="ytm-qp-more"
                      role="button"
                      tabIndex={0}
                      title="Меню треку"
                      onClick={(e) => {
                        e.stopPropagation();
                        openTrackMenu(item, e.clientX, e.clientY);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.stopPropagation();
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          openTrackMenu(item, rect.left, rect.bottom);
                        }
                      }}
                    >
                      <MoreVertical size={13} />
                    </span>
                  )
                )}
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (sec.layout === "carousel") {
      return (
        <div key={`${sec.title}-${secIdx}`} className="ytm-section">
          <div className="ytm-sec-head">
            <div>
              {sec.subtitle && <small className="muted">{sec.subtitle}</small>}
              <h3>{sec.title}</h3>
            </div>
            {sec.browse_id && (
              <button className="sort-btn" onClick={() => void openBrowse(sec.browse_id!)}>
                Усі
              </button>
            )}
          </div>
          <div className="ytm-carousel">
            {sec.items.map((item, i) => (
              <button
                key={`${item.id}-${i}`}
                className="ytm-card"
                onClick={() => handleCardClick(item)}
              >
                <div className={`ytm-card-art ${item.item_type === "artist" ? "is-round" : ""}`}>
                  {item.thumbnail_url ? (
                    <YtmImg src={item.thumbnail_url} />
                  ) : (
                    <span className="ytm-mood-label">{item.title}</span>
                  )}
                </div>
                <strong className="truncate">{item.title}</strong>
                <small className="muted truncate">{item.subtitle || item.artist}</small>
              </button>
            ))}
          </div>
        </div>
      );
    }

    // Default "list" (e.g., Top Songs chart / search songs / album tracklist)
    return (
      <div key={`${sec.title}-${secIdx}`} className="ytm-section">
        <div className="ytm-sec-head">
          <div>
            {sec.subtitle && <small className="muted">{sec.subtitle}</small>}
            <h3>{sec.title}</h3>
          </div>
          {sec.items.some((i) => i.video_id) && (
            <button
              className="sort-btn"
              onClick={() => void playTracks(sec.items, 0, false)}
            >
              Грати все
            </button>
          )}
        </div>
        <div className="ytm-results">
          {sec.items.map((it, i) => renderTrackRow(it, sec.items, i, isExplore))}
        </div>
      </div>
    );
  };

  const activeBrowse = browseStack[browseStack.length - 1] ?? null;

  return (
    <section className="lib-scroll-stage ytm-shell">
      {/* Top Metrolist-style navigation & account bar */}
      <div className="ytm-nav-bar">
        <div className="ytm-nav-pills">
          {(
            [
              { id: "home", label: "Головна", icon: Home },
              { id: "explore", label: "Топи й огляд", icon: Compass },
              { id: "library", label: "Бібліотека", icon: Library },
              { id: "search", label: "Пошук", icon: Search },
            ] as { id: YtmTab; label: string; icon: typeof Home }[]
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id && !activeBrowse;
            return (
              <button
                key={item.id}
                className={`ytm-nav-btn ${active ? "active" : ""}`}
                onClick={() => {
                  setBrowseStack([]);
                  setTab(item.id);
                }}
              >
                <Icon size={14} strokeWidth={1.9} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <button
          className={`ytm-account-pill ${authStatus?.authenticated ? "is-authed" : ""}`}
          onClick={() => setAccountOpen((v) => !v)}
          title="Акаунт YouTube Music / Вхід"
        >
          {authStatus?.avatar_url ? (
            <img src={authStatus.avatar_url} alt="" className="ytm-avatar" />
          ) : authStatus?.authenticated ? (
            <ShieldCheck size={14} />
          ) : (
            <User size={14} />
          )}
          <span className="truncate">
            {authStatus?.authenticated
              ? authStatus.account_name || "Акаунт"
              : "Увійти"}
          </span>
          {authStatus?.premium_audio && <em className="ytm-prem-tag">PRO</em>}
        </button>
      </div>

      {/* Collapsible Built-in Account & Login Panel */}
      {accountOpen && (
        <div className="ytm-account-card">
          <div className="settings-row-inline">
            <div className="settings-label">Акаунт YouTube Music та Premium</div>
            <button className="circle-ghost-btn" onClick={() => setAccountOpen(false)}>
              <X size={14} />
            </button>
          </div>

          {authStatus && (
            <div className={`status-banner ${authStatus.authenticated ? "is-ok" : ""}`}>
              {authStatus.detail}
            </div>
          )}

          {authStatus?.authenticated && (
            <div className="ytm-channel-picker">
              <div className="settings-row-inline">
                <span className="muted" style={{ fontSize: 11.5, fontWeight: 600 }}>
                  Канал / Brand-акаунт YouTube ({channels.length})
                </span>
                <button
                  className="sort-btn"
                  disabled={channelsLoading}
                  onClick={() => {
                    setChannelsLoading(true);
                    void api
                      .ytmusicListChannels()
                      .then(setChannels)
                      .finally(() => setChannelsLoading(false));
                  }}
                >
                  {channelsLoading ? "Оновлення..." : "Оновити канали"}
                </button>
              </div>
              {channels.length > 0 && (
                <div className="ytm-channel-list">
                  {channels.map((ch, idx) => (
                    <button
                      key={`${ch.page_id ?? "primary"}-${idx}`}
                      className={`ytm-channel-btn ${ch.is_selected ? "is-active" : ""}`}
                      disabled={authBusy}
                      onClick={() => void handleSelectChannel(ch)}
                    >
                      {ch.avatar_url ? (
                        <img src={ch.avatar_url} alt="" className="ytm-avatar" />
                      ) : (
                        <User size={14} />
                      )}
                      <span className="ytm-channel-meta">
                        <strong className="truncate">{ch.name}</strong>
                        {ch.handle && <small className="muted truncate">{ch.handle}</small>}
                      </span>
                      {ch.is_selected && <span className="ytm-prem-tag">ACTIVE</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="settings-segmented">
            <button
              className="pill-white-btn"
              disabled={authBusy}
              onClick={() => void handleOpenLoginWindow()}
            >
              <LogIn size={14} />
              <span>
                {authStatus?.authenticated
                  ? "Оновити вхід у Google"
                  : "Відкрити вікно входу Google / YT Music"}
              </span>
            </button>

            {loginWindowOpened && (
              <button
                className="active-pill"
                disabled={authBusy}
                onClick={() => void handleFinishLogin()}
              >
                <ShieldCheck size={14} />
                <span>Я увійшов — підключити акаунт</span>
              </button>
            )}

            {authStatus?.authenticated && (
              <button disabled={authBusy} onClick={() => void handleLogout()}>
                <LogOut size={14} />
                <span>Вийти</span>
              </button>
            )}
          </div>

          <button
            className="sort-btn"
            style={{ alignSelf: "flex-start" }}
            onClick={() => setShowAdvancedCookies((v) => !v)}
          >
            {showAdvancedCookies ? "Сховати ручний вхід через cookies" : "Альтернативно: вхід через cookies / браузер"}
          </button>

          {showAdvancedCookies && (
            <div className="ytm-cookie-fallback">
              <textarea
                className="custom-css-editor"
                style={{ minHeight: 72 }}
                value={rawCookieInput}
                onChange={(e) => setRawCookieInput(e.target.value)}
                placeholder="Вставте рядок Cookie: (із DevTools music.youtube.com) або вміст Netscape cookies.txt..."
                spellCheck={false}
              />
              <div className="settings-segmented">
                <button disabled={authBusy || !rawCookieInput.trim()} onClick={() => void handleSaveRawCookies()}>
                  Зберегти cookies
                </button>
                <button disabled={authBusy} onClick={() => void handlePickCookiesFile()}>
                  Імпортувати cookies.txt
                </button>
                <button onClick={() => void api.ytmusicOpenLogin().catch(() => {})}>
                  <ExternalLink size={13} />
                  <span>music.youtube.com</span>
                </button>
              </div>
              <div className="settings-grid-2">
                <label className="sheet-field">
                  <span>Cookies із браузера (yt-dlp)</span>
                  <select
                    value={settings.ytBrowser}
                    onChange={(e) =>
                      onUpdateSettings({
                        ytBrowser: e.target.value as YtBrowser,
                        ytAuthMode: "browser_cookies",
                      })
                    }
                  >
                    <option value="firefox">Firefox</option>
                    <option value="chrome">Google Chrome</option>
                    <option value="chromium">Chromium</option>
                    <option value="brave">Brave</option>
                    <option value="edge">Edge</option>
                  </select>
                </label>

                <div className="sheet-field">
                  <span>Якість завантажень Opus</span>
                  <div className="settings-segmented">
                    {([64, 128, 160] as const).map((br) => (
                      <button
                        key={br}
                        className={settings.ytDownloadBitrate === br ? "active-pill" : ""}
                        onClick={() => onUpdateSettings({ ytDownloadBitrate: br })}
                      >
                        {br}k
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="inline-add">
                <input
                  style={{ flex: 1, minWidth: 0 }}
                  value={settings.ytDownloadDir}
                  onChange={(e) => onUpdateSettings({ ytDownloadDir: e.target.value })}
                  placeholder="Папка завантажень Opus (авто-запит)"
                />
                <button onClick={() => void pickDownloadDir()} title="Вибрати папку">
                  <FolderOpen size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Drill-down detail page (Album / Playlist / Artist / Mood) */}
      {activeBrowse ? (
        <div className="ytm-detail-wrap">
          <button
            className="sort-btn ytm-back-btn"
            onClick={() => setBrowseStack((prev) => prev.slice(0, -1))}
          >
            <ArrowLeft size={14} />
            <span>Назад</span>
          </button>

          <div className="ytm-detail-hero">
            {activeBrowse.thumbnail_url && (
              <img
                src={activeBrowse.thumbnail_url}
                alt=""
                className={`ytm-detail-cover ${activeBrowse.browse_type === "artist" ? "is-round" : ""}`}
              />
            )}
            <div className="ytm-detail-meta">
              <small className="ytm-type-chip">{activeBrowse.browse_type.toUpperCase()}</small>
              <h2>{activeBrowse.title}</h2>
              {activeBrowse.subtitle && <p className="muted">{activeBrowse.subtitle}</p>}
              {activeBrowse.description && (
                <p className="muted ytm-desc">{activeBrowse.description}</p>
              )}
              {activeBrowse.tracks.length > 0 && (
                <div className="settings-segmented" style={{ marginTop: 8 }}>
                  <button
                    className="pill-white-btn"
                    onClick={() => void playTracks(activeBrowse.tracks, 0, false)}
                  >
                    <Play size={14} fill="currentColor" strokeWidth={0} />
                    <span>Грати все ({activeBrowse.tracks.length})</span>
                  </button>
                  <button
                    onClick={() => {
                      const shuffled = [...activeBrowse.tracks].sort(() => Math.random() - 0.5);
                      void playTracks(shuffled, 0, false);
                    }}
                  >
                    <Shuffle size={13} />
                    <span>Перемішати</span>
                  </button>
                  <button
                    onClick={() => void importCollectionToLibrary(activeBrowse)}
                    title="Додати цей альбом або плейлист прямо в нативну бібліотеку Soundical"
                  >
                    <Library size={13} />
                    <span>В бібліотеку</span>
                  </button>
                  <button
                    disabled={downloadingId !== null}
                    onClick={() => void downloadAllTracks(activeBrowse)}
                    title={`Завантажити всі треки у ${settings.ytDownloadBitrate}k Opus`}
                  >
                    <Download size={13} />
                    <span>{downloadingId ? "Завантаження..." : "Скачати все"}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {activeBrowse.sections.map((sec, i) => renderSection(sec, i, false))}
        </div>
      ) : (
        <>
          {/* Search bar + autocomplete suggestions */}
          {tab === "search" && (
            <div className="ytm-search-block">
              <div className="ytm-search-row">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Треки, альбоми, виконавці, плейлисти..."
                  onKeyDown={(e) => e.key === "Enter" && void runSearch()}
                  autoFocus
                />
                <button className="pill-white-btn" onClick={() => void runSearch()} disabled={loading}>
                  <Search size={14} strokeWidth={2.2} />
                  <span>{loading ? "Пошук..." : "Знайти"}</span>
                </button>
              </div>

              {suggestions.length > 0 && (
                <div className="ytm-suggestions">
                  {suggestions.map((sug) => (
                    <button
                      key={sug}
                      className="ytm-sug-chip"
                      onClick={() => {
                        setQuery(sug);
                        void runSearch(sug);
                      }}
                    >
                      <Search size={11} />
                      <span>{sug}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="ytm-filter-row">
                {(
                  [
                    { id: "all", label: "Усі" },
                    { id: "songs", label: "Пісні" },
                    { id: "albums", label: "Альбоми" },
                    { id: "artists", label: "Виконавці" },
                    { id: "playlists", label: "Плейлисти" },
                    { id: "videos", label: "Відео" },
                  ] as { id: YtmSearchFilter; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    className={`sort-btn ${searchFilter === f.id ? "active" : ""}`}
                    onClick={() => {
                      setSearchFilter(f.id);
                      if (query.trim()) void runSearch(query, f.id);
                    }}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Library sub-chips */}
          {tab === "library" && (
            <div className="ytm-filter-row" style={{ marginTop: 0 }}>
              {(
                [
                  { id: "liked", label: "Вподобані" },
                  { id: "playlists", label: "Плейлисти" },
                  { id: "albums", label: "Альбоми" },
                  { id: "artists", label: "Виконавці" },
                  { id: "history", label: "Історія" },
                  { id: "pinned", label: `Закріплені (${settings.pinnedYtTracks.length})` },
                ] as { id: YtmLibSection; label: string }[]
              ).map((s) => (
                <button
                  key={s.id}
                  className={`sort-btn ${libSection === s.id ? "active" : ""}`}
                  onClick={() => setLibSection(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}

          {error && <div className="status-banner" style={{ marginBottom: 12 }}>{error}</div>}
          {loading && <div className="lib-empty">Завантаження з YouTube Music...</div>}

          {!loading && tab === "home" && homePage?.sections.map((s, i) => renderSection(s, i, false))}
          {!loading && tab === "explore" && explorePage?.sections.map((s, i) => renderSection(s, i, i === 0))}
          {!loading && tab === "search" && (
            searchPage
              ? searchPage.sections.map((s, i) => renderSection(s, i, false))
              : !error && (
                  <div className="lib-empty">
                    Введіть запит — працює живий пошук YouTube Music із підказками, карткою найкращого результату, альбомами та радіо.
                  </div>
                )
          )}

          {!loading && tab === "library" && (
            libSection === "pinned" ? (
              settings.pinnedYtTracks.length === 0 ? (
                <div className="lib-empty">
                  Немає закріплених треків. Натисніть іконку шпильки на будь-якому треку.
                </div>
              ) : (
                <div className="ytm-section">
                  <div className="ytm-sec-head">
                    <h3>Закріплені у Soundical</h3>
                    <button
                      className="pill-white-btn"
                      onClick={() =>
                        void playTracks(settings.pinnedYtTracks.map(fromLegacyItem), 0, false)
                      }
                    >
                      <Play size={13} fill="currentColor" strokeWidth={0} />
                      <span>Грати всі ({settings.pinnedYtTracks.length})</span>
                    </button>
                  </div>
                  <div className="ytm-results">
                    {settings.pinnedYtTracks
                      .map(fromLegacyItem)
                      .map((it, i, arr) => renderTrackRow(it, arr, i, false))}
                  </div>
                </div>
              )
            ) : !authStatus?.authenticated ? (
              <div className="ytm-login-cta">
                <ShieldCheck size={28} />
                <h3>Ваші збережені треки, плейлисти та історія</h3>
                <p className="muted">
                  Увійдіть у свій акаунт Google / YouTube Music, щоб бачити всі вподобані пісні,
                  плейлисти, збережені альбоми та слухати у Premium-якості.
                </p>
                <button
                  className="pill-white-btn"
                  onClick={() => {
                    setAccountOpen(true);
                    void handleOpenLoginWindow();
                  }}
                >
                  <LogIn size={14} />
                  <span>Увійти в YouTube Music</span>
                </button>
              </div>
            ) : (
              libPages[libSection]?.sections.map((s, i) => renderSection(s, i, false))
            )
          )}
        </>
      )}

      {openMenu && (
        <div
          className="ytm-ctx-menu"
          style={{ left: openMenu.x, top: openMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ytm-ctx-head">
            <strong className="truncate">{openMenu.item.title}</strong>
            <span className="muted truncate">{openMenu.item.artist || openMenu.item.subtitle}</span>
          </div>
          <button
            className="ytm-ctx-item"
            onClick={() => void enqueueTrack(openMenu.item, true)}
          >
            <ListPlus size={14} />
            <span>Грати наступним</span>
          </button>
          <button
            className="ytm-ctx-item"
            onClick={() => void enqueueTrack(openMenu.item, false)}
          >
            <ListEnd size={14} />
            <span>Додати в чергу</span>
          </button>
          <button
            className="ytm-ctx-item"
            onClick={() => {
              const it = openMenu.item;
              setOpenMenu(null);
              void playTracks([it], 0, true);
            }}
          >
            <Radio size={14} />
            <span>Запустити радіо</span>
          </button>
          <div className="ytm-ctx-sep" />
          <button className="ytm-ctx-item" onClick={() => goToAlbum(openMenu.item)}>
            <Disc3 size={14} />
            <span>Перейти до альбому</span>
          </button>
          <button className="ytm-ctx-item" onClick={() => goToArtist(openMenu.item)}>
            <User size={14} />
            <span>Перейти до виконавця</span>
          </button>
          <div className="ytm-ctx-sep" />
          <button
            className="ytm-ctx-item"
            onClick={() => {
              const it = openMenu.item;
              setOpenMenu(null);
              void toggleLike(it);
            }}
          >
            <Heart
              size={14}
              fill={openMenu.item.video_id && likedIds.has(openMenu.item.video_id) ? "#ff5c8a" : "none"}
              color={openMenu.item.video_id && likedIds.has(openMenu.item.video_id) ? "#ff5c8a" : "currentColor"}
            />
            <span>
              {openMenu.item.video_id && likedIds.has(openMenu.item.video_id)
                ? "Прибрати лайк"
                : "Вподобати"}
            </span>
          </button>
          <button
            className="ytm-ctx-item"
            onClick={() => {
              const it = openMenu.item;
              setOpenMenu(null);
              void downloadItem(it);
            }}
          >
            <Download size={14} />
            <span>Завантажити ({settings.ytDownloadBitrate}k Opus)</span>
          </button>
          <button
            className="ytm-ctx-item"
            onClick={() => {
              const it = openMenu.item;
              setOpenMenu(null);
              togglePin(it);
            }}
          >
            <Pin size={14} />
            <span>
              {openMenu.item.video_id &&
              settings.pinnedYtTracks.some((t) => t.video_id === openMenu.item.video_id)
                ? "Відкріпити"
                : "Закріпити в Soundical"}
            </span>
          </button>
          {selectedRelease && openMenu.item.thumbnail_url && (
            <button
              className="ytm-ctx-item"
              onClick={() => {
                const u = openMenu.item.thumbnail_url!;
                setOpenMenu(null);
                onApplyCoverToSelected(u);
              }}
            >
              <ImagePlus size={14} />
              <span className="truncate">Обкладинка для «{selectedRelease.title}»</span>
            </button>
          )}
        </div>
      )}
    </section>
  );
});
