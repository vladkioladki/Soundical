import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { X } from "lucide-react";
import { api } from "../api";
import type { ReleaseDetail, ScrapedRelease, TagDiffRow } from "../types";

interface BatchToolsModalProps {
  detail: ReleaseDetail;
  onRefresh: () => void;
  onClose: () => void;
  onStatus: (msg: string) => void;
}

type ToolTab = "manual" | "tagger" | "scraper" | "converter";

interface ManualTrackDraft {
  id: string;
  track_number: string;
  disc_number: string;
  title: string;
  artist: string;
}

export function BatchToolsModal({
  detail,
  onRefresh,
  onClose,
  onStatus,
}: BatchToolsModalProps) {
  const { release } = detail;
  const [tab, setTab] = useState<ToolTab>("manual");
  const [writeToFiles, setWriteToFiles] = useState(true);

  // Full manual album & track tag editor state
  const [albumTitle, setAlbumTitle] = useState(release.title);
  const [albumArtist, setAlbumArtist] = useState(release.artist);
  const [albumYear, setAlbumYear] = useState(release.year ? String(release.year) : "");
  const [albumEdition, setAlbumEdition] = useState(release.edition ?? "");
  const [trackDrafts, setTrackDrafts] = useState<ManualTrackDraft[]>(() =>
    detail.tracks.map((t) => ({
      id: t.id,
      track_number: t.track_number != null ? String(t.track_number) : "",
      disc_number: String(t.disc_number ?? 1),
      title: t.title,
      artist: t.artist ?? release.artist,
    }))
  );

  useEffect(() => {
    setAlbumTitle(release.title);
    setAlbumArtist(release.artist);
    setAlbumYear(release.year ? String(release.year) : "");
    setAlbumEdition(release.edition ?? "");
    setTrackDrafts(
      detail.tracks.map((t) => ({
        id: t.id,
        track_number: t.track_number != null ? String(t.track_number) : "",
        disc_number: String(t.disc_number ?? 1),
        title: t.title,
        artist: t.artist ?? release.artist,
      }))
    );
  }, [release.id, release.title, release.artist, release.year, release.edition, detail.tracks.length]);

  const updateDraft = (id: string, patch: Partial<ManualTrackDraft>) => {
    setTrackDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };

  const applyAlbumArtistToAll = () => {
    setTrackDrafts((prev) => prev.map((d) => ({ ...d, artist: albumArtist })));
  };

  const saveManualTags = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const parsedYear = albumYear.trim() ? Number(albumYear.trim()) : null;
      const albumChanged =
        albumTitle.trim() !== release.title ||
        albumArtist.trim() !== release.artist ||
        (parsedYear ?? null) !== (release.year ?? null) ||
        (albumEdition.trim() || null) !== (release.edition ?? null);

      let written = 0;
      const errs: string[] = [];

      if (albumChanged) {
        const rep = await api.updateReleaseMetadata({
          releaseId: release.id,
          title: albumTitle.trim() || release.title,
          artist: albumArtist.trim() || release.artist,
          year: parsedYear && Number.isFinite(parsedYear) ? Math.round(parsedYear) : null,
          edition: albumEdition.trim() || null,
          writeToFiles,
        });
        written += rep.written_files;
        errs.push(...rep.file_errors);
      }

      const patches = trackDrafts
        .map((d) => {
          const orig = detail.tracks.find((t) => t.id === d.id);
          if (!orig) return null;
          const tn = d.track_number.trim() ? Number(d.track_number.trim()) : null;
          const dn = d.disc_number.trim() ? Number(d.disc_number.trim()) : 1;
          const titleChanged = d.title.trim() !== orig.title;
          const artistChanged = d.artist.trim() !== (orig.artist ?? release.artist);
          const tnChanged = (tn ?? null) !== (orig.track_number ?? null);
          const dnChanged = (Number.isFinite(dn) ? Math.round(dn) : 1) !== (orig.disc_number ?? 1);
          if (!titleChanged && !artistChanged && !tnChanged && !dnChanged) return null;
          return {
            track_id: d.id,
            title: titleChanged ? d.title.trim() : undefined,
            artist: artistChanged ? d.artist.trim() : undefined,
            track_number: tnChanged && tn != null && Number.isFinite(tn) ? Math.round(tn) : undefined,
            disc_number: dnChanged && Number.isFinite(dn) ? Math.round(dn) : undefined,
          };
        })
        .filter((p): p is NonNullable<typeof p> => Boolean(p));

      if (patches.length > 0) {
        const rep2 = await api.applyBatchTags(patches, writeToFiles);
        written += rep2.written_files;
        errs.push(...rep2.file_errors);
      }

      if (!albumChanged && patches.length === 0) {
        setFeedback("Немає змін для збереження.");
      } else {
        const errSuffix = errs.length > 0 ? ` (помилок запису: ${errs.length})` : "";
        const msg = writeToFiles
          ? `Збережено теги! Змінено треків: ${patches.length}, записано файлів: ${written}${errSuffix}`
          : `Збережено в базі даних (альбом: ${albumChanged ? "так" : "ні"}, треків: ${patches.length}).`;
        setFeedback(msg);
        onStatus(msg);
        onRefresh();
      }
    } catch (err) {
      setFeedback(`Помилка збереження: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  // Batch tag wizard state
  const [wizard, setWizard] = useState<"autonum" | "findreplace" | "filename">("findreplace");
  const [startNum, setStartNum] = useState(1);
  const [discNum, setDiscNum] = useState(1);
  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [field, setField] = useState("title");
  const [useRegex, setUseRegex] = useState(false);
  const [pattern, setPattern] = useState("{track} - {title}");
  const [diffRows, setDiffRows] = useState<TagDiffRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Scraper state — default to parallel "all" (Apple Music / iTunes + Deezer + MusicBrainz)
  const [scraperSource, setScraperSource] = useState<
    "all" | "itunes" | "deezer" | "musicbrainz" | "discogs" | "ytmusic"
  >("all");
  const [queryArtist, setQueryArtist] = useState(release.artist);
  const [queryTitle, setQueryTitle] = useState(release.title);
  const [discogsToken, setDiscogsToken] = useState("");
  const [results, setResults] = useState<ScrapedRelease[]>([]);

  useEffect(() => {
    setQueryArtist(release.artist);
    setQueryTitle(release.title);
  }, [release.id, release.artist, release.title]);

  // Converter state
  const [targetFormat, setTargetFormat] = useState("opus");
  const [bitrateKbps, setBitrateKbps] = useState(160);
  const [outputDir, setOutputDir] = useState("");
  const [preserveMeta, setPreserveMeta] = useState(true);

  const runPreview = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      let rows: TagDiffRow[] = [];
      if (wizard === "autonum") {
        rows = await api.previewBatchAutoNumber(release.id, startNum, discNum);
      } else if (wizard === "findreplace") {
        rows = await api.previewBatchFindReplace(
          release.id,
          field,
          findText,
          replaceText,
          useRegex
        );
      } else {
        rows = await api.previewBatchFilenameTags(release.id, pattern);
      }
      setDiffRows(rows);
      const changed = rows.filter((r) => r.changed).length;
      setFeedback(`Попередній перегляд: зміниться ${changed} із ${rows.length} треків.`);
    } catch (err) {
      setFeedback(`Помилка: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const applyDiff = async () => {
    const patches = diffRows
      .filter((r) => r.changed)
      .map((r) => ({
        track_id: r.track_id,
        title: r.new_title !== r.old_title ? r.new_title : undefined,
        artist: r.new_artist !== r.old_artist ? r.new_artist : undefined,
        track_number: r.new_track_number ?? undefined,
        disc_number: r.new_disc_number,
      }));
    if (patches.length === 0) return;

    setBusy(true);
    try {
      const report = await api.applyBatchTags(patches, writeToFiles);
      const msg = writeToFiles
        ? `Оновлено ${report.updated_db} записів у базі та ${report.written_files} файлів.`
        : `Оновлено ${report.updated_db} треків (тільки в базі, файли не змінено).`;
      setFeedback(msg);
      onStatus(msg);
      setDiffRows([]);
      onRefresh();
    } catch (err) {
      setFeedback(`Не вдалося застосувати: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const runScrape = async () => {
    setBusy(true);
    setFeedback("Пошук метаданих і обкладинок...");
    try {
      const res = await api.scrapeMetadata(
        scraperSource,
        queryArtist,
        queryTitle,
        discogsToken
      );
      setResults(res);
      setFeedback(`Знайдено ${res.length} результатів.`);
    } catch (err) {
      setFeedback(String(err));
    } finally {
      setBusy(false);
    }
  };

  const applyScraped = async (item: ScrapedRelease) => {
    setBusy(true);
    try {
      const nextTitle = item.title?.trim() || release.title;
      const nextArtist = item.artist?.trim() || release.artist;
      const nextYear = item.year ?? release.year ?? null;
      const nextEdition = item.edition?.trim() || item.format?.trim() || release.edition || null;

      await api.updateReleaseMetadata({
        releaseId: release.id,
        title: nextTitle,
        artist: nextArtist,
        year: nextYear,
        edition: nextEdition,
        writeToFiles,
      });

      if (item.cover_url) {
        await api.applyScrapedCover(release.id, item.cover_url);
      }

      // Sync manual editor drafts immediately too
      setAlbumTitle(nextTitle);
      setAlbumArtist(nextArtist);
      setAlbumYear(nextYear ? String(nextYear) : "");
      setAlbumEdition(nextEdition ?? "");

      const msg = `Застосовано метадані й обкладинку з ${item.source.toUpperCase()}: ${nextArtist} — ${nextTitle}${nextYear ? ` (${nextYear})` : ""}`;
      setFeedback(msg);
      onStatus(msg);
      onRefresh();
    } catch (err) {
      setFeedback(`Помилка застосування: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const pickOutputDir = async () => {
    const picked = await open({
      directory: true,
      multiple: false,
      title: "Виберіть папку для сконвертованого аудіо",
    });
    if (!picked || Array.isArray(picked)) return;
    setOutputDir(picked);
  };

  const runConvert = async () => {
    if (!outputDir.trim()) {
      setFeedback("Спочатку виберіть папку призначення.");
      return;
    }
    setBusy(true);
    setFeedback(`Конвертація ${detail.tracks.length} треків у ${targetFormat.toUpperCase()}...`);
    try {
      const report = await api.convertReleaseAudio(
        release.id,
        targetFormat,
        bitrateKbps,
        outputDir.trim(),
        preserveMeta
      );
      const msg = `Сконвертовано ${report.converted} треків (помилок: ${report.failed})`;
      setFeedback(msg);
      onStatus(msg);
    } catch (err) {
      setFeedback(`Помилка конвертації: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <strong>Інструменти бібліотеки</strong>
            <div className="drawer-sub">
              {release.artist} — {release.title} ({detail.tracks.length} тр.)
            </div>
          </div>
          <button className="icon-x" onClick={onClose} title="Закрити">
            <X size={16} strokeWidth={1.9} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            className={tab === "manual" ? "active-pill" : ""}
            onClick={() => setTab("manual")}
            title="Ручне редагування всіх полів альбому й кожного треку"
          >
            Вручну (теги)
          </button>
          <button
            className={tab === "tagger" ? "active-pill" : ""}
            onClick={() => setTab("tagger")}
            title="Масове редагування тегів із попереднім переглядом змін"
          >
            Масові правила
          </button>
          <button
            className={tab === "scraper" ? "active-pill" : ""}
            onClick={() => setTab("scraper")}
            title="Миттєвий пошук обкладинок і метаданих через Apple Music / iTunes, Deezer, MusicBrainz і Discogs"
          >
            Обкладинки та пошук
          </button>
          <button
            className={tab === "converter" ? "active-pill" : ""}
            onClick={() => setTab("converter")}
            title="Пакетна конвертація (напр. FLAC → Opus 160 kbps) зі збереженням тегів"
          >
            Конвертер
          </button>
        </div>

        <div className="modal-body">
          {tab === "manual" && (
            <>
              <div className="tool-toolbar">
                <span className="settings-label">Метадані альбому</span>
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={writeToFiles}
                    onChange={(e) => setWriteToFiles(e.target.checked)}
                  />
                  <span>
                    {writeToFiles ? "Записувати в аудіофайли" : "Тільки в базі (безпечно)"}
                  </span>
                </label>
              </div>

              <div className="settings-grid-2">
                <label className="sheet-field">
                  <span>Назва альбому</span>
                  <input
                    value={albumTitle}
                    onChange={(e) => setAlbumTitle(e.target.value)}
                    placeholder="Назва альбому"
                  />
                </label>
                <label className="sheet-field">
                  <span>Виконавець альбому</span>
                  <div className="inline-add">
                    <input
                      style={{ flex: 1, minWidth: 0 }}
                      value={albumArtist}
                      onChange={(e) => setAlbumArtist(e.target.value)}
                      placeholder="Виконавець"
                    />
                    <button
                      onClick={applyAlbumArtistToAll}
                      title="Підставити цього виконавця у всі треки нижче"
                    >
                      Усім тр.
                    </button>
                  </div>
                </label>
                <label className="sheet-field">
                  <span>Рік випуску</span>
                  <input
                    type="number"
                    min={1900}
                    max={2100}
                    value={albumYear}
                    onChange={(e) => setAlbumYear(e.target.value)}
                    placeholder="2024"
                  />
                </label>
                <label className="sheet-field">
                  <span>Видання / Лейбл</span>
                  <input
                    value={albumEdition}
                    onChange={(e) => setAlbumEdition(e.target.value)}
                    placeholder="Напр., Deluxe, Remaster"
                  />
                </label>
              </div>

              <div className="settings-divider" />
              <div className="settings-label">Треки ({trackDrafts.length})</div>

              <div className="diff-wrap" style={{ maxHeight: 280 }}>
                <table className="hifi-table">
                  <thead>
                    <tr>
                      <th style={{ width: 54 }}>№</th>
                      <th style={{ width: 54 }}>Диск</th>
                      <th>Назва треку</th>
                      <th>Виконавець</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trackDrafts.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <input
                            style={{ width: 46, padding: "4px 6px" }}
                            type="number"
                            min={0}
                            value={d.track_number}
                            onChange={(e) => updateDraft(d.id, { track_number: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            style={{ width: 46, padding: "4px 6px" }}
                            type="number"
                            min={1}
                            value={d.disc_number}
                            onChange={(e) => updateDraft(d.id, { disc_number: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            style={{ width: "100%", padding: "4px 8px" }}
                            value={d.title}
                            onChange={(e) => updateDraft(d.id, { title: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            style={{ width: "100%", padding: "4px 8px" }}
                            value={d.artist}
                            onChange={(e) => updateDraft(d.id, { artist: e.target.value })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="tool-actions">
                <button
                  className="pill-white-btn"
                  disabled={busy}
                  onClick={() => void saveManualTags()}
                >
                  {busy ? "Збереження..." : "Зберегти всі зміни"}
                </button>
              </div>
              {feedback && <div className="status-banner">{feedback}</div>}
            </>
          )}

          {tab === "tagger" && (
            <>
              <div className="tool-toolbar">
                <select
                  value={wizard}
                  onChange={(e) => setWizard(e.target.value as typeof wizard)}
                  title="Виберіть майстер масового редагування"
                >
                  <option value="findreplace">Пошук і заміна (Звичайний / Regex)</option>
                  <option value="autonum">Автонумерація треків</option>
                  <option value="filename">З назви файлу → в теги</option>
                </select>
                <label
                  className="toggle-row"
                  title="Якщо вимкнено — зміни пишуться лише в базу даних Soundical, файли на диску залишаються неторкнутими"
                >
                  <input
                    type="checkbox"
                    checked={writeToFiles}
                    onChange={(e) => setWriteToFiles(e.target.checked)}
                  />
                  <span>
                    {writeToFiles ? "Писати прямо у файли" : "Тільки в базі (безпечно)"}
                  </span>
                </label>
              </div>

              {wizard === "findreplace" && (
                <div className="tool-grid">
                  <select
                    value={field}
                    onChange={(e) => setField(e.target.value)}
                    title="Поле тегу для заміни"
                  >
                    <option value="title">Назва</option>
                    <option value="artist">Виконавець</option>
                    <option value="both">Назва + Виконавець</option>
                  </select>
                  <input
                    placeholder="Знайти (напр. (Remastered))"
                    value={findText}
                    onChange={(e) => setFindText(e.target.value)}
                  />
                  <input
                    placeholder="Замінити на..."
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                  />
                  <label className="toggle-row" title="Використовувати регулярний вираз">
                    <input
                      type="checkbox"
                      checked={useRegex}
                      onChange={(e) => setUseRegex(e.target.checked)}
                    />
                    <span>Regex</span>
                  </label>
                </div>
              )}

              {wizard === "autonum" && (
                <div className="tool-grid">
                  <label>
                    Почати з №{" "}
                    <input
                      type="number"
                      min={1}
                      value={startNum}
                      onChange={(e) => setStartNum(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Диск №{" "}
                    <input
                      type="number"
                      min={1}
                      value={discNum}
                      onChange={(e) => setDiscNum(Number(e.target.value))}
                    />
                  </label>
                </div>
              )}

              {wizard === "filename" && (
                <div className="tool-grid">
                  <input
                    style={{ gridColumn: "1 / -1" }}
                    value={pattern}
                    onChange={(e) => setPattern(e.target.value)}
                    placeholder="{track} - {artist} - {title}"
                    title="Доступні змінні: {track}, {artist}, {title}"
                  />
                </div>
              )}

              <div className="tool-actions">
                <button disabled={busy} onClick={() => void runPreview()}>
                  Показати зміни
                </button>
                <button
                  className="primary"
                  disabled={busy || diffRows.filter((r) => r.changed).length === 0}
                  onClick={() => void applyDiff()}
                >
                  Застосувати ({diffRows.filter((r) => r.changed).length})
                </button>
              </div>

              {diffRows.length > 0 && (
                <div className="diff-wrap">
                  <table className="hifi-table">
                    <thead>
                      <tr>
                        <th>№</th>
                        <th>Було</th>
                        <th>Стане</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diffRows.map((row) => (
                        <tr key={row.track_id} className={row.changed ? "diff-changed" : ""}>
                          <td className="mono">
                            {row.old_track_number ?? "—"} → {row.new_track_number ?? "—"}
                          </td>
                          <td className="muted">{row.old_title}</td>
                          <td>
                            <strong>{row.new_title}</strong>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {tab === "scraper" && (
            <>
              <div className="tool-grid">
                <select
                  value={scraperSource}
                  onChange={(e) =>
                    setScraperSource(e.target.value as typeof scraperSource)
                  }
                  title="Виберіть базу даних для пошуку обкладинок і метаданих"
                >
                  <option value="all">Усі одразу (Швидко)</option>
                  <option value="ytmusic">YouTube Music</option>
                  <option value="itunes">Apple Music / iTunes</option>
                  <option value="deezer">Deezer</option>
                  <option value="discogs">Discogs</option>
                  <option value="musicbrainz">MusicBrainz + CAA</option>
                </select>
                <input
                  value={queryArtist}
                  onChange={(e) => setQueryArtist(e.target.value)}
                  placeholder="Виконавець"
                />
                <input
                  value={queryTitle}
                  onChange={(e) => setQueryTitle(e.target.value)}
                  placeholder="Назва альбому"
                />
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void runScrape()}
                >
                  Знайти
                </button>
              </div>

              {scraperSource === "discogs" && (
                <input
                  style={{ width: "100%" }}
                  placeholder="Необов'язковий токен Discogs..."
                  value={discogsToken}
                  onChange={(e) => setDiscogsToken(e.target.value)}
                />
              )}

              <div className="scraper-list">
                {results.map((item) => (
                  <div key={`${item.source}-${item.external_id}`} className="scraper-card">
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      {item.cover_url ? (
                        <img
                          src={item.cover_url}
                          alt={item.title}
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: 5,
                            objectFit: "cover",
                            flexShrink: 0,
                          }}
                        />
                      ) : null}
                      <div style={{ minWidth: 0 }}>
                        <strong className="truncate" style={{ display: "block" }}>
                          {item.title}
                        </strong>
                        <div className="drawer-sub truncate">
                          <span className="media-badge" style={{ marginRight: 6 }}>
                            {item.source}
                          </span>
                          {item.artist}
                          {item.year ? ` · ${item.year}` : ""}
                          {item.format ? ` · ${item.format}` : ""}
                          {item.catalog_number ? ` · ${item.catalog_number}` : ""}
                        </div>
                      </div>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() => void applyScraped(item)}
                      title="Завантажити і встановити цю обкладинку (512px кеш) та видання"
                    >
                      Встановити
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === "converter" && (
            <>
              <div className="tool-grid">
                <select
                  value={targetFormat}
                  onChange={(e) => setTargetFormat(e.target.value)}
                  title="Цільовий формат аудіо"
                >
                  <option value="opus">Opus (рекомендовано)</option>
                  <option value="mp3">MP3</option>
                  <option value="aac">AAC (M4A)</option>
                  <option value="flac">FLAC</option>
                </select>
                <input
                  type="number"
                  min={64}
                  max={512}
                  step={16}
                  value={bitrateKbps}
                  onChange={(e) => setBitrateKbps(Number(e.target.value))}
                  disabled={targetFormat === "flac"}
                  title="Бітрейт у кбіт/с (для Opus оптимально 160)"
                />
                <label className="toggle-row" title="Скопіювати всі теги та ReplayGain">
                  <input
                    type="checkbox"
                    checked={preserveMeta}
                    onChange={(e) => setPreserveMeta(e.target.checked)}
                  />
                  <span>Зберегти теги</span>
                </label>
              </div>
              <div className="inline-add">
                <input
                  placeholder="Папка для збереження..."
                  value={outputDir}
                  onChange={(e) => setOutputDir(e.target.value)}
                />
                <button onClick={() => void pickOutputDir()}>Огляд</button>
              </div>
              <div className="tool-actions">
                <button className="primary" disabled={busy} onClick={() => void runConvert()}>
                  Конвертувати в {targetFormat.toUpperCase()}
                  {targetFormat !== "flac" ? ` ${bitrateKbps}k` : ""}
                </button>
              </div>
            </>
          )}

          {feedback && (
            <div className="status-banner" style={{ marginTop: 10 }}>
              {feedback}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
