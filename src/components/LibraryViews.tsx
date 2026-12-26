import { memo, useState } from "react";
import { Heart, Play, Plus, Trash2 } from "lucide-react";
import { formatTime } from "../api";
import type { Release, Shelf, Track } from "../types";
import { AlbumCover } from "./AlbumCover";

interface SongsListViewProps {
  tracks: Track[];
  releasesById: Record<string, Release>;
  currentTrackId: string | null;
  onPlayTrack: (tracks: Track[], index: number) => void;
  onToggleLike: (track: Track) => void;
}

export const SongsListView = memo(function SongsListView({
  tracks,
  releasesById,
  currentTrackId,
  onPlayTrack,
  onToggleLike,
}: SongsListViewProps) {
  return (
    <section className="lib-scroll-stage">
      {tracks.length === 0 ? (
        <div className="lib-empty">Треків не знайдено.</div>
      ) : (
        <table className="songs-table">
          <thead>
            <tr>
              <th style={{ width: 42 }}>#</th>
              <th>Назва</th>
              <th>Виконавець</th>
              <th>Альбом</th>
              <th style={{ width: 72 }}>Формат</th>
              <th style={{ width: 64, textAlign: "right" }}>Час</th>
              <th style={{ width: 40 }} />
            </tr>
          </thead>
          <tbody>
            {tracks.map((tr, idx) => {
              const rel = releasesById[tr.release_id];
              const isCur = tr.id === currentTrackId;
              const liked = tr.rating >= 4;
              return (
                <tr
                  key={tr.id}
                  className={isCur ? "is-playing" : ""}
                  onDoubleClick={() => onPlayTrack(tracks, idx)}
                  onClick={() => onPlayTrack(tracks, idx)}
                >
                  <td className="songs-num">
                    {isCur ? (
                      <Play size={12} fill="currentColor" strokeWidth={0} />
                    ) : (
                      tr.track_number ?? idx + 1
                    )}
                  </td>
                  <td>
                    <div className="songs-title-cell">
                      <span className="songs-thumb">
                        <AlbumCover
                          coverPath={rel?.cover_path}
                          title={rel?.title ?? tr.title}
                          compact
                        />
                      </span>
                      <span className="truncate">{tr.title}</span>
                    </div>
                  </td>
                  <td className="muted truncate">{tr.artist ?? rel?.artist ?? "—"}</td>
                  <td className="muted truncate">{rel?.title ?? "—"}</td>
                  <td>
                    <span className="fmt-pill">{(tr.format ?? "audio").toUpperCase()}</span>
                  </td>
                  <td className="mono muted" style={{ textAlign: "right" }}>
                    {formatTime(tr.duration_ms)}
                  </td>
                  <td
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleLike(tr);
                    }}
                  >
                    <button
                      className={`song-heart-btn ${liked ? "is-liked" : ""}`}
                      title={liked ? "Прибрати з улюблених" : "В улюблені"}
                    >
                      <Heart
                        size={14}
                        strokeWidth={1.9}
                        fill={liked ? "#ff5c8a" : "none"}
                        color={liked ? "#ff5c8a" : "currentColor"}
                      />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
});

interface PlaylistsViewProps {
  shelves: Shelf[];
  releases: Release[];
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (id: string) => void;
  onOpenPlaylist: (shelfId: string) => void;
}

export const PlaylistsView = memo(function PlaylistsView({
  shelves,
  releases,
  onCreatePlaylist,
  onDeletePlaylist,
  onOpenPlaylist,
}: PlaylistsViewProps) {
  const [name, setName] = useState("");

  const submit = () => {
    const clean = name.trim();
    if (!clean) return;
    onCreatePlaylist(clean);
    setName("");
  };

  return (
    <section className="lib-scroll-stage">
      <div className="playlist-create-row">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Новий плейлист..."
          onKeyDown={(e) => e.key === "Enter" && submit()}
        />
        <button className="pill-white-btn" onClick={submit}>
          <Plus size={14} strokeWidth={2.2} />
          <span>Створити</span>
        </button>
      </div>

      <div className="entity-grid">
        {shelves.map((shelf) => {
          const items = releases.filter((r) => r.shelf_id === shelf.id);
          const lead = items[0] ?? null;
          return (
            <div
              key={shelf.id}
              className="entity-card"
              onClick={() => onOpenPlaylist(shelf.id)}
            >
              <div className="entity-art">
                <AlbumCover
                  coverPath={lead?.cover_path}
                  title={shelf.name}
                  artist={`${items.length} albums`}
                />
                <button
                  className="entity-del-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeletePlaylist(shelf.id);
                  }}
                  title="Видалити плейлист"
                >
                  <Trash2 size={14} strokeWidth={1.9} />
                </button>
              </div>
              <strong className="truncate">{shelf.name}</strong>
              <span className="muted">
                {items.length} {items.length === 1 ? "альбом" : "альбомів"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
});

interface ArtistsViewProps {
  releases: Release[];
  onOpenArtist: (artist: string) => void;
  onMergeArtists?: (sourceArtists: string[], targetArtist: string) => void;
}

export const ArtistsView = memo(function ArtistsView({
  releases,
  onOpenArtist,
  onMergeArtists,
}: ArtistsViewProps) {
  const [mergeMode, setMergeMode] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [targetName, setTargetName] = useState("");

  const groups = new Map<string, Release[]>();
  for (const r of releases) {
    const key = r.artist || "Unknown Artist";
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const entries = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  const toggleSelect = (artist: string) => {
    setSelected((prev) => {
      const next = prev.includes(artist) ? prev.filter((a) => a !== artist) : [...prev, artist];
      if (next.length > 0 && !targetName) setTargetName(next[0]);
      if (next.length === 0) setTargetName("");
      return next;
    });
  };

  const handleConfirmMerge = () => {
    const clean = targetName.trim();
    if (selected.length < 2 || !clean || !onMergeArtists) return;
    onMergeArtists(selected, clean);
    setSelected([]);
    setTargetName("");
    setMergeMode(false);
  };

  return (
    <section className="lib-scroll-stage">
      {onMergeArtists && (
        <div className="playlist-create-row" style={{ flexWrap: "wrap", gap: 8 }}>
          <button
            className={mergeMode ? "pill-white-btn" : "ghost-btn"}
            onClick={() => {
              setMergeMode((m) => !m);
              setSelected([]);
              setTargetName("");
            }}
          >
            {mergeMode ? "Готово" : "Об'єднати артистів"}
          </button>
          {mergeMode && (
            <>
              <span className="muted" style={{ fontSize: 12 }}>
                Вибрано: {selected.length} (напр. Dymna Sumish + Димна Суміш)
              </span>
              {selected.length >= 2 && (
                <>
                  <input
                    value={targetName}
                    onChange={(e) => setTargetName(e.target.value)}
                    placeholder="Єдина назва артиста..."
                    style={{ maxWidth: 240 }}
                    onKeyDown={(e) => e.key === "Enter" && handleConfirmMerge()}
                  />
                  <button className="pill-white-btn" onClick={handleConfirmMerge}>
                    Злити в «{targetName.trim() || "..."}»
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      <div className="entity-grid">
        {entries.map(([artist, items]) => {
          const tracksTotal = items.reduce((acc, r) => acc + r.track_count, 0);
          const isSel = selected.includes(artist);
          return (
            <button
              key={artist}
              className={`entity-card ${isSel ? "is-selected-card" : ""}`}
              onClick={() => (mergeMode ? toggleSelect(artist) : onOpenArtist(artist))}
            >
              <div className="entity-art is-round">
                <AlbumCover coverPath={items[0]?.cover_path} title={artist} />
                {mergeMode && (
                  <span className={`lib-check-badge ${isSel ? "is-checked" : ""}`}>
                    {isSel ? "✓" : ""}
                  </span>
                )}
              </div>
              <strong className="truncate">{artist}</strong>
              <span className="muted">
                {items.length} алб. · {tracksTotal} треків
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
});
