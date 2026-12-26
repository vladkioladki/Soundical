import { memo, useEffect, useMemo, useRef } from "react";
import { Disc3, MoreHorizontal, PanelLeft, Pause, Play, Radio } from "lucide-react";
import type { LibraryTab, Release, VinylSide } from "../types";
import type { EditionGroupInfo } from "./AlbumSpineShelf";
import { getFallbackTheme, useAlbumThemes } from "../utils/albumColor";
import { warmCoverCache } from "../api";
import { AlbumCover } from "./AlbumCover";

interface CoverFlowViewProps {
  releases: Release[];
  selectedId: string | null;
  activeTab: LibraryTab;
  tabs: { id: LibraryTab; label: string }[];
  counts: Record<LibraryTab, number>;
  isPlayingReleaseId: string | null;
  isPlaying: boolean;
  vinylEnabled: boolean;
  vinylSide: VinylSide;
  animationsEnabled: boolean;
  washIntensity: number;
  showStickers: boolean;
  showGenresAndEditions: boolean;
  editionsByReleaseId: Record<string, EditionGroupInfo>;
  playLabel: string;
  pauseLabel: string;
  onSelect: (id: string) => void;
  onSelectEdition: (groupKey: string, releaseId: string) => void;
  onPlayPauseRelease: (id: string) => void;
  onToggleVinyl: () => void;
  onOpenAlbumDetail: (id: string) => void;
  onTabSelect: (tab: LibraryTab) => void;
  onExitCoverFlow: () => void;
}

export const CoverFlowView = memo(function CoverFlowView({
  releases,
  selectedId,
  activeTab,
  tabs,
  counts,
  isPlayingReleaseId,
  isPlaying,
  vinylEnabled,
  vinylSide,
  animationsEnabled,
  washIntensity,
  showStickers,
  editionsByReleaseId,
  playLabel,
  pauseLabel,
  onSelect,
  onSelectEdition,
  onPlayPauseRelease,
  onToggleVinyl,
  onOpenAlbumDetail,
  onTabSelect,
  onExitCoverFlow,
}: CoverFlowViewProps) {
  const wheelAccum = useRef(0);
  const wheelRaf = useRef(0);
  const touchStartX = useRef<number | null>(null);

  const activeIndex = Math.max(
    0,
    releases.findIndex((r) => r.id === selectedId)
  );
  const visibleSlice = useMemo(
    () => releases.slice(Math.max(0, activeIndex - 5), Math.min(releases.length, activeIndex + 6)),
    [releases, activeIndex]
  );
  const themes = useAlbumThemes(visibleSlice);

  // Gently warm throttled Blob cache for neighboring covers
  useEffect(() => {
    const t = setTimeout(() => {
      const start = Math.max(0, activeIndex - 3);
      const end = Math.min(releases.length, activeIndex + 4);
      const paths: Array<string | null | undefined> = [];
      for (let i = start; i < end; i++) {
        paths.push(releases[i]?.cover_path);
      }
      warmCoverCache(paths, false);
    }, 120);
    return () => clearTimeout(t);
  }, [activeIndex, releases]);

  useEffect(() => {
    return () => {
      if (wheelRaf.current) cancelAnimationFrame(wheelRaf.current);
    };
  }, []);

  const activeRelease = releases[activeIndex] ?? null;
  const activeTheme = activeRelease
    ? themes[activeRelease.id] ?? getFallbackTheme(activeRelease)
    : null;

  const wash = activeTheme ? activeTheme.washRgb : [122, 28, 45];
  const washAlpha = Math.max(0, Math.min(1, washIntensity / 100));
  const isActivePlaying = Boolean(
    activeRelease && isPlayingReleaseId === activeRelease.id && isPlaying
  );

  const stepRelease = (delta: number) => {
    const nextIdx = Math.max(0, Math.min(releases.length - 1, activeIndex + delta));
    if (nextIdx !== activeIndex) onSelect(releases[nextIdx].id);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (releases.length <= 1) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;

    const isDiscreteNotch = e.deltaMode !== 0 || Math.abs(delta) >= 50;
    if (isDiscreteNotch) {
      wheelAccum.current = 0;
      if (wheelRaf.current) {
        cancelAnimationFrame(wheelRaf.current);
        wheelRaf.current = 0;
      }
      stepRelease(delta > 0 ? 1 : -1);
      return;
    }

    wheelAccum.current += delta;
    if (wheelRaf.current) return;
    wheelRaf.current = requestAnimationFrame(() => {
      wheelRaf.current = 0;
      const THRESH = 64;
      const rawSteps = Math.trunc(wheelAccum.current / THRESH);
      if (rawSteps !== 0) {
        const clamped = Math.max(-1, Math.min(1, rawSteps));
        wheelAccum.current -= clamped * THRESH;
        stepRelease(clamped);
      }
    });
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) > 36) stepRelease(dx < 0 ? 1 : -1);
  };

  return (
    <main
      className="coverflow-stage"
      style={{
        background: `radial-gradient(ellipse 95% 58% at 50% 0%, rgba(${wash[0]}, ${wash[1]}, ${wash[2]}, ${washAlpha.toFixed(
          2
        )}) 0%, rgba(${Math.round(wash[0] * 0.3)}, ${Math.round(wash[1] * 0.3)}, ${Math.round(
          wash[2] * 0.3
        )}, ${(washAlpha * 0.65).toFixed(2)}) 38%, var(--bg) 78%)`,
      }}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top centered floating pill bar */}
      <header className="coverflow-topbar">
        <nav className="coverflow-pills">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`cf-pill ${activeTab === t.id ? "active" : ""} ${
                t.id === "ytmusic" ? "is-ytm-tab" : ""
              }`}
              onClick={() => onTabSelect(t.id)}
            >
              {t.id === "ytmusic" && <Radio size={13} strokeWidth={2} />}
              <span>{t.label}</span>
              {t.id !== "ytmusic" && (
                <sup className="tab-count">{counts[t.id].toLocaleString()}</sup>
              )}
            </button>
          ))}
        </nav>

        <button
          className="circle-ghost-btn cf-exit-btn"
          onClick={onExitCoverFlow}
          title="Повернутися до полиці корінців"
          aria-label="Back to spine shelf"
        >
          <PanelLeft size={16} strokeWidth={1.8} />
        </button>
      </header>

      {/* 3D CSS perspective Cover Flow carousel with sliding spinning vinyl behind center sleeve */}
      <div className="coverflow-carousel">
        {releases.map((rel, idx) => {
          const offset = idx - activeIndex;
          const abs = Math.abs(offset);
          if (abs > 5) return null;

          const sign = offset < 0 ? -1 : 1;
          const isCenter = offset === 0;
          const th = themes[rel.id] ?? getFallbackTheme(rel);
          const showVinylOut =
            isCenter && vinylEnabled && isPlayingReleaseId === rel.id && isPlaying;

          const tx = isCenter ? 0 : sign * (228 + (abs - 1) * 96);
          const tz = isCenter ? 220 : 110 - abs * 28;
          const ry = isCenter ? 0 : sign * -44;
          const scale = isCenter ? 1 : Math.max(0.7, 0.85 - (abs - 1) * 0.04);
          // Zero transparency on covers — depth comes from shadow, subtle edge darkening & far-edge blur
          const edgeDarken = isCenter ? 0 : Math.min(0.62, 0.14 + (abs - 1) * 0.12);
          const edgeBlur = abs >= 3 ? (abs - 2) * 1.15 : 0;

          return (
            <div
              key={rel.id}
              className={`cf-item ${isCenter ? "is-center" : ""}`}
              style={{
                transform: `translate(-50%, -50%) translateX(${tx}px) translateZ(${tz}px) rotateY(${ry}deg) scale(${scale})`,
                zIndex: 30 - abs,
                opacity: 1,
                filter: edgeBlur > 0 ? `blur(${edgeBlur.toFixed(2)}px)` : undefined,
              }}
            >
              {/* Spinning vinyl record sliding behind the sleeve on play, retracting on pause */}
              {isCenter && vinylEnabled && (
                <div
                  className={`cf-vinyl-peek side-${vinylSide} ${showVinylOut ? "is-out" : ""}`}
                  aria-hidden="true"
                >
                  <div
                    className={`cf-vinyl-disc ${showVinylOut && animationsEnabled ? "is-spinning" : ""}`}
                  >
                    <img
                      src="/assets/vinyl-record.jpg"
                      alt=""
                      className="cf-vinyl-grooves"
                      draggable={false}
                    />
                    <div className="cf-vinyl-label">
                      <AlbumCover
                        coverPath={rel.cover_path}
                        title={rel.title}
                        tintHex={th.spineBg}
                        compact
                      />
                    </div>
                    <span className="cf-vinyl-hole" />
                  </div>
                </div>
              )}

              {/* Unobstructed album cover artwork — no button covering the center! */}
              <div
                className="cf-cover-frame"
                role="button"
                tabIndex={0}
                aria-label={`${rel.title} — ${rel.artist}`}
                onClick={() => {
                  if (isCenter) onPlayPauseRelease(rel.id);
                  else onSelect(rel.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (isCenter) onPlayPauseRelease(rel.id);
                    else onSelect(rel.id);
                  }
                }}
              >
                <AlbumCover
                  coverPath={rel.cover_path}
                  title={rel.title}
                  artist={rel.artist}
                  tintHex={th.spineBg}
                />
                {!isCenter && (
                  <div
                    className="cf-side-shade"
                    style={{
                      background: `rgba(0, 0, 0, ${edgeDarken.toFixed(2)})`,
                    }}
                  />
                )}
                {isCenter && showStickers && rel.stickers.length > 0 && (
                  <div className="hero-stickers-row">
                    {rel.stickers.slice(0, 2).map((stk) => (
                      <span
                        key={stk.sticker_id}
                        className={`cover-sticker sticker-${stk.style ?? "pill"}`}
                        style={{ background: stk.color_hex }}
                      >
                        {stk.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Subtle mirror reflection */}
              <div className="cf-reflection" aria-hidden="true">
                <AlbumCover
                  coverPath={rel.cover_path}
                  title={rel.title}
                  artist={rel.artist}
                  tintHex={th.spineBg}
                  compact
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Caption + relocated Play/Pause action bar cleanly BELOW the cover */}
      {activeRelease && (
        <div className="coverflow-caption">
          <h2>{editionsByReleaseId[activeRelease.id]?.groupName ?? activeRelease.title}</h2>
          <p>
            {activeRelease.artist}
            {activeRelease.edition === "YT Music" ? " · YT Music" : ""}
            {activeRelease.year ? ` · ${activeRelease.year}` : ""}
          </p>
          {editionsByReleaseId[activeRelease.id] &&
            editionsByReleaseId[activeRelease.id].items.length > 1 && (
              <div className="edition-switcher-row" style={{ justifyContent: "center" }}>
                {editionsByReleaseId[activeRelease.id].items.map((ed) => (
                  <button
                    key={ed.release.id}
                    className={`edition-pill-btn ${
                      ed.release.id === activeRelease.id ? "is-active" : ""
                    }`}
                    onClick={() =>
                      onSelectEdition(
                        editionsByReleaseId[activeRelease.id].groupKey,
                        ed.release.id
                      )
                    }
                  >
                    {ed.label}
                  </button>
                ))}
              </div>
            )}
          <div className="cf-action-bar">
            <button
              className="cf-action-play pill-white-btn"
              onClick={() => onPlayPauseRelease(activeRelease.id)}
              title={isActivePlaying ? pauseLabel : playLabel}
            >
              {isActivePlaying ? (
                <>
                  <Pause size={15} fill="currentColor" strokeWidth={0} />
                  <span>{pauseLabel}</span>
                </>
              ) : (
                <>
                  <Play size={15} fill="currentColor" strokeWidth={0} />
                  <span>{playLabel}</span>
                </>
              )}
            </button>
            <button
              className={`circle-ghost-btn cf-vinyl-toggle ${vinylEnabled ? "is-on" : ""}`}
              onClick={onToggleVinyl}
              title={
                vinylEnabled
                  ? `Вініл увімкнено (${vinylSide === "right" ? "праворуч" : "ліворуч"})`
                  : "Показати вініл під час гри"
              }
              aria-label="Toggle vinyl animation"
            >
              <Disc3 size={16} strokeWidth={1.9} />
            </button>
            <button
              className="circle-ghost-btn"
              onClick={() => onOpenAlbumDetail(activeRelease.id)}
              title="Деталі, лейбл, стікери та трекліст"
              aria-label="Album details"
            >
              <MoreHorizontal size={16} strokeWidth={2} />
            </button>
          </div>
        </div>
      )}
    </main>
  );
});
