import { useEffect, useState } from "react";
import { ArrowUp, Check, Folder, FolderOpen, X } from "lucide-react";
import { api } from "../api";

interface MobileFolderPickerModalProps {
  open: boolean;
  title: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

const QUICK_ANDROID_PATHS = [
  { label: "Music", path: "/storage/emulated/0/Music" },
  { label: "Download", path: "/storage/emulated/0/Download" },
  { label: "Audio", path: "/storage/emulated/0/Audio" },
  { label: "Пам'ять телефону", path: "/storage/emulated/0" },
];

export function MobileFolderPickerModal({
  open,
  title,
  onSelect,
  onClose,
}: MobileFolderPickerModalProps) {
  const [currentPath, setCurrentPath] = useState("/storage/emulated/0/Music");
  const [manualPath, setManualPath] = useState("/storage/emulated/0/Music");
  const [subdirs, setSubdirs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void api
      .listDirectorySubdirs(currentPath)
      .then((list) => {
        if (!cancelled) setSubdirs(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setSubdirs([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    setManualPath(currentPath);
    return () => {
      cancelled = true;
    };
  }, [open, currentPath]);

  if (!open) return null;

  const goParent = () => {
    const cleaned = currentPath.replace(/\/+$/, "");
    const idx = cleaned.lastIndexOf("/");
    if (idx > 0) {
      setCurrentPath(cleaned.slice(0, idx));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="mobile-folder-modal" onClick={(e) => e.stopPropagation()}>
        <header className="fx-header">
          <div className="fx-title-wrap">
            <FolderOpen size={17} />
            <div>
              <h2>{title}</h2>
              <span className="mono truncate">{currentPath}</span>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className="mobile-folder-body">
          <div className="mobile-folder-chips">
            {QUICK_ANDROID_PATHS.map((q) => (
              <button
                key={q.path}
                className={currentPath === q.path ? "active" : ""}
                onClick={() => setCurrentPath(q.path)}
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="mobile-folder-input-row">
            <input
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && manualPath.trim()) {
                  setCurrentPath(manualPath.trim());
                }
              }}
              placeholder="/storage/emulated/0/Music"
            />
            <button onClick={goParent} title="На рівень вище">
              <ArrowUp size={15} />
            </button>
          </div>

          <div className="mobile-folder-list">
            {loading ? (
              <div className="status-banner">Читання папок...</div>
            ) : subdirs.length === 0 ? (
              <div className="status-banner">
                Немає підпапок (або натисніть «Обрати цю папку», щоб просканувати поточну).
              </div>
            ) : (
              subdirs.map((sub) => {
                const name = sub.split("/").filter(Boolean).pop() ?? sub;
                return (
                  <button
                    key={sub}
                    className="mobile-folder-item"
                    onClick={() => setCurrentPath(sub)}
                  >
                    <Folder size={16} />
                    <span className="truncate">{name}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <footer className="mobile-folder-footer">
          <button className="fx-reset-btn" onClick={onClose}>
            Скасувати
          </button>
          <button
            className="pill-white-btn"
            onClick={() => {
              const chosen = manualPath.trim() || currentPath;
              if (chosen) onSelect(chosen);
            }}
          >
            <Check size={14} />
            <span>Обрати цю папку</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
