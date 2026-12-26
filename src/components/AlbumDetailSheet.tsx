import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AudioLines,
  Heart,
  ImagePlus,
  Palette,
  Play,
  Plus,
  Square,
  Tag,
  Wrench,
  X,
} from "lucide-react";
import { api, formatTime } from "../api";
import type { ConversionReport, CustomExtras, PlaybackState, ReleaseDetail, Shelf, Sticker, Track } from "../types";
import { getCustomAlbumColor } from "../utils/albumColor";
import { AlbumCover } from "./AlbumCover";
import type { EditTarget } from "./ImageEditorModal";

export type DetailSheetMode = "album" | "queue";

interface AlbumDetailSheetProps {
  mode: DetailSheetMode;
  detail: ReleaseDetail | null;
  shelves: Shelf[];
  stickers: Sticker[];
  playback: PlaybackState;
  onModeChange: (mode: DetailSheetMode) => void;
  onClose: () => void;
  onPlayTrack: (tracks: Track[], index: number) => void;
  onStopPlayback: () => void;
  onToggleLike: (track: Track) => void;
  onAssignPlaylist: (releaseId: string, shelfId: string | null) => void;
  onUpdateEdition: (releaseId: string, edition: string | null) => void;
  onUpdateExtras: (releaseId: string, customExtrasJson: string | null) => void;
  onAttachSticker: (releaseId: string, stickerId: string) => void;
  onRemoveSticker: (releaseId: string, stickerId: string) => void;
  onCreateAndAttachSticker: (
    releaseId: string,
    label: string,
    colorHex: string,
    style: string
  ) => void;
  onSetCoverFile: (releaseId: string, path: string) => void;
  onOpenEditor: (target: EditTarget) => void;
  onOpenTools: () => void;
  onAfterConvert: (releaseId: string) => void;
  onToast: (msg: string) => void;
}

export function AlbumDetailSheet({
  mode,
  detail,
  shelves,
  stickers,
  playback,
  onModeChange,
  onClose,
  onPlayTrack,
  onStopPlayback,
  onToggleLike,
  onAssignPlaylist,
  onUpdateEdition,
  onUpdateExtras,
  onAttachSticker,
  onRemoveSticker,
  onCreateAndAttachSticker,
  onSetCoverFile,
  onOpenEditor,
  onOpenTools,
  onAfterConvert,
  onToast,
}: AlbumDetailSheetProps) {
  const queue = playback.queue ?? [];
  const currentId = playback.current_track?.id ?? null;

  const [editionInput, setEditionInput] = useState(detail?.release.edition ?? "");
  const [newStkLabel, setNewStkLabel] = useState("");
  const [newStkColor, setNewStkColor] = useState("#e05a2b");
  const [newStkStyle, setNewStkStyle] = useState("pill");

  // In-place Opus converter right inside the album menu
  const [convOpen, setConvOpen] = useState(false);
  const [convBitrate, setConvBitrate] = useState<64 | 128 | 160>(160);
  const [convPreserveMeta, setConvPreserveMeta] = useState(true);
  const [convTrackIds, setConvTrackIds] = useState<string[]>([]);
  const [convBusy, setConvBusy] = useState(false);
  const [convReport, setConvReport] = useState<ConversionReport | null>(null);
  const [convError, setConvError] = useState<string | null>(null);

  useEffect(() => {
    setEditionInput(detail?.release.edition ?? "");
  }, [detail?.release.id, detail?.release.edition]);

  useEffect(() => {
    setConvTrackIds(detail?.tracks.map((t) => t.id) ?? []);
    setConvReport(null);
    setConvError(null);
  }, [detail?.release.id, detail?.tracks.length]);

  const toggleConvTrack = (id: string) => {
    setConvTrackIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const runInPlaceOpus = async () => {
    if (!detail || convTrackIds.length === 0) return;
    setConvBusy(true);
    setConvError(null);
    setConvReport(null);
    try {
      const rep = await api.replaceTracksWithOpus(
        convTrackIds,
        convBitrate,
        convPreserveMeta
      );
      setConvReport(rep);
      onToast(`Замінено ${rep.converted} треків на Opus ${convBitrate}k`);
      onAfterConvert(detail.release.id);
    } catch (err) {
      setConvError(String(err));
    } finally {
      setConvBusy(false);
    }
  };

  const pickCover = async () => {
    if (!detail) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (!picked || Array.isArray(picked)) return;
    onSetCoverFile(detail.release.id, picked);
  };

  const handleCreateSticker = () => {
    if (!detail) return;
    const clean = newStkLabel.trim().toUpperCase();
    if (!clean) return;
    onCreateAndAttachSticker(detail.release.id, clean, newStkColor, newStkStyle);
    setNewStkLabel("");
  };

  const attachedIds = new Set(detail?.stickers.map((s) => s.sticker_id) ?? []);
  const currentCustomColor = getCustomAlbumColor(detail?.release);
  const saveAlbumColor = (hex: string | null) => {
    if (!detail) return;
    let parsed: CustomExtras = {};
    if (detail.release.custom_extras_json) {
      try {
        parsed = JSON.parse(detail.release.custom_extras_json) as CustomExtras;
      } catch {
        parsed = {};
      }
    }
    if (hex) parsed.color_hex = hex;
    else delete parsed.color_hex;
    const hasKeys = Object.keys(parsed).length > 0;
    onUpdateExtras(detail.release.id, hasKeys ? JSON.stringify(parsed) : null);
  };
  const COLOR_SWATCHES = ["#ecebe8", "#1f2026", "#8c2338", "#2f5a9e", "#2d6a4f", "#d4943a"];

  return (
    <aside className="detail-sheet">
      <header className="sheet-header">
        <div className="sheet-tabs">
          <button
            className={mode === "album" ? "active" : ""}
            onClick={() => onModeChange("album")}
          >
            Альбом
          </button>
          <button
            className={mode === "queue" ? "active" : ""}
            onClick={() => onModeChange("queue")}
          >
            Черга ({queue.length})
          </button>
        </div>
        <button className="circle-ghost-btn" onClick={onClose} title="Закрити">
          <X size={15} strokeWidth={2} />
        </button>
      </header>

      {mode === "album" && detail ? (
        <div className="sheet-body">
          <div className="sheet-album-head">
            <div className="sheet-cover">
              <AlbumCover
                coverPath={detail.release.cover_path}
                title={detail.release.title}
                artist={detail.release.artist}
              />
            </div>
            <div className="sheet-album-info">
              <strong className="truncate">{detail.release.title}</strong>
              <span className="muted truncate">
                {detail.release.artist}
                {detail.release.year ? ` · ${detail.release.year}` : ""}
              </span>
              <span className="muted" style={{ fontSize: 11 }}>
                {detail.tracks.length} треків · {formatTime(detail.release.total_duration_ms)}
              </span>
            </div>
          </div>

          <div className="sheet-action-grid">
            <button className="pill-white-btn" onClick={() => onPlayTrack(detail.tracks, 0)}>
              <Play size={13} fill="currentColor" strokeWidth={0} />
              <span>Play</span>
            </button>
            <button
              onClick={onStopPlayback}
              disabled={!playback.current_track}
              title="Зупинити й очистити чергу"
            >
              <Square size={12} fill="currentColor" strokeWidth={0} />
              <span>Стоп</span>
            </button>
            <button onClick={() => onOpenEditor("cover")} title="Редактор обкладинки (1024×1024)">
              <Palette size={13} strokeWidth={1.9} />
              <span>Обкладинка</span>
            </button>
            <button onClick={() => onOpenEditor("spine")} title="Редактор бокового корінця (220×1024)">
              <Palette size={13} strokeWidth={1.9} />
              <span>Корінець</span>
            </button>
            <button onClick={() => void pickCover()} title="Вибрати файл обкладинки">
              <ImagePlus size={13} strokeWidth={1.9} />
              <span>Файл фото</span>
            </button>
            <button onClick={onOpenTools} title="Теги та скрейпери метаданих">
              <Wrench size={13} strokeWidth={1.9} />
              <span>Теги й арт</span>
            </button>
          </div>

          {/* Inline In-Place Opus Converter */}
          <div className="sheet-field">
            <button
              className={`sheet-opus-toggle ${convOpen ? "active-pill" : ""}`}
              onClick={() => setConvOpen((v) => !v)}
              title="Конвертувати треки альбому в Opus із заміною файлів на диску"
            >
              <AudioLines size={14} strokeWidth={1.9} />
              <span>Конвертер в Opus (заміна файлів)</span>
            </button>

            {convOpen && (
              <div className="sheet-opus-card">
                <div className="settings-row-inline">
                  <div className="settings-segmented">
                    {([64, 128, 160] as const).map((br) => (
                      <button
                        key={br}
                        className={convBitrate === br ? "active-pill" : ""}
                        onClick={() => setConvBitrate(br)}
                      >
                        {br}k
                      </button>
                    ))}
                  </div>
                  <label className="toggle-row" style={{ fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={convPreserveMeta}
                      onChange={(e) => setConvPreserveMeta(e.target.checked)}
                    />
                    <span>Теги</span>
                  </label>
                </div>

                <div className="settings-row-inline" style={{ fontSize: 11 }}>
                  <span className="muted">
                    Вибрано: {convTrackIds.length} / {detail.tracks.length}
                  </span>
                  <div className="settings-segmented">
                    <button
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => setConvTrackIds(detail.tracks.map((t) => t.id))}
                    >
                      Усі
                    </button>
                    <button
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => setConvTrackIds([])}
                    >
                      Жодного
                    </button>
                  </div>
                </div>

                <div className="sheet-opus-tracks">
                  {detail.tracks.map((tr, idx) => (
                    <label key={tr.id} className="sheet-opus-row">
                      <input
                        type="checkbox"
                        checked={convTrackIds.includes(tr.id)}
                        onChange={() => toggleConvTrack(tr.id)}
                      />
                      <span className="mono muted">{tr.track_number ?? idx + 1}</span>
                      <span className="truncate">{tr.title}</span>
                      <span className="mono muted">{(tr.format ?? "—").toUpperCase()}</span>
                    </label>
                  ))}
                </div>

                <small className="muted" style={{ fontSize: 10.5, lineHeight: 1.3 }}>
                  Оригінальні файли всередині папки альбому будуть безпечно замінені на{" "}
                  <code>.opus</code> після успішної конвертації.
                </small>

                <button
                  className="pill-white-btn settings-wide-btn"
                  disabled={convBusy || convTrackIds.length === 0}
                  onClick={() => void runInPlaceOpus()}
                >
                  <AudioLines size={14} />
                  <span>
                    {convBusy
                      ? "Конвертація..."
                      : `Замінити (${convTrackIds.length}) на Opus ${convBitrate}k`}
                  </span>
                </button>

                {convError && <div className="status-banner">{convError}</div>}
                {convReport && (
                  <div className="status-banner is-ok">
                    Замінено: {convReport.converted} · Помилок: {convReport.failed}
                  </div>
                )}
              </div>
            )}
          </div>

          <label className="sheet-field">
            <span>Плейлист</span>
            <select
              value={detail.release.shelf_id ?? ""}
              onChange={(e) => onAssignPlaylist(detail.release.id, e.target.value || null)}
            >
              <option value="">Без плейлиста</option>
              {shelves.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          {/* Label / Edition */}
          <div className="sheet-field">
            <span>Лейбл / Видання</span>
            <div className="inline-add">
              <input
                style={{ flex: 1, minWidth: 0 }}
                value={editionInput}
                onChange={(e) => setEditionInput(e.target.value)}
                placeholder="Напр., Deluxe, 2024 Remaster"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    onUpdateEdition(detail.release.id, editionInput.trim() || null);
                  }
                }}
              />
              <button
                onClick={() => onUpdateEdition(detail.release.id, editionInput.trim() || null)}
              >
                OK
              </button>
            </div>
          </div>

          {/* Custom Album Color (shelf spine + hero card) */}
          <div className="sheet-field">
            <span>Колір альбому (полиця й картка)</span>
            <div className="album-color-picker-row">
              <input
                type="color"
                className="album-color-input"
                value={currentCustomColor ?? "#ecebe8"}
                onChange={(e) => saveAlbumColor(e.target.value)}
                title="Вибрати довільний колір альбому"
              />
              {COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  className={`color-swatch-btn ${currentCustomColor === hex ? "is-active" : ""}`}
                  style={{ background: hex }}
                  onClick={() => saveAlbumColor(hex)}
                  title={hex}
                  aria-label={`Set album color ${hex}`}
                />
              ))}
              <button
                className={`ghost-btn ${!currentCustomColor ? "active-pill" : ""}`}
                style={{ padding: "3px 8px", fontSize: 11 }}
                onClick={() => saveAlbumColor(null)}
                title="Повернути автоматичний колір з обкладинки"
              >
                Авто
              </button>
            </div>
          </div>

          {/* Stickers & Tags */}
          <div className="sheet-field">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Tag size={12} />
              Стікери на альбомі
            </span>
            {detail.stickers.length > 0 && (
              <div className="sheet-sticker-row">
                {detail.stickers.map((stk) => (
                  <button
                    key={stk.sticker_id}
                    className={`cover-sticker sticker-${stk.style ?? "pill"}`}
                    style={{ background: stk.color_hex }}
                    onClick={() => onRemoveSticker(detail.release.id, stk.sticker_id)}
                    title="Клікніть, щоб прибрати стікер"
                  >
                    {stk.label} ×
                  </button>
                ))}
              </div>
            )}

            <div className="sheet-sticker-row">
              {stickers
                .filter((s) => !attachedIds.has(s.id))
                .map((stk) => (
                  <button
                    key={stk.id}
                    className="sheet-stk-chip"
                    onClick={() => onAttachSticker(detail.release.id, stk.id)}
                    title="Додати стікер на альбом"
                  >
                    <i style={{ background: stk.color_hex }} />
                    <span>+ {stk.label}</span>
                  </button>
                ))}
            </div>

            <div className="sheet-stk-create">
              <input
                value={newStkLabel}
                onChange={(e) => setNewStkLabel(e.target.value)}
                placeholder="Новий стікер..."
                onKeyDown={(e) => e.key === "Enter" && handleCreateSticker()}
              />
              <input
                type="color"
                value={newStkColor}
                onChange={(e) => setNewStkColor(e.target.value)}
                title="Колір стікера"
              />
              <select
                value={newStkStyle}
                onChange={(e) => setNewStkStyle(e.target.value)}
                aria-label="Стиль стікера"
              >
                <option value="pill">Pill</option>
                <option value="hype">Hype</option>
                <option value="tape">Tape</option>
                <option value="round">Round</option>
              </select>
              <button onClick={handleCreateSticker} title="Створити і приклеїти стікер">
                <Plus size={14} />
              </button>
            </div>
          </div>

          <div className="sheet-tracklist">
            {detail.tracks.map((tr, idx) => {
              const isCur = tr.id === currentId;
              const liked = tr.rating >= 4;
              return (
                <div
                  key={tr.id}
                  className={`sheet-track-row ${isCur ? "is-playing" : ""}`}
                  onClick={() => onPlayTrack(detail.tracks, idx)}
                >
                  <span className="sheet-tr-num">{tr.track_number ?? idx + 1}</span>
                  <span className="sheet-tr-title truncate">{tr.title}</span>
                  <span className="mono muted">{formatTime(tr.duration_ms)}</span>
                  <button
                    className={`song-heart-btn ${liked ? "is-liked" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLike(tr);
                    }}
                  >
                    <Heart
                      size={13}
                      strokeWidth={1.9}
                      fill={liked ? "#ff5c8a" : "none"}
                      color={liked ? "#ff5c8a" : "currentColor"}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="sheet-body">
          {queue.length > 0 && (
            <button className="sheet-clear-btn" onClick={onStopPlayback}>
              <Square size={12} fill="currentColor" strokeWidth={0} />
              <span>Зупинити й очистити чергу</span>
            </button>
          )}
          <div className="sheet-tracklist">
            {queue.length === 0 ? (
              <p className="muted" style={{ padding: "20px 6px" }}>
                Черга порожня. Натисніть Play на альбомі або треку.
              </p>
            ) : (
              queue.map((tr, idx) => {
                const isCur = idx === playback.queue_index && Boolean(currentId);
                return (
                  <div
                    key={`${tr.id}-${idx}`}
                    className={`sheet-track-row ${isCur ? "is-playing" : ""}`}
                    onClick={() => onPlayTrack(queue, idx)}
                  >
                    <span className="sheet-tr-num">{idx + 1}</span>
                    <span className="sheet-tr-title truncate">
                      {tr.title}
                      <small className="muted">{tr.artist ?? ""}</small>
                    </span>
                    <span className="mono muted">{formatTime(tr.duration_ms)}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
