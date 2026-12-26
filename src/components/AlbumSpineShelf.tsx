import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Disc3, FolderOpen, ListMusic, MoreHorizontal, Pause, Play } from "lucide-react";
import { useResolvedImage, warmCoverCache } from "../api";
import type {
  CatalogIndexMode,
  CustomExtras,
  Release,
  ShelfEntry,
  SortMode,
  SpineStyle,
  TimelineMode,
} from "../types";
import { getFallbackTheme, useAlbumThemes } from "../utils/albumColor";
import { AlbumCover } from "./AlbumCover";

export interface EditionGroupInfo {
  groupKey: string;
  groupName: string;
  items: { release: Release; label: string }[];
}

interface AlbumSpineShelfProps {
  entries: ShelfEntry[];
  selectedEntryId: string | null;
  sortMode: SortMode;
  isPlayingReleaseId: string | null;
  isPlaying: boolean;
  spineStyle: SpineStyle;
  spineWidth: number;
  showSpineThumbnails: boolean;
  showStickers: boolean;
  showCatalogBadges: boolean;
  showGenresAndEditions: boolean;
  showTrackCount: boolean;
  catalogIndexMode: CatalogIndexMode;
  timelineMode?: TimelineMode;
  catalogIndexHideDelaySec: number;
  showTimelineScrubber: boolean;
  editionsByReleaseId: Record<string, EditionGroupInfo>;
  onSelectEntry: (entryId: string) => void;
  onSelectEdition: (groupKey: string, releaseId: string) => void;
  onPlayPauseRelease: (releaseId: string) => void;
  onPlayPlaylist: (shelfId: string) => void;
  onOpenPlaylist: (shelfId: string) => void;
  onOpenAlbumDetail: (releaseId: string) => void;
}

const MAX_TIMELINE_SLOTS = 72;
const SPINE_GAP = 5;

interface TimelineBar {
  key: string;
  height: number;
  count: number;
  isEmpty: boolean;
  isActive: boolean;
  targetEntryIndex: number;
  title: string;
}

function parseCustomSpine(extrasJson: string | null): string | null {
  if (!extrasJson) return null;
  try {
    const parsed = JSON.parse(extrasJson) as CustomExtras;
    return parsed.spine ?? null;
  } catch {
    return null;
  }
}

function CustomSpineImage({ path, title }: { path: string; title: string }) {
  const src = useResolvedImage(path);
  if (!src) return null;
  return <img className="spine-custom-art" src={src} alt={title} draggable={false} />;
}

function PlaylistMosaic({ releases, title }: { releases: Release[]; title: string }) {
  if (releases.length < 2) {
    return (
      <AlbumCover
        coverPath={releases[0]?.cover_path}
        title={title}
        artist={`${releases.length} album`}
      />
    );
  }
  const tiles = releases.slice(0, 4);
  return (
    <div className="playlist-mosaic">
      {tiles.map((r) => (
        <div key={r.id} className="playlist-mosaic-tile">
          <AlbumCover coverPath={r.cover_path} title={r.title} compact />
        </div>
      ))}
    </div>
  );
}

export const AlbumSpineShelf = memo(function AlbumSpineShelf({
  entries,
  selectedEntryId,
  sortMode: _sortMode,
  isPlayingReleaseId,
  isPlaying,
  spineStyle,
  spineWidth,
  showSpineThumbnails,
  showStickers,
  showCatalogBadges,
  showTrackCount,
  catalogIndexMode,
  timelineMode = "years",
  catalogIndexHideDelaySec,
  showTimelineScrubber,
  editionsByReleaseId,
  onSelectEntry,
  onSelectEdition,
  onPlayPauseRelease,
  onPlayPlaylist,
  onOpenPlaylist,
  onOpenAlbumDetail,
}: AlbumSpineShelfProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const wheelAccum = useRef(0);
  const wheelRaf = useRef(0);
  const lastStepAt = useRef(0);
  const fastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = useRef(false);
  const touchStartX = useRef<number | null>(null);
  const [maxSide, setMaxSide] = useState(5);
  const [indexVisible, setIndexVisible] = useState(true);
  const [isFastScrolling, setIsFastScrolling] = useState(false);

  const activeIndex = Math.max(
    0,
    entries.findIndex((e) => e.id === selectedEntryId)
  );

  useEffect(() => {
    return () => {
      if (wheelRaf.current) cancelAnimationFrame(wheelRaf.current);
      if (fastTimer.current) clearTimeout(fastTimer.current);
    };
  }, []);

  const activeEntry = entries[activeIndex] ?? null;

  // Balanced rack windowing: compute visible slice FIRST so color extraction only runs for visible spines!
  const { leftEntries, rightEntries } = useMemo(() => {
    if (entries.length === 0) return { leftEntries: [] as ShelfEntry[], rightEntries: [] as ShelfEntry[] };
    const totalSideSlots = Math.min(maxSide * 2, Math.max(0, entries.length - 1));
    let leftStart = Math.max(0, activeIndex - maxSide);
    let rightEnd = Math.min(entries.length, activeIndex + maxSide + 1);
    let leftCount = activeIndex - leftStart;
    let rightCount = Math.max(0, rightEnd - activeIndex - 1);

    if (leftCount + rightCount < totalSideSlots) {
      const deficit = totalSideSlots - (leftCount + rightCount);
      const takeLeft = Math.min(deficit, leftStart);
      leftStart -= takeLeft;
      leftCount += takeLeft;
      const rem = deficit - takeLeft;
      if (rem > 0) {
        rightEnd = Math.min(entries.length, rightEnd + rem);
      }
    }
    return {
      leftEntries: entries.slice(leftStart, activeIndex),
      rightEntries: entries.slice(activeIndex + 1, rightEnd),
    };
  }, [entries, activeIndex, maxSide]);

  const visibleTargets = useMemo<Release[]>(() => {
    const windowEntries = activeEntry
      ? [...leftEntries, activeEntry, ...rightEntries]
      : [...leftEntries, ...rightEntries];
    return windowEntries.map((entry) =>
      entry.kind === "album"
        ? entry.release
        : entry.releases[0] ?? {
            id: entry.id,
            title: entry.title,
            artist: entry.subtitle,
            edition: null,
            year: null,
            media_type: "cd",
            parent_boxset_id: null,
            shelf_id: null,
            sort_order: 0,
            custom_extras_json: null,
            cover_path: null,
            rating: 0,
            track_count: 0,
            total_duration_ms: 0,
            stickers: [],
          }
    );
  }, [leftEntries, activeEntry, rightEntries]);

  const rawThemes = useAlbumThemes(visibleTargets);
  const getEntryTheme = (entry: ShelfEntry) => {
    const keyId = entry.kind === "album" ? entry.release.id : entry.releases[0]?.id ?? entry.id;
    return (
      rawThemes[keyId] ??
      getFallbackTheme({ id: entry.id, title: entry.title, artist: entry.subtitle })
    );
  };

  // Auto-hide timer for catalog index pill (04 / 07)
  useEffect(() => {
    if (catalogIndexMode === "off") {
      setIndexVisible(false);
      return;
    }
    setIndexVisible(true);
    if (catalogIndexMode === "auto_hide") {
      const ms = Math.max(0.5, catalogIndexHideDelaySec) * 1000;
      const t = setTimeout(() => setIndexVisible(false), ms);
      return () => clearTimeout(t);
    }
  }, [activeIndex, catalogIndexMode, catalogIndexHideDelaySec]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const cardW = Math.min(316, Math.max(210, width * 0.24));
      // Always render at least 4 spines per side so even narrow phone screens show a continuous
      // horizon shelf extending smoothly past both left and right edges.
      const side = Math.max(4, Math.floor((width - cardW - 24) / (spineWidth + SPINE_GAP) / 2) + 1);
      setMaxSide(Math.min(8, side));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [spineWidth]);

  // Memoize real-data timeline bars so unrelated re-renders cost 0 CPU
  const { timelineBars, axisLabels } = useMemo(() => {
    const bars: TimelineBar[] = [];
    const labels: { key: string; label: string; pct: number; isFirst: boolean; isLast: boolean }[] = [];
    if (!activeEntry || timelineMode === "off") return { timelineBars: bars, axisLabels: labels };

    const realYears = entries
      .filter((e): e is Extract<ShelfEntry, { kind: "album" }> => e.kind === "album" && e.release.year != null)
      .map((e) => e.release.year as number);
    const useYearTimeline =
      timelineMode === "years" && realYears.length >= 2 && Math.max(...realYears) > Math.min(...realYears);

    if (useYearTimeline) {
      const minYear = Math.min(...realYears);
      const maxYear = Math.max(...realYears);
      const yearSpan = maxYear - minYear;
      const slotCount = Math.min(MAX_TIMELINE_SLOTS, yearSpan + 1);
      const bucketOfYear = (year: number) =>
        slotCount === yearSpan + 1
          ? year - minYear
          : Math.min(slotCount - 1, Math.floor(((year - minYear) / (yearSpan + 1)) * slotCount));

      const buckets: number[][] = Array.from({ length: slotCount }, () => []);
      entries.forEach((ent, idx) => {
        if (ent.kind === "album" && ent.release.year != null) {
          buckets[bucketOfYear(ent.release.year)].push(idx);
        }
      });

      const maxCount = Math.max(1, ...buckets.map((b) => b.length));
      const activeBucket =
        activeEntry.kind === "album" && activeEntry.release.year != null
          ? bucketOfYear(activeEntry.release.year)
          : -1;

      buckets.forEach((indices, i) => {
        const yearStart =
          slotCount === yearSpan + 1
            ? minYear + i
            : Math.round(minYear + (i / Math.max(1, slotCount - 1)) * yearSpan);
        const count = indices.length;
        const isActive = i === activeBucket;
        const h = count === 0 ? 3 : maxCount === 1 ? 20 : Math.round(11 + (count / maxCount) * 16);

        let nearestIdx = indices[0] ?? 0;
        if (count === 0) {
          let bestDist = Infinity;
          entries.forEach((ent, eIdx) => {
            if (ent.kind === "album" && ent.release.year != null) {
              const d = Math.abs(ent.release.year - yearStart);
              if (d < bestDist) {
                bestDist = d;
                nearestIdx = eIdx;
              }
            }
          });
        }

        bars.push({
          key: `yr-${i}`,
          height: isActive && count > 0 ? Math.max(h, 24) : h,
          count,
          isEmpty: count === 0,
          isActive,
          targetEntryIndex: nearestIdx,
          title: count > 0 ? `${yearStart}: ${count} ${count === 1 ? "альбом" : "альбоми"}` : `${yearStart}`,
        });
      });

      const labelCount = Math.min(7, slotCount);
      for (let i = 0; i < labelCount; i++) {
        const t = labelCount === 1 ? 0.5 : i / (labelCount - 1);
        const yr = Math.round(minYear + t * yearSpan);
        labels.push({
          key: `axis-${i}-${yr}`,
          label: String(yr),
          pct: t * 100,
          isFirst: i === 0 && labelCount > 1,
          isLast: i === labelCount - 1 && labelCount > 1,
        });
      }
    } else {
      const counts = entries.map((ent) =>
        ent.kind === "album" ? Math.max(1, ent.release.track_count) : Math.max(1, ent.releases.length)
      );
      const maxCount = Math.max(1, ...counts);

      entries.forEach((ent, idx) => {
        const isActive = idx === activeIndex;
        const h = Math.round(10 + (counts[idx] / maxCount) * 16);
        bars.push({
          key: ent.id,
          height: isActive ? Math.max(h, 24) : h,
          count: counts[idx],
          isEmpty: false,
          isActive,
          targetEntryIndex: idx,
          title: `${ent.title}${ent.year ? ` (${ent.year})` : ""}`,
        });
      });

      const labelCount = Math.min(8, entries.length);
      for (let i = 0; i < labelCount; i++) {
        const t = labelCount === 1 ? 0.5 : i / (labelCount - 1);
        const rIdx = Math.round(t * (entries.length - 1));
        const ent = entries[rIdx];
        const label =
          timelineMode === "years"
            ? ent.kind === "playlist"
              ? "MIX"
              : ent.year
                ? String(ent.year)
                : "—"
            : timelineMode === "index"
              ? String(rIdx + 1)
              : (ent.title.trim()[0] ?? "#").toUpperCase();
        labels.push({
          key: `${i}-${ent.id}`,
          label,
          pct: t * 100,
          isFirst: i === 0 && labelCount > 1,
          isLast: i === labelCount - 1 && labelCount > 1,
        });
      }
    }

    return { timelineBars: bars, axisLabels: labels };
  }, [entries, activeEntry, activeIndex, timelineMode]);

  if (!activeEntry) {
    return null;
  }

  const activeTheme = getEntryTheme(activeEntry);

  const scrubToClientX = (clientX: number) => {
    const el = timelineRef.current;
    if (!el || timelineBars.length === 0) return;
    const rect = el.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const barIdx = Math.round(t * (timelineBars.length - 1));
    const targetIdx = timelineBars[barIdx]?.targetEntryIndex ?? 0;
    const target = entries[targetIdx];
    if (target && target.id !== activeEntry.id) {
      onSelectEntry(target.id);
    }
  };

  const stepEntry = (delta: number) => {
    const nextIdx = Math.max(0, Math.min(entries.length - 1, activeIndex + delta));
    if (nextIdx !== activeIndex) {
      const now = performance.now();
      if (now - lastStepAt.current < 140) {
        setIsFastScrolling(true);
      }
      lastStepAt.current = now;
      if (fastTimer.current) clearTimeout(fastTimer.current);
      fastTimer.current = setTimeout(() => setIsFastScrolling(false), 180);
      onSelectEntry(entries[nextIdx].id);
    }
  };

  // Normalized wheel handler: discrete mouse wheel notches (Windows 100/120px) step strictly 1 album,
  // while smooth trackpad gestures accumulate cleanly without skipping.
  const handleWheel = (e: React.WheelEvent) => {
    if (entries.length <= 1) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;

    const isDiscreteNotch = e.deltaMode !== 0 || Math.abs(delta) >= 50;
    if (isDiscreteNotch) {
      wheelAccum.current = 0;
      if (wheelRaf.current) {
        cancelAnimationFrame(wheelRaf.current);
        wheelRaf.current = 0;
      }
      stepEntry(delta > 0 ? 1 : -1);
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
        stepEntry(clamped);
      }
    });
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartX.current === null || entries.length <= 1) return;
    const curX = e.touches[0]?.clientX ?? touchStartX.current;
    const dx = curX - touchStartX.current;
    const STEP_PX = 46;
    if (Math.abs(dx) >= STEP_PX) {
      const steps = Math.trunc(dx / STEP_PX);
      touchStartX.current += steps * STEP_PX;
      stepEntry(steps < 0 ? 1 : -1);
    }
  };

  const handleTouchEnd = () => {
    touchStartX.current = null;
  };

  const hasMoreLeft = activeIndex > leftEntries.length;
  const hasMoreRight = activeIndex + 1 + rightEntries.length < entries.length;

  // Gently warm throttled Blob cache for neighboring covers (never floods WebKitGTK IPC)
  useEffect(() => {
    const t = setTimeout(() => {
      const start = Math.max(0, activeIndex - 4);
      const end = Math.min(entries.length, activeIndex + 5);
      const thumbPaths: Array<string | null | undefined> = [];
      for (let i = start; i < end; i++) {
        const ent = entries[i];
        thumbPaths.push(
          ent?.kind === "album" ? ent.release.cover_path : ent?.releases[0]?.cover_path
        );
      }
      warmCoverCache(thumbPaths, true);
      const heroPaths: Array<string | null | undefined> = [];
      for (let i = Math.max(0, activeIndex - 1); i <= Math.min(entries.length - 1, activeIndex + 1); i++) {
        const ent = entries[i];
        heroPaths.push(
          ent?.kind === "album" ? ent.release.cover_path : ent?.releases[0]?.cover_path
        );
      }
      warmCoverCache(heroPaths, false);
    }, 120);
    return () => clearTimeout(t);
  }, [activeIndex, entries]);

  const renderSpine = (
    entry: ShelfEntry,
    side: "left" | "right",
    distFromCenter: number,
    sideCount: number,
    hasMore: boolean
  ) => {
    const th = getEntryTheme(entry);
    const customSpine =
      entry.kind === "album" ? parseCustomSpine(entry.release.custom_extras_json) : null;
    const isPlaylist = entry.kind === "playlist";
    const bgStyle =
      spineStyle === "minimal"
        ? "var(--surface-elev)"
        : spineStyle === "matte"
          ? th.cardBg
          : th.spineBg;
    const textColor =
      spineStyle === "minimal" ? "var(--text)" : spineStyle === "matte" ? "#f5f5f7" : th.spineText;
    const subColor =
      spineStyle === "minimal"
        ? "var(--muted)"
        : spineStyle === "matte"
          ? "rgba(245,245,247,0.68)"
          : th.spineSubText;
    const leadCover =
      entry.kind === "album" ? entry.release.cover_path : entry.releases[0]?.cover_path;
    const hasStickers = entry.kind === "album" && showStickers && entry.release.stickers.length > 0;

    // Continuous Horizon / POV perspective: spines angle gently along the viewer's gaze
    // as they recede toward the left/right horizon of one long physical shelf.
    const t = Math.min(1, distFromCenter / Math.max(1, sideCount));
    const povAngle = (side === "left" ? 1 : -1) * (t * 17);
    const povZ = -(t * t) * 48;
    const povScale = 1 - t * 0.055;
    const povBright = 1 - t * (hasMore ? 0.2 : 0.1);
    const povOpacity = hasMore && distFromCenter === sideCount ? 0.78 : 1 - t * 0.08;

    return (
      <button
        key={entry.id}
        className={`album-spine ${isPlaylist ? "is-playlist-spine" : ""} ${
          customSpine ? "has-custom-spine" : ""
        }`}
        style={{
          width: spineWidth,
          background: bgStyle,
          color: textColor,
          transform: `translateZ(${povZ.toFixed(1)}px) rotateY(${povAngle.toFixed(1)}deg) scale(${povScale.toFixed(3)})`,
          filter: `brightness(${povBright.toFixed(3)})`,
          opacity: povOpacity,
        }}
        onClick={() => onSelectEntry(entry.id)}
        title={`${entry.title} — ${entry.subtitle}${entry.year ? ` (${entry.year})` : ""}`}
      >
        {customSpine ? (
          <CustomSpineImage path={customSpine} title={entry.title} />
        ) : (
          <>
            {hasStickers && (
              <span
                className="spine-sticker-pip"
                style={{ background: entry.release.stickers[0].color_hex }}
                aria-hidden="true"
              />
            )}
            <span className="spine-label">
              {isPlaylist && <span className="spine-kind-tag">PLAYLIST</span>}
              <strong className="spine-title">{entry.title}</strong>
              <span className="spine-artist" style={{ color: subColor }}>
                {entry.subtitle}
              </span>
            </span>
            {showSpineThumbnails && (
              <span className="spine-thumb">
                <AlbumCover
                  coverPath={leadCover}
                  title={entry.title}
                  artist={entry.subtitle}
                  tintHex={th.cardBg}
                  compact
                />
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  const isCenterAlbumPlaying =
    activeEntry.kind === "album" && isPlayingReleaseId === activeEntry.release.id && isPlaying;
  const catalogStr = `${String(activeIndex + 1).padStart(2, "0")} / ${String(entries.length).padStart(2, "0")}`;
  const showIndexPill = showCatalogBadges && catalogIndexMode !== "off";

  return (
    <section
      className="spine-stage"
      ref={wrapRef}
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      <div className={`spine-rack-row ${isFastScrolling ? "is-fast-scrolling" : ""}`}>
        {leftEntries.map((entry, idx) =>
          renderSpine(entry, "left", leftEntries.length - idx, leftEntries.length, hasMoreLeft)
        )}

        {activeEntry.kind === "album" ? (
          <article
            className="spine-hero-card"
            style={{ background: activeTheme.cardBg }}
            onDoubleClick={() => onPlayPauseRelease(activeEntry.release.id)}
          >
            <div className="hero-card-art">
              <AlbumCover
                coverPath={activeEntry.release.cover_path}
                title={activeEntry.release.title}
                artist={activeEntry.release.artist}
                tintHex={activeTheme.spineBg}
              />

              {showIndexPill && (
                <div
                  className={`hero-catalog-pill ${indexVisible ? "" : "is-hidden"}`}
                  aria-label="Номер у колекції"
                >
                  <span>{catalogStr}</span>
                </div>
              )}

              {showStickers && activeEntry.release.stickers.length > 0 && (
                <div className="hero-stickers-row">
                  {activeEntry.release.stickers.slice(0, 3).map((stk) => (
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

            <div className="hero-card-meta">
              <h2 className="hero-card-title">
                {editionsByReleaseId[activeEntry.release.id]?.groupName ?? activeEntry.release.title}
              </h2>
              <p className="hero-card-sub">
                <span>{activeEntry.release.artist}</span>
                {activeEntry.release.year && (
                  <span className="hero-card-year">{activeEntry.release.year}</span>
                )}
              </p>
              {editionsByReleaseId[activeEntry.release.id] &&
                editionsByReleaseId[activeEntry.release.id].items.length > 1 && (
                  <div className="edition-switcher-row">
                    {editionsByReleaseId[activeEntry.release.id].items.map((ed) => (
                      <button
                        key={ed.release.id}
                        className={`edition-pill-btn ${
                          ed.release.id === activeEntry.release.id ? "is-active" : ""
                        }`}
                        onClick={() =>
                          onSelectEdition(
                            editionsByReleaseId[activeEntry.release.id].groupKey,
                            ed.release.id
                          )
                        }
                        title={ed.release.title}
                      >
                        {ed.label}
                      </button>
                    ))}
                  </div>
                )}
              {((activeEntry.release.edition === "YT Music") || showTrackCount) && (
                <div className="hero-edition-row">
                  {activeEntry.release.edition === "YT Music" && (
                    <span className="hero-badge">YT Music</span>
                  )}
                  {showTrackCount && (
                    <span className="hero-badge is-subtle hero-badge-icon">
                      <ListMusic size={11} strokeWidth={2} />
                      <span>{activeEntry.release.track_count}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="hero-card-actions">
              <button
                className="hero-play-btn"
                style={{ color: activeTheme.cardBg }}
                onClick={() => onPlayPauseRelease(activeEntry.release.id)}
                title={isCenterAlbumPlaying ? "Пауза" : "Відтворити альбом"}
                aria-label={isCenterAlbumPlaying ? "Pause album" : "Play album"}
              >
                {isCenterAlbumPlaying ? (
                  <Pause size={18} fill="currentColor" strokeWidth={0} />
                ) : (
                  <Play size={18} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
                )}
              </button>
              <button
                className="hero-more-btn"
                onClick={() => onOpenAlbumDetail(activeEntry.release.id)}
                title="Трекліст, лейбл, стікери та редактор обкладинок"
                aria-label="Album details"
              >
                <MoreHorizontal size={17} strokeWidth={2} />
              </button>
            </div>
          </article>
        ) : (
          <article
            className="spine-hero-card is-playlist-card"
            style={{ background: activeTheme.cardBg }}
            onDoubleClick={() => onPlayPlaylist(activeEntry.shelf.id)}
          >
            <div className="hero-card-art">
              <PlaylistMosaic releases={activeEntry.releases} title={activeEntry.title} />
              <div className="hero-catalog-pill">
                <Disc3 size={10} strokeWidth={2.2} />
                <span>PLAYLIST</span>
              </div>
            </div>

            <div className="hero-card-meta">
              <h2 className="hero-card-title">{activeEntry.title}</h2>
              <p className="hero-card-sub">
                <span>
                  {activeEntry.releases.length}{" "}
                  {activeEntry.releases.length === 1 ? "album" : "albums"}
                </span>
                <span className="hero-card-year">{activeEntry.subtitle}</span>
              </p>
              {showCatalogBadges && (
                <div className="hero-edition-row">
                  <span className="hero-badge">COLLECTION</span>
                </div>
              )}
            </div>

            <div className="hero-card-actions">
              <button
                className="hero-play-btn"
                style={{ color: activeTheme.cardBg }}
                onClick={() => onPlayPlaylist(activeEntry.shelf.id)}
                disabled={activeEntry.releases.length === 0}
                title="Відтворити плейлист"
                aria-label="Play playlist"
              >
                <Play size={18} fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />
              </button>
              <button
                className="hero-more-btn"
                onClick={() => onOpenPlaylist(activeEntry.shelf.id)}
                title="Відкрити альбоми плейлиста"
                aria-label="Open playlist"
              >
                <FolderOpen size={15} strokeWidth={2} />
              </button>
            </div>
          </article>
        )}

        {rightEntries.map((entry, idx) =>
          renderSpine(entry, "right", idx + 1, rightEntries.length, hasMoreRight)
        )}
      </div>

      {showTimelineScrubber && timelineMode !== "off" && (
        <div className="timeline-wrap">
          <div
            ref={timelineRef}
            className="timeline-ticks"
            role="slider"
            aria-label="Шкала колекції"
            aria-valuemin={0}
            aria-valuemax={Math.max(0, entries.length - 1)}
            aria-valuenow={activeIndex}
            tabIndex={0}
            onPointerDown={(e) => {
              dragging.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              scrubToClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!dragging.current) return;
              scrubToClientX(e.clientX);
            }}
            onPointerUp={() => {
              dragging.current = false;
            }}
            onPointerCancel={() => {
              dragging.current = false;
            }}
          >
            {timelineBars.map((bar) => (
              <span
                key={bar.key}
                className={`timeline-tick ${bar.isEmpty ? "is-empty" : "has-albums"} ${
                  bar.isActive ? "is-active" : ""
                }`}
                style={{ height: bar.height }}
                title={bar.title}
              >
                {bar.isActive && <i className="timeline-marker" aria-hidden="true" />}
              </span>
            ))}
          </div>

          <div className="timeline-axis">
            {axisLabels.map((item) => (
              <span
                key={item.key}
                className={`timeline-axis-label ${item.isFirst ? "is-first" : ""} ${
                  item.isLast ? "is-last" : ""
                }`}
                style={{ left: `${item.pct}%` }}
              >
                {item.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
});
