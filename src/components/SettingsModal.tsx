import { useRef, useState } from "react";
import { api } from "../api";
import {
  Check,
  Download,
  FolderOpen,
  FolderPlus,
  Gamepad2,
  Minimize2,
  Palette,
  Radio,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import type {
  AnimationSpeed,
  AppLanguage,
  AppSettings,
  CatalogIndexMode,
  ColorAlgo,
  CornerStyle,
  CoverScraperSource,
  CustomThemeTokens,
  IconPack,
  LayoutMode,
  ReplayGainMode,
  SpineStyle,
  TimelineMode,
  UiDensity,
  VinylSide,
  YtProvider,
} from "../types";
import {
  exportThemeJson,
  FONT_PRESETS,
  parseThemeJson,
  THEME_PRESETS,
} from "../utils/themes";

type SettingsTab = "appearance" | "motion" | "library" | "ytmusic" | "advanced";

interface SettingsModalProps {
  settings: AppSettings;
  speed: number;
  scanning: boolean;
  hasDetail: boolean;
  libraryFolders: string[];
  ignoredFolders: string[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetSettings: () => void;
  onAddFolder: () => void;
  onRescanFolder: (path: string) => void;
  onRescanAllFolders: () => void;
  onRemoveFolder: (path: string) => void;
  onAddIgnoredFolder: () => void;
  onRemoveIgnoredFolder: (path: string) => void;
  onExportBackup: () => void;
  onImportBackup: () => void;
  onClearLibrary: () => void;
  onOpenTools: () => void;
  onOpenEditor: () => void;
  onHideToTray: () => void;
  onSpeed: (speed: number) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

const TABS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: "appearance", label: "Теми й вигляд", icon: Palette },
  { id: "motion", label: "Анімації й вініл", icon: Sparkles },
  { id: "library", label: "Бібліотека", icon: FolderOpen },
  { id: "ytmusic", label: "YT Music", icon: Radio },
  { id: "advanced", label: "Розширені", icon: Sliders },
];

const CUSTOM_TOKEN_FIELDS: { key: keyof CustomThemeTokens; label: string }[] = [
  { key: "bg", label: "Фон застосунку (--bg)" },
  { key: "surface", label: "Поверхні (--surface)" },
  { key: "surfaceElev", label: "Картки (--surface-elev)" },
  { key: "dockBg", label: "Нижній док (--dock-bg)" },
  { key: "text", label: "Основний текст (--text)" },
  { key: "muted", label: "Вторинний текст (--muted)" },
  { key: "accent", label: "Акцент (--accent)" },
  { key: "border", label: "Межі (--border)" },
];

export function SettingsModal({
  settings,
  speed,
  scanning,
  hasDetail,
  libraryFolders,
  ignoredFolders,
  onUpdateSettings,
  onResetSettings,
  onAddFolder,
  onRescanFolder,
  onRescanAllFolders,
  onRemoveFolder,
  onAddIgnoredFolder,
  onRemoveIgnoredFolder,
  onExportBackup,
  onImportBackup,
  onClearLibrary,
  onOpenTools,
  onOpenEditor,
  onHideToTray,
  onSpeed,
  onToast,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [themeEditorMode, setThemeEditorMode] = useState<"easy" | "advanced">("easy");
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsText, setLogsText] = useState("");
  const [logPath, setLogPath] = useState("");
  const themeImportRef = useRef<HTMLInputElement | null>(null);

  const loadDiagnosticsLogs = async () => {
    try {
      const [p, txt] = await Promise.all([api.getLogFilePath(), api.getRecentLogs(120)]);
      setLogPath(p);
      setLogsText(txt || "(лог порожній)");
      setLogsOpen(true);
    } catch (e) {
      onToast(`Не вдалося прочитати логи: ${String(e)}`);
    }
  };

  const handleExportTheme = () => {
    const json = exportThemeJson(settings);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `soundical-theme-${settings.theme}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast("Тему експортовано в JSON");
  };

  const handleImportThemeFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const patch = parseThemeJson(String(reader.result ?? ""));
        onUpdateSettings(patch);
        onToast("Тему успішно імпортовано");
      } catch {
        onToast("Некоректний файл теми JSON");
      }
    };
    reader.readAsText(file);
  };

  const setCustomToken = (key: keyof CustomThemeTokens, val: string) => {
    onUpdateSettings({
      customTokens: { ...settings.customTokens, [key]: val },
    });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="settings-studio-modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-header">
          <div>
            <h2 className="modal-title">Налаштування Soundical</h2>
            <p className="modal-sub">Теми (Easy / Advanced), папки, YT Music, трей</p>
          </div>
          <button className="circle-ghost-btn" onClick={onClose} title="Закрити (Esc)">
            <X size={16} strokeWidth={2} />
          </button>
        </header>

        <div className="settings-studio-layout">
          <nav className="settings-nav">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  className={`settings-nav-btn ${tab === t.id ? "active" : ""}`}
                  onClick={() => setTab(t.id)}
                >
                  <Icon size={15} strokeWidth={1.85} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="settings-content">
            {tab === "appearance" && (
              <>
                <div className="settings-row-inline">
                  <div className="settings-segmented">
                    <button
                      className={themeEditorMode === "easy" ? "active-pill" : ""}
                      onClick={() => setThemeEditorMode("easy")}
                    >
                      Easy редактор
                    </button>
                    <button
                      className={themeEditorMode === "advanced" ? "active-pill" : ""}
                      onClick={() => setThemeEditorMode("advanced")}
                    >
                      Advanced редактор (CSS / Шрифти)
                    </button>
                  </div>
                </div>

                {themeEditorMode === "easy" ? (
                  <>
                    <div className="settings-label">Глобальні теми</div>
                    <div className="theme-grid">
                      {THEME_PRESETS.map((preset) => {
                        const active = settings.theme === preset.id;
                        return (
                          <button
                            key={preset.id}
                            className={`theme-card ${active ? "active" : ""}`}
                            onClick={() => onUpdateSettings({ theme: preset.id })}
                          >
                            <div className="theme-swatches">
                              {preset.previewSwatches.map((hex, i) => (
                                <span key={i} style={{ background: hex }} />
                              ))}
                              {active && (
                                <i className="theme-check">
                                  <Check size={11} strokeWidth={3} />
                                </i>
                              )}
                            </div>
                            <strong>{preset.name}</strong>
                            <small>{preset.tagline}</small>
                          </button>
                        );
                      })}
                    </div>

                    <div className="settings-divider" />

                    <div className="settings-row-inline">
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.useAlbumAccent}
                          onChange={(e) => onUpdateSettings({ useAlbumAccent: e.target.checked })}
                        />
                        <span>Динамічний акцент із обкладинки альбому</span>
                      </label>
                      {!settings.useAlbumAccent && (
                        <input
                          type="color"
                          value={settings.customAccentHex}
                          onChange={(e) => onUpdateSettings({ customAccentHex: e.target.value })}
                          title="Власний акцентний колір"
                        />
                      )}
                    </div>

                    <div className="settings-grid-3">
                      <label className="sheet-field">
                        <span>Мова / Language</span>
                        <select
                          value={settings.language ?? "uk"}
                          onChange={(e) =>
                            onUpdateSettings({ language: e.target.value as AppLanguage })
                          }
                        >
                          <option value="uk">Українська</option>
                          <option value="en">English</option>
                        </select>
                      </label>

                      <label className="sheet-field">
                        <span>Шрифт / Font</span>
                        <select
                          value={settings.fontFamily}
                          onChange={(e) => onUpdateSettings({ fontFamily: e.target.value })}
                        >
                          {FONT_PRESETS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="sheet-field">
                        <span>Стиль іконок</span>
                        <select
                          value={settings.iconPack ?? "apple"}
                          onChange={(e) =>
                            onUpdateSettings({ iconPack: e.target.value as IconPack })
                          }
                        >
                          <option value="apple">Apple (SF Thin)</option>
                          <option value="material">Google Material</option>
                        </select>
                      </label>
                    </div>

                    <div className="settings-grid-2">
                      <label className="sheet-field">
                        <span>Алгоритм кольору обкладинок</span>
                        <select
                          value={settings.colorAlgo ?? "histogram"}
                          onChange={(e) =>
                            onUpdateSettings({ colorAlgo: e.target.value as ColorAlgo })
                          }
                        >
                          <option value="histogram">1. Гістограма (Розумний)</option>
                          <option value="vibrant">2. Яскравий акцент (Vibrant)</option>
                          <option value="dominant">3. Домінуючий (Медіана площі)</option>
                          <option value="pastel">4. Пастельний (М&apos;який)</option>
                          <option value="deep">5. Глибокий (Кінематографічний)</option>
                        </select>
                      </label>

                      <label className="sheet-field">
                        <span>Режим розкладки (Desktop / Android)</span>
                        <select
                          value={settings.layoutMode}
                          onChange={(e) =>
                            onUpdateSettings({ layoutMode: e.target.value as LayoutMode })
                          }
                        >
                          <option value="auto">Авто (за шириною вікна)</option>
                          <option value="desktop">Завжди Desktop</option>
                          <option value="mobile">Android / Mobile</option>
                        </select>
                      </label>
                    </div>

                    <div className="settings-grid-2">
                      <label className="sheet-field">
                        <span>Порядок альбому (04 / 07)</span>
                        <select
                          value={settings.catalogIndexMode}
                          onChange={(e) =>
                            onUpdateSettings({
                              catalogIndexMode: e.target.value as CatalogIndexMode,
                            })
                          }
                        >
                          <option value="always">Завжди показувати</option>
                          <option value="auto_hide">Ховати після пересування</option>
                          <option value="off">Вимкнено</option>
                        </select>
                      </label>

                      <label className="sheet-field">
                        <span>Стиль корінців</span>
                        <select
                          value={settings.spineStyle}
                          onChange={(e) =>
                            onUpdateSettings({ spineStyle: e.target.value as SpineStyle })
                          }
                        >
                          <option value="vibrant">Яскравий</option>
                          <option value="matte">Матовий темний</option>
                          <option value="minimal">Мінімалізм</option>
                        </select>
                      </label>

                      <label className="sheet-field">
                        <span>Таймлайн під полицею</span>
                        <select
                          value={settings.timelineMode ?? "years"}
                          onChange={(e) =>
                            onUpdateSettings({
                              timelineMode: e.target.value as TimelineMode,
                            })
                          }
                        >
                          <option value="years">Роки виходу (за замовчуванням)</option>
                          <option value="alphabet">Алфавіт (А–Я)</option>
                          <option value="index">Номери (1, 2, 3…)</option>
                          <option value="off">Приховати таймлайн</option>
                        </select>
                      </label>
                    </div>

                    {settings.catalogIndexMode === "auto_hide" && (
                      <label className="settings-slider">
                        <span>Ховати порядок альбому через · {settings.catalogIndexHideDelaySec.toFixed(1)} с</span>
                        <input
                          type="range"
                          min={0.5}
                          max={6}
                          step={0.5}
                          value={settings.catalogIndexHideDelaySec}
                          onChange={(e) =>
                            onUpdateSettings({ catalogIndexHideDelaySec: Number(e.target.value) })
                          }
                        />
                      </label>
                    )}

                    <div className="settings-grid-2">
                      <label className="sheet-field">
                        <span>Кути елементів</span>
                        <select
                          value={settings.cornerStyle}
                          onChange={(e) =>
                            onUpdateSettings({ cornerStyle: e.target.value as CornerStyle })
                          }
                        >
                          <option value="sharp">Гострі</option>
                          <option value="rounded">Збалансовані</option>
                          <option value="soft">М’які</option>
                        </select>
                      </label>
                      <label className="sheet-field">
                        <span>Щільність UI</span>
                        <select
                          value={settings.uiDensity}
                          onChange={(e) =>
                            onUpdateSettings({ uiDensity: e.target.value as UiDensity })
                          }
                        >
                          <option value="compact">Компактна</option>
                          <option value="balanced">Збалансована</option>
                          <option value="airy">Простора</option>
                        </select>
                      </label>
                    </div>

                    <div className="settings-grid-2">
                      <label className="settings-slider">
                        <span>Ширина корінця · {settings.spineWidth}px</span>
                        <input
                          type="range"
                          min={34}
                          max={52}
                          value={settings.spineWidth}
                          onChange={(e) => onUpdateSettings({ spineWidth: Number(e.target.value) })}
                        />
                      </label>
                      <label className="settings-slider">
                        <span>Інтенсивність підсвітки Cover Flow · {settings.washIntensity}%</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={settings.washIntensity}
                          onChange={(e) =>
                            onUpdateSettings({ washIntensity: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>

                    <div className="settings-grid-2">
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.showSpineThumbnails}
                          onChange={(e) =>
                            onUpdateSettings({ showSpineThumbnails: e.target.checked })
                          }
                        />
                        <span>Міні-обкладинки на корінцях</span>
                      </label>
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.showStickers}
                          onChange={(e) => onUpdateSettings({ showStickers: e.target.checked })}
                        />
                        <span>Показувати стікери й лейбли</span>
                      </label>
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.showGenresAndEditions ?? true}
                          onChange={(e) =>
                            onUpdateSettings({ showGenresAndEditions: e.target.checked })
                          }
                        />
                        <span>Показувати жанри та видання</span>
                      </label>
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.showTrackCount ?? true}
                          onChange={(e) =>
                            onUpdateSettings({ showTrackCount: e.target.checked })
                          }
                        />
                        <span>Показувати кількість треків</span>
                      </label>
                      <label className="toggle-row">
                        <input
                          type="checkbox"
                          checked={settings.showTimelineScrubber}
                          onChange={(e) =>
                            onUpdateSettings({ showTimelineScrubber: e.target.checked })
                          }
                        />
                        <span>Шкала-хвиля під полицею</span>
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="settings-row-inline">
                      <span className="settings-label">Токени кольорів</span>
                      <div className="settings-segmented">
                        <button onClick={() => onUpdateSettings({ customTokens: {} })}>
                          Скинути кольори
                        </button>
                        <button onClick={handleExportTheme}>
                          <Download size={13} />
                          <span>Експорт JSON</span>
                        </button>
                        <input
                          ref={themeImportRef}
                          type="file"
                          accept=".json,application/json"
                          hidden
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImportThemeFile(f);
                            e.target.value = "";
                          }}
                        />
                        <button onClick={() => themeImportRef.current?.click()}>
                          <Upload size={13} />
                          <span>Імпорт JSON</span>
                        </button>
                      </div>
                    </div>

                    <div className="token-grid">
                      {CUSTOM_TOKEN_FIELDS.map((field) => {
                        const val = settings.customTokens[field.key] ?? "";
                        return (
                          <label key={field.key} className="token-item">
                            <span>{field.label}</span>
                            <div className="inline-add">
                              <input
                                type="color"
                                value={val && val.startsWith("#") ? val : "#18181f"}
                                onChange={(e) => setCustomToken(field.key, e.target.value)}
                              />
                              <input
                                value={val}
                                onChange={(e) => setCustomToken(field.key, e.target.value)}
                                placeholder="Auto"
                                style={{ flex: 1, minWidth: 0 }}
                              />
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    <div className="settings-divider" />
                    <div className="settings-label">Шрифти та типографіка</div>

                    <div className="settings-grid-2">
                      <label className="sheet-field">
                        <span>Гарнітура</span>
                        <select
                          value={settings.fontFamily}
                          onChange={(e) => onUpdateSettings({ fontFamily: e.target.value })}
                        >
                          {FONT_PRESETS.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="sheet-field">
                        <span>Системний / свій шрифт (напр., IBM Plex Sans)</span>
                        <input
                          value={settings.customFontName}
                          onChange={(e) => onUpdateSettings({ customFontName: e.target.value })}
                          placeholder="Порожньо = обраний вище"
                        />
                      </label>
                    </div>

                    <div className="settings-grid-3">
                      <label className="settings-slider">
                        <span>Розмір шрифту · {settings.baseFontSize}px</span>
                        <input
                          type="range"
                          min={11}
                          max={16}
                          step={0.5}
                          value={settings.baseFontSize}
                          onChange={(e) =>
                            onUpdateSettings({ baseFontSize: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className="settings-slider">
                        <span>Товщина заголовків · {settings.headingWeight}</span>
                        <input
                          type="range"
                          min={500}
                          max={900}
                          step={100}
                          value={settings.headingWeight}
                          onChange={(e) =>
                            onUpdateSettings({ headingWeight: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className="settings-slider">
                        <span>Трекінг · {settings.letterSpacingEm.toFixed(2)}em</span>
                        <input
                          type="range"
                          min={-0.06}
                          max={0.12}
                          step={0.01}
                          value={settings.letterSpacingEm}
                          onChange={(e) =>
                            onUpdateSettings({ letterSpacingEm: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>

                    <div className="settings-divider" />
                    <div className="settings-label">Кастомний CSS (застосовується одразу)</div>
                    <textarea
                      className="custom-css-editor"
                      value={settings.customCss}
                      onChange={(e) => onUpdateSettings({ customCss: e.target.value })}
                      placeholder={`.spine-hero-card {\n  border: 1px solid rgba(255,255,255,0.2);\n}`}
                      spellCheck={false}
                    />
                  </>
                )}
              </>
            )}

            {tab === "motion" && (
              <>
                <div className="settings-label">Анімації інтерфейсу</div>
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={settings.animationsEnabled}
                    onChange={(e) => onUpdateSettings({ animationsEnabled: e.target.checked })}
                  />
                  <span>Увімкнути плавні анімації</span>
                </label>

                <label className="sheet-field" style={{ maxWidth: 260 }}>
                  <span>Темп анімацій</span>
                  <select
                    value={settings.animationSpeed}
                    disabled={!settings.animationsEnabled}
                    onChange={(e) =>
                      onUpdateSettings({ animationSpeed: e.target.value as AnimationSpeed })
                    }
                  >
                    <option value="snappy">Швидкий (Snappy)</option>
                    <option value="smooth">Плавний (Smooth)</option>
                    <option value="cinematic">Кінематографічний</option>
                  </select>
                </label>

                <div className="settings-divider" />
                <div className="settings-label">Вініл у Cover Flow</div>

                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={settings.coverFlowVinylEnabled}
                    onChange={(e) =>
                      onUpdateSettings({ coverFlowVinylEnabled: e.target.checked })
                    }
                  />
                  <span>Висувати й крутити вінілову платівку під час відтворення</span>
                </label>

                <div className="settings-field-block">
                  <span className="muted" style={{ fontSize: 12 }}>
                    З якого боку виїжджає платівка:
                  </span>
                  <div className="settings-segmented">
                    {(
                      [
                        { id: "left", label: "Зліва від обкладинки" },
                        { id: "right", label: "Справа від обкладинки" },
                      ] as { id: VinylSide; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        className={settings.coverFlowVinylSide === opt.id ? "active-pill" : ""}
                        disabled={!settings.coverFlowVinylEnabled}
                        onClick={() => onUpdateSettings({ coverFlowVinylSide: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {tab === "library" && (
              <>
                <div className="settings-row-inline">
                  <span className="settings-label">
                    Музичні папки ({libraryFolders.length})
                  </span>
                  <div className="settings-segmented">
                    <button onClick={onAddFolder} disabled={scanning}>
                      <FolderPlus size={14} />
                      <span>Додати папку</span>
                    </button>
                    <button
                      className="pill-white-btn"
                      onClick={onRescanAllFolders}
                      disabled={scanning || libraryFolders.length === 0}
                    >
                      <RefreshCw size={13} className={scanning ? "spin-icon" : ""} />
                      <span>{scanning ? "Сканування..." : "Рескан усіх"}</span>
                    </button>
                  </div>
                </div>

                <div className="folder-list">
                  {libraryFolders.length === 0 ? (
                    <div className="status-banner">
                      Ще не додано жодної папки. Натисніть «Додати папку» вище.
                    </div>
                  ) : (
                    libraryFolders.map((folder) => (
                      <div key={folder} className="folder-row">
                        <span className="mono truncate" title={folder}>
                          {folder}
                        </span>
                        <div className="folder-actions">
                          <button
                            onClick={() => onRescanFolder(folder)}
                            disabled={scanning}
                            title="Пересканувати цю папку"
                          >
                            <RefreshCw size={13} />
                            <span>Рескан</span>
                          </button>
                          <button
                            className="danger-icon-btn"
                            onClick={() => onRemoveFolder(folder)}
                            title="Видалити папку з бібліотеки"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="settings-divider" />

                <div className="settings-row-inline">
                  <span className="settings-label">
                    Ігноровані папки ({ignoredFolders.length})
                  </span>
                  <button onClick={onAddIgnoredFolder} disabled={scanning}>
                    <FolderPlus size={14} />
                    <span>Ігнорувати папку</span>
                  </button>
                </div>
                <p className="settings-hint">
                  Усі файли в цих папках і в усіх їхніх підпапках будуть ігноруватися при скануванні та вилучені з бібліотеки.
                </p>

                <div className="folder-list">
                  {ignoredFolders.length === 0 ? (
                    <div className="status-banner">
                      Немає ігнорованих папок.
                    </div>
                  ) : (
                    ignoredFolders.map((folder) => (
                      <div key={folder} className="folder-row">
                        <span className="mono truncate" title={folder}>
                          {folder}
                        </span>
                        <div className="folder-actions">
                          <button
                            className="danger-icon-btn"
                            onClick={() => onRemoveIgnoredFolder(folder)}
                            title="Прибрати зі списку ігнорування"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="settings-divider" />
                <div className="settings-grid-2">
                  <button onClick={onOpenTools} disabled={!hasDetail}>
                    <Wrench size={14} strokeWidth={1.9} />
                    <span>Теги, скрейпери, конвертер</span>
                  </button>
                  <button onClick={onOpenEditor} disabled={!hasDetail}>
                    <Palette size={14} strokeWidth={1.9} />
                    <span>Студія обкладинок і корінців</span>
                  </button>
                  <button onClick={onExportBackup}>
                    <Download size={14} strokeWidth={1.9} />
                    <span>Експорт резервної копії</span>
                  </button>
                  <button onClick={onImportBackup}>
                    <Upload size={14} strokeWidth={1.9} />
                    <span>Імпорт резервної копії</span>
                  </button>
                </div>

                <button
                  className="settings-danger-btn"
                  onClick={() => {
                    if (
                      confirm(
                        "Очистити індекс бібліотеки Soundical? Аудіофайли залишаться на диску."
                      )
                    ) {
                      onClearLibrary();
                    }
                  }}
                >
                  <Trash2 size={14} strokeWidth={1.9} />
                  <span>Очистити індекс бібліотеки</span>
                </button>
              </>
            )}

            {tab === "ytmusic" && (
              <>
                <div className="settings-label">Гібридна інтеграція YouTube Music</div>
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={settings.ytMusicEnabled}
                    onChange={(e) => onUpdateSettings({ ytMusicEnabled: e.target.checked })}
                  />
                  <span>Увімкнути вкладку YT Music (стрімінг + завантажувач + Premium)</span>
                </label>

                <label className="sheet-field">
                  <span>Джерело пошуку й аудіопотоків</span>
                  <select
                    value={settings.ytMusicProvider}
                    disabled={!settings.ytMusicEnabled}
                    onChange={(e) =>
                      onUpdateSettings({ ytMusicProvider: e.target.value as YtProvider })
                    }
                  >
                    <option value="auto">Auto (Piped API + локальний yt-dlp)</option>
                    <option value="ytdlp">Тільки локальний yt-dlp (потрібен для Premium cookies)</option>
                    <option value="piped">Тільки Piped API (Android + desktop)</option>
                  </select>
                </label>

                <label className="sheet-field">
                  <span>Адреса Piped інстансу</span>
                  <input
                    value={settings.ytMusicPipedInstance}
                    disabled={!settings.ytMusicEnabled}
                    onChange={(e) =>
                      onUpdateSettings({ ytMusicPipedInstance: e.target.value })
                    }
                    placeholder="https://pipedapi.kavin.rocks"
                  />
                </label>

                <div className="status-banner">
                  Вхід у YouTube Music Premium, перевірка сесії, закріплені треки та
                  завантаження в Opus (64/128/160 kbps) доступні у вкладці «YT Music → Акаунт і
                  Premium».
                </div>
              </>
            )}

            {tab === "advanced" && (
              <>
                <div className="settings-label">Системна інтеграція (Desktop / Трей / Медіа)</div>
                <div className="settings-row-inline">
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.minimizeToTray}
                      onChange={(e) => onUpdateSettings({ minimizeToTray: e.target.checked })}
                    />
                    <span>Ховати в системний трей при закритті вікна</span>
                  </label>
                  <button onClick={onHideToTray} title="Згорнути вікно в трей">
                    <Minimize2 size={13} />
                    <span>Сховати в трей зараз</span>
                  </button>
                </div>
                <div className="status-banner">
                  Мультимедіа-інтеграція активна: Linux MPRIS (D-Bus), Windows SMTC і Web Media
                  Session (апаратні клавіші Play/Pause/Next/Prev і метадані на екрані блокування).
                </div>

                <div className="settings-divider" />
                <div className="settings-label">Аудіо й розширені параметри</div>
                <div className="settings-grid-2">
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.gapless}
                      onChange={(e) => onUpdateSettings({ gapless: e.target.checked })}
                    />
                    <span>Безшовне відтворення (Gapless)</span>
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.showAudioStats}
                      onChange={(e) => onUpdateSettings({ showAudioStats: e.target.checked })}
                    />
                    <span>Показувати кодек і бітрейт</span>
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.autoFetchLyrics}
                      onChange={(e) => onUpdateSettings({ autoFetchLyrics: e.target.checked })}
                    />
                    <span>Автопошук текстів (LRCLIB)</span>
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.autoScanOnStart}
                      onChange={(e) => onUpdateSettings({ autoScanOnStart: e.target.checked })}
                    />
                    <span>Авторескан папок при старті</span>
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.gamepadEnabled}
                      onChange={(e) => onUpdateSettings({ gamepadEnabled: e.target.checked })}
                    />
                    <Gamepad2 size={14} className="muted" />
                    <span>Керування геймпадом</span>
                  </label>
                </div>

                <div className="settings-grid-2">
                  <label className="sheet-field">
                    <span>ReplayGain</span>
                    <select
                      value={settings.replayGainMode}
                      onChange={(e) =>
                        onUpdateSettings({ replayGainMode: e.target.value as ReplayGainMode })
                      }
                    >
                      <option value="off">Вимкнено</option>
                      <option value="track">За треком</option>
                      <option value="album">За альбомом</option>
                    </select>
                  </label>
                  <label className="sheet-field">
                    <span>Пріоритетний скрейпер обкладинок</span>
                    <select
                      value={settings.preferredScraper}
                      onChange={(e) =>
                        onUpdateSettings({
                          preferredScraper: e.target.value as CoverScraperSource,
                        })
                      }
                    >
                      <option value="all">Усі паралельно</option>
                      <option value="ytmusic">YouTube Music</option>
                      <option value="itunes">Apple Music / iTunes</option>
                      <option value="deezer">Deezer</option>
                      <option value="musicbrainz">MusicBrainz</option>
                    </select>
                  </label>
                </div>

                <label className="settings-slider">
                  <span>Швидкість відтворення · {speed.toFixed(2)}×</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.05}
                    value={speed}
                    onChange={(e) => onSpeed(Number(e.target.value))}
                  />
                </label>

                <div className="status-banner">
                  Клавіші: Space — Play/Pause · ←/→ — навігація · / — пошук · L — Now Playing · Esc — закрити
                </div>

                <div className="settings-divider" />
                <div className="settings-label">Журнал діагностики та обмеження кешу</div>
                <div className="settings-grid-2">
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={settings.loggingEnabled ?? true}
                      onChange={(e) => {
                        const on = e.target.checked;
                        onUpdateSettings({ loggingEnabled: on });
                        void api.setLoggingEnabled(on).catch(() => {});
                        onToast(on ? "Логування увімкнено (ліміт 512 KB)" : "Логування вимкнено");
                      }}
                    />
                    <span>Записувати логи (авто-ліміт 512 KB)</span>
                  </label>
                  <label className="sheet-field">
                    <span>Ліміт кешу обкладинок</span>
                    <select
                      value={settings.coverCacheLimitMb ?? 150}
                      onChange={(e) => {
                        const mb = Number(e.target.value);
                        onUpdateSettings({ coverCacheLimitMb: mb });
                        void api
                          .setCoverCacheLimitMb(mb)
                          .then((freed) =>
                            onToast(
                              freed > 0
                                ? `Ліміт ${mb} MB · очищено ${(freed / 1024 / 1024).toFixed(1)} MB`
                                : `Ліміт кешу встановлено: ${mb} MB`
                            )
                          )
                          .catch(() => {});
                      }}
                    >
                      <option value={50}>50 MB</option>
                      <option value={150}>150 MB</option>
                      <option value={300}>300 MB</option>
                      <option value={500}>500 MB</option>
                    </select>
                  </label>
                </div>
                <div className="settings-segmented">
                  <button onClick={() => void loadDiagnosticsLogs()}>
                    {logsOpen ? "Оновити логи" : "Показати останні логи"}
                  </button>
                  <button
                    onClick={() =>
                      void api
                        .clearLogs()
                        .then(() => {
                          setLogsText("(лог очищено)");
                          onToast("Лог очищено");
                        })
                        .catch(() => {})
                    }
                  >
                    Очистити лог
                  </button>
                  <button
                    onClick={() =>
                      void api
                        .clearCoverThumbCache()
                        .then((freed) =>
                          onToast(`Очищено кеш мініатюр: ${(freed / 1024 / 1024).toFixed(1)} MB`)
                        )
                        .catch(() => {})
                    }
                  >
                    Очистити кеш обкладинок
                  </button>
                  {logsOpen && (
                    <>
                      <button
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(logsText)
                            .then(() => onToast("Логи скопійовано"))
                            .catch(() => onToast("Не вдалося скопіювати"));
                        }}
                      >
                        Копіювати
                      </button>
                      <button onClick={() => setLogsOpen(false)}>Сховати</button>
                    </>
                  )}
                </div>
                {logsOpen && (
                  <>
                    {logPath && (
                      <div className="muted mono" style={{ fontSize: 11, wordBreak: "break-all" }}>
                        {logPath}
                      </div>
                    )}
                    <pre
                      className="custom-css-editor"
                      style={{ maxHeight: 190, overflow: "auto", whiteSpace: "pre-wrap", fontSize: 11 }}
                    >
                      {logsText}
                    </pre>
                  </>
                )}

                <button className="settings-reset-btn" onClick={onResetSettings}>
                  <RotateCcw size={13} />
                  <span>Скинути всі налаштування за замовчуванням</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
