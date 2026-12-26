import { memo, useRef, useState } from "react";
import {
  ChevronDown,
  Heart,
  ListMusic,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTime } from "../api";
import type { PlaybackState, Release, RepeatMode, Track } from "../types";
import { AlbumCover } from "./AlbumCover";

interface FloatingPlayerDockProps {
  playback: PlaybackState;
  activeRelease: Release | null;
  showBackButton?: boolean;
  onBack?: () => void;
  onOpenNowPlaying: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ms: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: (track: Track) => void;
  onVolume: (v: number) => void;
  onToggleQueue: () => void;
  fxActive?: boolean;
  onOpenFx?: () => void;
}

export const FloatingPlayerDock = memo(function FloatingPlayerDock({
  playback,
  activeRelease,
  showBackButton = false,
  onBack,
  onOpenNowPlaying,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onVolume,
  onToggleQueue,
  fxActive = false,
  onOpenFx,
}: FloatingPlayerDockProps) {
  const [volOpen, setVolOpen] = useState(false);
  const progRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const track = playback.current_track;
  const repeatMode = (playback.repeat_mode ?? "off") as RepeatMode;
  const liked = (track?.rating ?? 0) >= 4;
  const progressPct =
    playback.duration_ms > 0
      ? Math.max(0, Math.min(100, (playback.position_ms / playback.duration_ms) * 100))
      : 0;

  const seekAt = (clientX: number) => {
    const el = progRef.current;
    if (!el || playback.duration_ms <= 0) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(Math.round(frac * playback.duration_ms));
  };

  return (
    <div className="floating-dock-wrap" onClick={() => volOpen && setVolOpen(false)}>
      <div className="floating-dock">
        {showBackButton && onBack && (
          <button
            className="dock-pill dock-icon-btn"
            onClick={onBack}
            title="Повернутися до полиці"
            aria-label="Back to shelf"
          >
            <ChevronDown size={17} strokeWidth={2} />
          </button>
        )}

        {/* Track info pill */}
        <div className="dock-pill dock-track-pill">
          <button
            className="dock-track-main"
            onClick={onOpenNowPlaying}
            title="Відкрити екран Now Playing і тексти пісень"
          >
            <span className="dock-thumb">
              <AlbumCover
                coverPath={activeRelease?.cover_path}
                title={activeRelease?.title ?? "S"}
                artist={activeRelease?.artist}
                compact
              />
            </span>
            <span className="dock-track-text">
              <strong className="truncate">
                {track ? track.title : activeRelease ? activeRelease.title : "Soundical"}
              </strong>
              <span className="truncate">
                {track
                  ? track.artist ?? activeRelease?.artist ?? ""
                  : activeRelease
                    ? activeRelease.artist
                    : "Готово до відтворення"}
              </span>
            </span>
          </button>

          <button
            className={`dock-heart-btn ${liked ? "is-liked" : ""}`}
            onClick={() => track && onToggleLike(track)}
            disabled={!track}
            title={liked ? "Прибрати з улюблених" : "В улюблені"}
            aria-label="Favorite track"
          >
            <Heart
              size={14}
              strokeWidth={2}
              fill={liked ? "#ff5c8a" : "none"}
              color={liked ? "#ff5c8a" : "currentColor"}
            />
          </button>
        </div>

        {/* Segmented block progress pill */}
        <div
          ref={progRef}
          className="dock-pill dock-progress-pill"
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seekAt(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!dragging.current) return;
            seekAt(e.clientX);
          }}
          onPointerUp={() => {
            dragging.current = false;
          }}
          onPointerCancel={() => {
            dragging.current = false;
          }}
          title="Перетягніть для перемотування"
        >
          <div className="dock-progress-fill" style={{ width: `${progressPct}%` }} />
          <span className="dock-time left">{formatTime(playback.position_ms)}</span>
          <span className="dock-time right">{formatTime(playback.duration_ms)}</span>
        </div>

        {/* Shuffle */}
        <button
          className={`dock-pill dock-icon-btn ${playback.shuffle ? "is-on" : ""}`}
          onClick={onToggleShuffle}
          title="Випадковий порядок"
          aria-label="Shuffle"
        >
          <Shuffle size={15} strokeWidth={1.85} />
          {playback.shuffle && <i className="dock-dot" />}
        </button>

        {/* Transport capsule */}
        <div className="dock-pill dock-transport-pill">
          <button onClick={onPrev} title="Попередній трек" aria-label="Previous">
            <SkipBack size={15} fill="currentColor" strokeWidth={0} />
          </button>
          <button
            className="dock-play-toggle"
            onClick={onTogglePlay}
            title={playback.status === "playing" ? "Пауза (Space)" : "Відтворити (Space)"}
            aria-label={playback.status === "playing" ? "Pause" : "Play"}
          >
            {playback.status === "playing" ? (
              <Pause size={16} fill="currentColor" strokeWidth={0} />
            ) : (
              <Play size={16} fill="currentColor" strokeWidth={0} style={{ marginLeft: 1 }} />
            )}
          </button>
          <button onClick={onNext} title="Наступний трек" aria-label="Next">
            <SkipForward size={15} fill="currentColor" strokeWidth={0} />
          </button>
        </div>

        {/* Repeat */}
        <button
          className={`dock-pill dock-icon-btn ${repeatMode !== "off" ? "is-on" : ""}`}
          onClick={onCycleRepeat}
          title={`Повтор: ${repeatMode === "one" ? "один трек" : repeatMode === "all" ? "усі" : "вимкнено"}`}
          aria-label="Repeat"
        >
          {repeatMode === "one" ? (
            <Repeat1 size={15} strokeWidth={1.85} />
          ) : (
            <Repeat size={15} strokeWidth={1.85} />
          )}
          {repeatMode !== "off" && <i className="dock-dot" />}
        </button>

        {/* Volume */}
        <div className="dock-vol-wrap" onClick={(e) => e.stopPropagation()}>
          <button
            className="dock-pill dock-icon-btn"
            onClick={() => setVolOpen((v) => !v)}
            title={`Гучність: ${Math.round(playback.volume * 100)}%`}
            aria-label="Volume"
          >
            {playback.volume <= 0.01 ? (
              <VolumeX size={15} strokeWidth={1.9} />
            ) : (
              <Volume2 size={15} strokeWidth={1.9} />
            )}
          </button>
          {volOpen && (
            <div className="volume-popover">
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

        {/* Sound FX (EQ / Varispeed / Reverb) */}
        {onOpenFx && (
          <button
            className={`dock-pill dock-icon-btn ${fxActive ? "is-on" : ""}`}
            onClick={onOpenFx}
            title="Звукові ефекти: Еквалайзер, Varispeed, Реверб"
            aria-label="Sound FX"
          >
            <SlidersHorizontal size={15} strokeWidth={1.85} />
            {fxActive && <i className="dock-dot" />}
          </button>
        )}

        {/* Queue drawer */}
        <button
          className="dock-pill dock-icon-btn"
          onClick={onToggleQueue}
          title="Черга відтворення"
          aria-label="Queue"
        >
          <ListMusic size={15} strokeWidth={1.85} />
        </button>
      </div>
    </div>
  );
});
