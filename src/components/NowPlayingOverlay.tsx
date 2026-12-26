import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ChevronDown,
  Heart,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Type,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api, formatTime } from "../api";
import type { LyricsResult, LyricsSource, PlaybackState, Release, RepeatMode, Track } from "../types";
import { useAlbumTheme } from "../utils/albumColor";
import { AlbumCover } from "./AlbumCover";

interface NowPlayingOverlayProps {
  playback: PlaybackState;
  currentRelease: Release | null;
  releaseTracks: Track[];
  allReleases: Release[];
  autoFetchLyrics: boolean;
  straightCover: boolean;
  showAudioStats: boolean;
  onToggleStraightCover: () => void;
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (track: Track) => void;
  onVolume: (v: number) => void;
  onPlayTrackFromList: (tracks: Track[], index: number) => void;
  onPlayRelease: (releaseId: string) => void;
}

type OverlayTab = "now" | "tracks" | "queue" | "similar";

export function NowPlayingOverlay({
  playback,
  currentRelease,
  releaseTracks,
  allReleases,
  autoFetchLyrics,
  straightCover,
  showAudioStats,
  onToggleStraightCover,
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onVolume,
  onPlayTrackFromList,
  onPlayRelease,
}: NowPlayingOverlayProps) {
  const [tab, setTab] = useState<OverlayTab>("now");
  const [immersive, setImmersive] = useState(false);
  const [mobileShowCover, setMobileShowCover] = useState(false);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [busyLyrics, setBusyLyrics] = useState(false);
  const [lyricsMsg, setLyricsMsg] = useState<string | null>(null);
  const [lyricsSource, setLyricsSource] = useState<LyricsSource>("auto");
  const [customArtist, setCustomArtist] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [showLyricsTools, setShowLyricsTools] = useState(false);
  const [volOpen, setVolOpen] = useState(false);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const theme = useAlbumTheme(currentRelease);
  const track = playback.current_track;
  const repeatMode = (playback.repeat_mode ?? "off") as RepeatMode;
  const liked = (track?.rating ?? 0) >= 4;
  const queue = playback.queue ?? [];

  const trackVideoId =
    track?.file_path.startsWith("ytm://") ? track.file_path.slice("ytm://".length) : null;

  useEffect(() => {
    setLyrics(null);
    setLyricsMsg(null);
    setCustomArtist(track?.artist ?? currentRelease?.artist ?? "");
    setCustomTitle(track?.title ?? "");
    if (!track) return;
    let cancelled = false;
    void api.getLocalLyrics(track.file_path).then((res) => {
      if (cancelled) return;
      if (res) {
        setLyrics(res);
      } else if (autoFetchLyrics || immersive) {
        void api
          .fetchOnlineLyrics(
            track.artist ?? currentRelease?.artist ?? "",
            track.title,
            "auto",
            trackVideoId
          )
          .then((online) => {
            if (!cancelled && online.source !== "none") setLyrics(online);
          })
          .catch(() => {});
      }
    });
    return () => {
      cancelled = true;
    };
  }, [track?.id, autoFetchLyrics, immersive]);

  let activeIdx = -1;
  if (lyrics?.synced) {
    for (let i = 0; i < lyrics.lines.length; i++) {
      if (lyrics.lines[i].time_ms <= playback.position_ms) activeIdx = i;
      else break;
    }
  }

  useEffect(() => {
    if (tab === "now" && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [activeIdx, tab]);

  const handleLoadLocal = async () => {
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: "Lyrics", extensions: ["lrc", "txt"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const res = await api.loadLrcLyrics(picked);
      setLyrics(res);
      setLyricsMsg(null);
    } catch (err) {
      setLyricsMsg(String(err));
    }
  };

  const handleFetchOnline = async (overrideSource?: LyricsSource) => {
    if (!track) return;
    const src = overrideSource ?? lyricsSource;
    setBusyLyrics(true);
    setLyricsMsg(null);
    try {
      const qArtist = customArtist.trim() || track.artist || currentRelease?.artist || "";
      const qTitle = customTitle.trim() || track.title;
      const res = await api.fetchOnlineLyrics(qArtist, qTitle, src, trackVideoId);
      if (res.source === "none") {
        setLyricsMsg(`Текст не знайдено (${src === "auto" ? "усі джерела" : src}). Спробуйте інше джерело або змініть запит.`);
      } else {
        setLyrics(res);
        setShowLyricsTools(false);
      }
    } catch (err) {
      setLyricsMsg(String(err));
    } finally {
      setBusyLyrics(false);
    }
  };

  const progressPct =
    playback.duration_ms > 0
      ? Math.max(0, Math.min(100, (playback.position_ms / playback.duration_ms) * 100))
      : 0;

  const seekByClientX = (clientX: number) => {
    const el = progressRef.current;
    if (!el || playback.duration_ms <= 0) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(Math.round(frac * playback.duration_ms));
  };

  const similarReleases = allReleases
    .filter((r) => r.id !== currentRelease?.id)
    .sort((a, b) => {
      const aMatch =
        a.artist === currentRelease?.artist ||
        (currentRelease?.shelf_id && a.shelf_id === currentRelease.shelf_id)
          ? 0
          : 1;
      const bMatch =
        b.artist === currentRelease?.artist ||
        (currentRelease?.shelf_id && b.shelf_id === currentRelease.shelf_id)
          ? 0
          : 1;
      return aMatch - bMatch;
    })
    .slice(0, 8);

  const codecLabel = track?.format ? track.format.toUpperCase() : null;
  const bitrateLabel = track?.bitrate_kbps ? `${track.bitrate_kbps} kbps` : null;

  return (
    <div
      className={`nowplaying-overlay ${immersive ? "is-immersive" : ""}`}
      style={{ background: theme.backdropBg }}
      onClick={() => {
        if (volOpen) setVolOpen(false);
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        if (t) touchStart.current = { x: t.clientX, y: t.clientY };
      }}
      onTouchEnd={(e) => {
        const start = touchStart.current;
        const end = e.changedTouches[0];
        touchStart.current = null;
        if (!start || !end) return;
        const dx = end.clientX - start.x;
        const dy = end.clientY - start.y;
        if (dy > 90 && Math.abs(dx) < 60) onClose();
        else if (Math.abs(dx) > 80 && Math.abs(dy) < 50) {
          if (dx < 0) onNext();
          else onPrev();
        }
      }}
    >
      {/* Top bar */}
      <header className="np-topbar">
        {!immersive && (
          <nav className="np-pills">
            {(
              [
                { id: "now", label: "Now Playing" },
                { id: "tracks", label: "Tracks" },
                { id: "queue", label: "Queue" },
                { id: "similar", label: "Similar" },
              ] as { id: OverlayTab; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                className={`np-pill ${tab === item.id ? "active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}

        <div className="np-topbar-tools">
          <button
            className={`np-tool-btn ${straightCover ? "active" : ""}`}
            onClick={onToggleStraightCover}
            title={straightCover ? "Повернути нахил обкладинки" : "Вирівняти обкладинку рівно"}
          >
            {straightCover ? <RotateCcw size={14} /> : <Square size={14} />}
            <span>{straightCover ? "Рівно" : "Нахил"}</span>
          </button>
          <button
            className={`np-tool-btn ${immersive ? "active" : ""}`}
            onClick={() => {
              const next = !immersive;
              setImmersive(next);
              if (next) setTab("now");
            }}
            title={immersive ? "Вийти з імерсивного режиму" : "Імерсивний режим (тільки обкладинка, назва і слова)"}
          >
            {immersive ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            <span>{immersive ? "Вийти" : "Імерсивний"}</span>
          </button>
          <button
            className="np-mobile-toggle"
            onClick={() => setMobileShowCover((v) => !v)}
            title={mobileShowCover ? "Показати текст" : "Показати обкладинку"}
          >
            {mobileShowCover ? <Type size={16} /> : <ImageIcon size={16} />}
          </button>
        </div>
      </header>

      {/* Main 2-column stage */}
      <div className={`np-body ${mobileShowCover ? "mobile-show-cover" : ""}`}>
        <div className="np-left">
          <div className="np-meta">
            <div className="np-meta-badges">
              <span className="np-from">
                {currentRelease?.edition
                  ? `${currentRelease.edition} · ${currentRelease.title}`
                  : currentRelease
                    ? `From ${currentRelease.title}`
                    : "Soundical"}
              </span>
              {showAudioStats && (codecLabel || bitrateLabel) && (
                <span className="np-codec-pill">
                  {[codecLabel, bitrateLabel].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
            <h1 className="np-track-title">
              {playback.status === "playing" && (
                <span className="eq-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {track?.title ?? currentRelease?.title ?? "Нічого не грає"}
            </h1>
            <p className="np-artist">{track?.artist ?? currentRelease?.artist ?? ""}</p>
            <div className="np-rule" />
          </div>

          {tab === "now" && (
            <div className="np-lyrics-scroll">
              {!immersive && (
                <div className="np-lyrics-toolbar">
                  <span className="np-lyrics-source-badge">
                    {lyrics
                      ? `Джерело: ${lyrics.source}${lyrics.synced ? " · синхронний" : " · текст"}`
                      : "Джерела тексту"}
                  </span>
                  <button
                    className="np-toolbar-toggle"
                    onClick={() => setShowLyricsTools((v) => !v)}
                  >
                    {showLyricsTools ? "Сховати пошук" : "Інше джерело / .lrc"}
                  </button>
                </div>
              )}

              {!immersive && (showLyricsTools || (!lyrics?.synced && !lyrics?.raw_text)) && (
                <div className="np-lyrics-search-panel">
                  <div className="np-lyrics-inputs">
                    <input
                      type="text"
                      value={customArtist}
                      onChange={(e) => setCustomArtist(e.target.value)}
                      placeholder="Виконавець..."
                    />
                    <input
                      type="text"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder="Назва треку..."
                    />
                  </div>
                  <div className="np-lyrics-actions">
                    <select
                      className="np-source-select"
                      value={lyricsSource}
                      onChange={(e) => setLyricsSource(e.target.value as LyricsSource)}
                    >
                      <option value="auto">Авто (усі джерела)</option>
                      <option value="lrclib">LRCLIB (точний)</option>
                      <option value="lrclib_search">LRCLIB (пошук)</option>
                      <option value="netease">NetEase (LRC)</option>
                      <option value="lyrics_ovh">Lyrics.ovh</option>
                      {trackVideoId && <option value="ytmusic">YouTube Music</option>}
                    </select>
                    <button
                      className="np-action-btn"
                      onClick={() => void handleFetchOnline()}
                      disabled={busyLyrics || !track}
                    >
                      {busyLyrics ? "Пошук..." : "Знайти текст"}
                    </button>
                    <button className="np-action-btn" onClick={() => void handleLoadLocal()}>
                      Файл .lrc / .txt
                    </button>
                  </div>
                  {lyricsMsg && <span className="np-lyrics-msg">{lyricsMsg}</span>}
                </div>
              )}

              {lyrics?.synced && lyrics.lines.length > 0 ? (
                lyrics.lines.map((line, idx) => {
                  const active = idx === activeIdx;
                  return (
                    <button
                      key={`${line.time_ms}-${idx}`}
                      ref={active ? activeLineRef : null}
                      className={`np-lyric-line ${active ? "active" : ""}`}
                      onClick={() => onSeek(line.time_ms)}
                      title="Перемотати до цього рядка"
                    >
                      {line.text || "·"}
                    </button>
                  );
                })
              ) : lyrics?.raw_text ? (
                <pre className="np-lyrics-plain">{lyrics.raw_text}</pre>
              ) : null}
            </div>
          )}

          {tab === "tracks" && (
            <div className="np-list-scroll">
              {releaseTracks.map((tr, idx) => {
                const isCur = tr.id === track?.id;
                return (
                  <button
                    key={tr.id}
                    className={`np-track-row ${isCur ? "active" : ""}`}
                    onClick={() => onPlayTrackFromList(releaseTracks, idx)}
                  >
                    <span className="np-row-num">{tr.track_number ?? idx + 1}</span>
                    <span className="np-row-title">{tr.title}</span>
                    <span className="np-row-dur">{formatTime(tr.duration_ms)}</span>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "queue" && (
            <div className="np-list-scroll">
              {queue.length === 0 ? (
                <p className="np-lyrics-msg">Черга відтворення порожня</p>
              ) : (
                queue.map((tr, idx) => {
                  const isCur = idx === playback.queue_index && Boolean(track);
                  return (
                    <button
                      key={`${tr.id}-${idx}`}
                      className={`np-track-row ${isCur ? "active" : ""}`}
                      onClick={() => onPlayTrackFromList(queue, idx)}
                    >
                      <span className="np-row-num">{idx + 1}</span>
                      <span className="np-row-title">
                        {tr.title}
                        <small>{tr.artist ?? ""}</small>
                      </span>
                      <span className="np-row-dur">{formatTime(tr.duration_ms)}</span>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {tab === "similar" && (
            <div className="np-similar-grid">
              {similarReleases.map((rel) => (
                <button
                  key={rel.id}
                  className="np-similar-card"
                  onClick={() => onPlayRelease(rel.id)}
                >
                  <div className="np-similar-art">
                    <AlbumCover
                      coverPath={rel.cover_path}
                      title={rel.title}
                      artist={rel.artist}
                      compact
                    />
                  </div>
                  <strong>{rel.title}</strong>
                  <span>{rel.artist}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="np-right">
          <div className={`np-tilted-art ${straightCover || immersive ? "is-straight" : ""}`}>
            <AlbumCover
              coverPath={currentRelease?.cover_path}
              title={currentRelease?.title ?? "Soundical"}
              artist={currentRelease?.artist}
              tintHex={theme.spineBg}
            />
          </div>
        </div>
      </div>

      {/* Bottom full-width color-matched pill bar */}
      <footer className="np-dock">
        <button
          className="np-dock-icon"
          onClick={onClose}
          title="Згорнути екран відтворення"
          aria-label="Collapse now playing"
        >
          <ChevronDown size={19} strokeWidth={2} />
        </button>

        <div
          ref={progressRef}
          className="np-progress"
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekByClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!dragging.current) return;
            seekByClientX(e.clientX);
          }}
          onPointerUp={() => {
            dragging.current = false;
          }}
          onPointerCancel={() => {
            dragging.current = false;
          }}
        >
          <div className="np-progress-fill" style={{ width: `${progressPct}%` }} />
          <span className="np-progress-time left">{formatTime(playback.position_ms)}</span>
          <span className="np-progress-time right">{formatTime(playback.duration_ms)}</span>
        </div>

        <button
          className={`np-dock-icon np-hide-xs ${playback.shuffle ? "is-on" : ""}`}
          onClick={onToggleShuffle}
          title="Випадковий порядок"
        >
          <Shuffle size={17} strokeWidth={1.9} />
          {playback.shuffle && <i className="np-dot" />}
        </button>

        <div className="np-transport-white">
          <button onClick={onPrev} title="Попередній трек" aria-label="Previous">
            <SkipBack size={16} fill="currentColor" strokeWidth={0} />
          </button>
          <button onClick={onTogglePlay} title="Пуск / Пауза" aria-label="Play or Pause">
            {playback.status === "playing" ? (
              <Pause size={18} fill="currentColor" strokeWidth={0} />
            ) : (
              <Play size={18} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
            )}
          </button>
          <button onClick={onNext} title="Наступний трек" aria-label="Next">
            <SkipForward size={16} fill="currentColor" strokeWidth={0} />
          </button>
        </div>

        <button
          className={`np-dock-icon np-hide-xs ${repeatMode !== "off" ? "is-on" : ""}`}
          onClick={onCycleRepeat}
          title={`Повтор: ${repeatMode === "one" ? "один трек" : repeatMode === "all" ? "усі треки" : "вимкнено"}`}
        >
          {repeatMode === "one" ? (
            <Repeat1 size={17} strokeWidth={1.9} />
          ) : (
            <Repeat size={17} strokeWidth={1.9} />
          )}
          {repeatMode !== "off" && <i className="np-dot" />}
        </button>

        <button
          className={`np-dock-icon ${liked ? "is-liked" : ""}`}
          onClick={() => track && onToggleLike(track)}
          disabled={!track}
          title={liked ? "Прибрати з улюблених" : "Додати до улюблених"}
        >
          <Heart
            size={17}
            strokeWidth={1.9}
            fill={liked ? "#ff5c8a" : "none"}
            color={liked ? "#ff5c8a" : "currentColor"}
          />
        </button>

        <div className="np-vol-wrap np-hide-xs" onClick={(e) => e.stopPropagation()}>
          <button
            className="np-dock-icon np-vol-btn"
            onClick={() => setVolOpen((v) => !v)}
            title={`Гучність: ${Math.round(playback.volume * 100)}%`}
          >
            <span
              className="np-vol-fill"
              style={{ height: `${Math.min(100, Math.round(playback.volume * 100))}%` }}
            />
            <span className="np-vol-icon-inner">
              {playback.volume <= 0.01 ? (
                <VolumeX size={17} strokeWidth={2} />
              ) : (
                <Volume2 size={17} strokeWidth={2} />
              )}
            </span>
          </button>
          {volOpen && (
            <div className="volume-popover np-vol-popover">
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={playback.volume}
                onChange={(e) => onVolume(Number(e.target.value))}
                aria-label="Гучність"
              />
              <span>{Math.round(playback.volume * 100)}%</span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
