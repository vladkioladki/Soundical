import { useMemo, useState } from "react";
import { Check, Disc3, FolderInput, ListOrdered, Search, Trash2, Users, X } from "lucide-react";
import { api } from "../api";
import type { CustomExtras, Release, Shelf } from "../types";
import { AlbumCover } from "./AlbumCover";

interface LibraryEditModalProps {
  releases: Release[];
  shelves: Shelf[];
  onClose: () => void;
  onRefresh: () => void;
  onStartTagQueue: (releaseIds: string[]) => void;
  onToast: (msg: string) => void;
}

export function LibraryEditModal({
  releases,
  shelves,
  onClose,
  onRefresh,
  onStartTagQueue,
  onToast,
}: LibraryEditModalProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [artistInput, setArtistInput] = useState("");
  const [editionGroupInput, setEditionGroupInput] = useState("");
  const [targetShelfId, setTargetShelfId] = useState("");
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return releases;
    return releases.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.artist.toLowerCase().includes(q) ||
        (r.edition ?? "").toLowerCase().includes(q)
    );
  }, [releases, query]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 0) {
        setArtistInput("");
        setEditionGroupInput("");
      } else if (prev.length === 0 && next.length === 1) {
        const rel = releases.find((r) => r.id === next[0]);
        if (rel) {
          setArtistInput(rel.artist);
          setEditionGroupInput(rel.title.replace(/\s*[\(\[].*$/, "").trim() || rel.title);
        }
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    const ids = filtered.map((r) => r.id);
    setSelected(ids);
  };

  const handleBulkArtist = async () => {
    const target = artistInput.trim();
    if (!target || selected.length === 0) return;
    setBusy(true);
    try {
      const n = await api.bulkSetReleasesArtist(selected, target);
      onToast(`Оновлено виконавця для ${n} альбом(ів) → «${target}»`);
      onRefresh();
    } catch (e) {
      onToast(`Помилка: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleMoveShelf = async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const sid = targetShelfId || null;
      await Promise.all(selected.map((id) => api.updateReleaseShelf(id, sid)));
      onToast(
        sid
          ? `Переміщено ${selected.length} альбом(ів) у плейлист`
          : `Прибрано ${selected.length} альбом(ів) з плейлистів`
      );
      onRefresh();
    } catch (e) {
      onToast(`Помилка: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      const n = await api.deleteReleases(selected);
      onToast(`Видалено з бібліотеки: ${n} альбом(ів) (файли на диску не змінено)`);
      setSelected([]);
      onRefresh();
    } catch (e) {
      onToast(`Помилка видалення: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleGroupEditions = async () => {
    const groupName = editionGroupInput.trim();
    if (!groupName || selected.length < 2) return;
    setBusy(true);
    try {
      for (const id of selected) {
        const rel = releases.find((r) => r.id === id);
        if (!rel) continue;
        let extras: CustomExtras = {};
        if (rel.custom_extras_json) {
          try {
            extras = JSON.parse(rel.custom_extras_json) as CustomExtras;
          } catch {
            extras = {};
          }
        }
        extras.edition_group = groupName;
        await api.updateReleaseExtras(id, JSON.stringify(extras));
      }
      onToast(`Об'єднано ${selected.length} видання під назвою «${groupName}»`);
      setSelected([]);
      setEditionGroupInput("");
      setArtistInput("");
      onRefresh();
    } catch (e) {
      onToast(`Помилка об'єднання видань: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleUngroupEditions = async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      let count = 0;
      for (const id of selected) {
        const rel = releases.find((r) => r.id === id);
        if (!rel?.custom_extras_json) continue;
        try {
          const extras = JSON.parse(rel.custom_extras_json) as CustomExtras;
          if (extras.edition_group) {
            delete extras.edition_group;
            const hasKeys = Object.keys(extras).length > 0;
            await api.updateReleaseExtras(id, hasKeys ? JSON.stringify(extras) : null);
            count++;
          }
        } catch {
          // ignore
        }
      }
      onToast(count > 0 ? `Роз'єднано видань: ${count}` : "Вибрані альбоми не були в групі");
      setSelected([]);
      setEditionGroupInput("");
      setArtistInput("");
      onRefresh();
    } catch (e) {
      onToast(`Помилка: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleQueueMetadata = () => {
    if (selected.length === 0) return;
    onStartTagQueue(selected);
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card lib-edit-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Редактор бібліотеки</h3>
            <p className="muted">
              Вибрано: {selected.length} з {releases.length} альбомів
            </p>
          </div>
          <button className="icon-x" onClick={onClose} aria-label="Закрити">
            <X size={18} />
          </button>
        </div>

        <div className="lib-edit-toolbar">
          <div className="lib-edit-search">
            <Search size={14} className="muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Фільтр за назвою або артистом..."
            />
          </div>
          <button className="ghost-btn" onClick={selectAllFiltered}>
            Вибрати всі ({filtered.length})
          </button>
          <button
            className="ghost-btn"
            onClick={() => {
              setSelected([]);
              setArtistInput("");
              setEditionGroupInput("");
            }}
            disabled={selected.length === 0}
          >
            Скинути
          </button>
        </div>

        <div className="lib-edit-grid">
          {filtered.map((rel) => {
            const isSel = selected.includes(rel.id);
            return (
              <button
                key={rel.id}
                className={`lib-edit-row ${isSel ? "is-selected" : ""}`}
                onClick={() => toggle(rel.id)}
              >
                <span className={`lib-row-check ${isSel ? "is-checked" : ""}`}>
                  {isSel && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="lib-row-thumb">
                  <AlbumCover coverPath={rel.cover_path} title={rel.title} compact />
                </span>
                <span className="lib-row-meta">
                  <strong className="truncate">{rel.title}</strong>
                  <span className="muted truncate">
                    {rel.artist}
                    {rel.year ? ` · ${rel.year}` : ""} · {rel.track_count} тр.
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="lib-edit-actions">
          <div className="lib-edit-action-group">
            <Users size={14} className="muted" />
            <input
              value={artistInput}
              onChange={(e) => setArtistInput(e.target.value)}
              placeholder="Спільний артист (напр. Димна Суміш)"
              disabled={busy || selected.length === 0}
            />
            <button
              className="ghost-btn"
              onClick={handleBulkArtist}
              disabled={busy || selected.length === 0 || !artistInput.trim()}
            >
              Об&apos;єднати
            </button>
          </div>

          <div className="lib-edit-action-group">
            <FolderInput size={14} className="muted" />
            <select
              value={targetShelfId}
              onChange={(e) => setTargetShelfId(e.target.value)}
              disabled={busy || selected.length === 0}
            >
              <option value="">Без плейлиста</option>
              {shelves.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              className="ghost-btn"
              onClick={handleMoveShelf}
              disabled={busy || selected.length === 0}
            >
              Перенести
            </button>
          </div>

          <div className="lib-edit-action-group">
            <Disc3 size={14} className="muted" />
            <input
              value={editionGroupInput}
              onChange={(e) => setEditionGroupInput(e.target.value)}
              placeholder="Група видань (напр. Revolver)"
              disabled={busy || selected.length < 2}
            />
            <button
              className="ghost-btn"
              onClick={handleGroupEditions}
              disabled={busy || selected.length < 2 || !editionGroupInput.trim()}
              title="Об'єднати вибрані видання в один альбом із перемикачем видань"
            >
              Злити видання
            </button>
            <button
              className="ghost-btn"
              onClick={handleUngroupEditions}
              disabled={busy || selected.length === 0}
              title="Роз'єднати вибрані альбоми назад в окремі картки"
            >
              Роз&apos;єднати
            </button>
          </div>

          <div className="lib-edit-action-right">
            <button
              className="pill-white-btn"
              onClick={handleQueueMetadata}
              disabled={busy || selected.length === 0}
              title="По черзі відкривати редактор тегів/обкладинок для вибраних альбомів"
            >
              <ListOrdered size={14} />
              <span>Теги в черзі ({selected.length})</span>
            </button>
            <button
              className="ghost-btn is-danger"
              onClick={handleDelete}
              disabled={busy || selected.length === 0}
              title="Видалити лише з бази Soundical (файли на диску залишаться)"
            >
              <Trash2 size={14} />
              <span>Видалити</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
