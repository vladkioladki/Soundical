import type { AppSettings, CustomThemeTokens, ThemeId } from "../types";
import { setActiveColorAlgo } from "./albumColor";

export interface ThemePreset {
  id: ThemeId;
  name: string;
  tagline: string;
  isLight: boolean;
  previewSwatches: [string, string, string, string];
  themeColor: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "obsidian",
    name: "Obsidian Studio",
    tagline: "Матовий темний вугільно-графітовий",
    isLight: false,
    previewSwatches: ["#0b0b0e", "#16161c", "#ff6b3d", "#f4f4f6"],
    themeColor: "#0b0b0e",
  },
  {
    id: "amoled",
    name: "AMOLED Pure",
    tagline: "Абсолютно чорний для OLED-екранів",
    isLight: false,
    previewSwatches: ["#000000", "#0c0c0f", "#ff5e3a", "#ffffff"],
    themeColor: "#000000",
  },
  {
    id: "nord",
    name: "Nord",
    tagline: "Холодна арктична палітра Polar Night",
    isLight: false,
    previewSwatches: ["#2e3440", "#3b4252", "#88c0d0", "#eceff4"],
    themeColor: "#2e3440",
  },
  {
    id: "catppuccin",
    name: "Catppuccin Mocha",
    tagline: "М’який пастельно-оксамитовий темний",
    isLight: false,
    previewSwatches: ["#1e1e2e", "#28283c", "#cba6f7", "#cdd6f4"],
    themeColor: "#1e1e2e",
  },
  {
    id: "tokyonight",
    name: "Tokyo Night",
    tagline: "Неоново-сутінковий синьо-індиго",
    isLight: false,
    previewSwatches: ["#1a1b26", "#24283b", "#7aa2f7", "#c0caf5"],
    themeColor: "#1a1b26",
  },
  {
    id: "gruvbox",
    name: "Gruvbox Dark",
    tagline: "Теплий ретро-аналоговий графіт",
    isLight: false,
    previewSwatches: ["#1d2021", "#282828", "#fe8019", "#ebdbb2"],
    themeColor: "#1d2021",
  },
  {
    id: "rosepine",
    name: "Rosé Pine",
    tagline: "Приглушений трояндово-сливовий спокій",
    isLight: false,
    previewSwatches: ["#191724", "#26233a", "#ebbcba", "#e0def4"],
    themeColor: "#191724",
  },
  {
    id: "paper",
    name: "Paper Light",
    tagline: "Світлий друкарський аркуш і контрастне чорнило",
    isLight: true,
    previewSwatches: ["#f3f1ec", "#e8e4dc", "#d94f26", "#161618"],
    themeColor: "#f3f1ec",
  },
];

export const FONT_PRESETS: { id: string; label: string; stack: string }[] = [
  {
    id: "system",
    label: "System / SF Pro",
    stack: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, sans-serif',
  },
  {
    id: "inter",
    label: "Inter Clean",
    stack: '"Inter", "Segoe UI", system-ui, sans-serif',
  },
  {
    id: "serif",
    label: "Editorial Serif",
    stack: 'Georgia, "Times New Roman", serif',
  },
  {
    id: "mono",
    label: "JetBrains Mono",
    stack: '"JetBrains Mono", "SF Mono", ui-monospace, monospace',
  },
  {
    id: "grotesk",
    label: "Geometric Sans",
    stack: '"Space Grotesk", "Helvetica Neue", Arial, sans-serif',
  },
];

const TOKEN_VAR_MAP: Record<keyof CustomThemeTokens, string> = {
  bg: "--bg",
  surface: "--surface",
  surfaceElev: "--surface-elev",
  dockBg: "--dock-bg",
  text: "--text",
  muted: "--muted",
  accent: "--accent",
  border: "--border",
};

export function getThemePreset(id: ThemeId): ThemePreset {
  return THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
}

function ensureReadableAccent(hex: string, isLightTheme: boolean): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const n = parseInt(clean, 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (!isLightTheme && lum < 0.42) {
    const mix = Math.min(0.55, (0.48 - lum) * 1.35);
    r = Math.round(r + (255 - r) * mix);
    g = Math.round(g + (255 - g) * mix);
    b = Math.round(b + (255 - b) * mix);
  } else if (isLightTheme && lum > 0.65) {
    r = Math.round(r * 0.58);
    g = Math.round(g * 0.58);
    b = Math.round(b * 0.58);
  }
  const h = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

let lastCustomCss = "\0";
const lastCssVars = new Map<string, string>();
const lastDatasets = new Map<string, string>();

function setDatasetIfChanged(root: HTMLElement, key: string, val: string) {
  if (lastDatasets.get(key) !== val) {
    root.dataset[key] = val;
    lastDatasets.set(key, val);
  }
}

function setVarIfChanged(root: HTMLElement, name: string, val: string) {
  if (lastCssVars.get(name) !== val) {
    root.style.setProperty(name, val);
    lastCssVars.set(name, val);
  }
}

function removeVarIfPresent(root: HTMLElement, name: string) {
  if (lastCssVars.has(name)) {
    root.style.removeProperty(name);
    lastCssVars.delete(name);
  }
}

export function applySettingsToDom(
  settings: AppSettings,
  albumAccentHex?: string | null,
  isMobileViewport = false
): void {
  const root = document.documentElement;
  const preset = getThemePreset(settings.theme);
  const mobileUi =
    settings.layoutMode === "mobile" ||
    (settings.layoutMode === "auto" && isMobileViewport);

  setDatasetIfChanged(root, "theme", settings.theme);
  setDatasetIfChanged(root, "corners", settings.cornerStyle);
  setDatasetIfChanged(root, "density", settings.uiDensity);
  setDatasetIfChanged(root, "spineStyle", settings.spineStyle);
  setDatasetIfChanged(root, "iconPack", settings.iconPack || "apple");
  setDatasetIfChanged(root, "motion", settings.animationsEnabled ? settings.animationSpeed : "reduced");
  setDatasetIfChanged(root, "mobileUi", mobileUi ? "true" : "false");
  setActiveColorAlgo(settings.colorAlgo || "histogram");

  const animScale = !settings.animationsEnabled
    ? "0"
    : settings.animationSpeed === "snappy"
      ? "0.65"
      : settings.animationSpeed === "cinematic"
        ? "1.45"
        : "1";

  setVarIfChanged(root, "--anim-scale", animScale);
  setVarIfChanged(root, "--spine-w", `${Math.max(32, Math.min(54, settings.spineWidth))}px`);
  setVarIfChanged(
    root,
    "--wash-alpha",
    String(Math.max(0, Math.min(1, settings.washIntensity / 100)))
  );

  // Determine desired token overrides before mutating DOM to avoid redundant style recalcs
  const desiredTokens = new Map<string, string>();
  if (!settings.useAlbumAccent && settings.customAccentHex) {
    desiredTokens.set("--accent", settings.customAccentHex);
  } else if (settings.useAlbumAccent && albumAccentHex) {
    desiredTokens.set("--accent", ensureReadableAccent(albumAccentHex, preset.isLight));
  }
  if (settings.customTokens) {
    for (const [k, cssVar] of Object.entries(TOKEN_VAR_MAP) as [
      keyof CustomThemeTokens,
      string,
    ][]) {
      const val = settings.customTokens[k];
      if (val && val.trim()) {
        desiredTokens.set(cssVar, val.trim());
      }
    }
  }
  for (const cssVar of Object.values(TOKEN_VAR_MAP)) {
    const want = desiredTokens.get(cssVar);
    if (want !== undefined) setVarIfChanged(root, cssVar, want);
    else removeVarIfPresent(root, cssVar);
  }

  // Typography overrides
  const customFont = settings.customFontName.trim();
  const presetFont = FONT_PRESETS.find((f) => f.id === settings.fontFamily)?.stack ?? FONT_PRESETS[0].stack;
  setVarIfChanged(root, "--sans", customFont ? `"${customFont}", ${presetFont}` : presetFont);
  setVarIfChanged(root, "--base-font-size", `${Math.max(11, Math.min(16, settings.baseFontSize || 13))}px`);
  setVarIfChanged(root, "--heading-weight", String(Math.max(500, Math.min(900, settings.headingWeight || 800))));
  setVarIfChanged(
    root,
    "--heading-tracking",
    `${Number.isFinite(settings.letterSpacingEm) ? settings.letterSpacingEm : -0.02}em`
  );

  // Custom CSS injector (only writes DOM when content actually changes)
  const cssText = settings.customCss || "";
  if (cssText !== lastCustomCss) {
    lastCustomCss = cssText;
    let styleEl = document.getElementById("soundical-custom-css") as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "soundical-custom-css";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = cssText;
  }

  const nextThemeColor = settings.customTokens?.bg || preset.themeColor;
  let metaTheme = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (!metaTheme) {
    metaTheme = document.createElement("meta");
    metaTheme.name = "theme-color";
    document.head.appendChild(metaTheme);
  }
  if (metaTheme.content !== nextThemeColor) metaTheme.content = nextThemeColor;
}

export function exportThemeJson(settings: AppSettings): string {
  return JSON.stringify(
    {
      name: `Soundical-${settings.theme}`,
      theme: settings.theme,
      useAlbumAccent: settings.useAlbumAccent,
      customAccentHex: settings.customAccentHex,
      cornerStyle: settings.cornerStyle,
      uiDensity: settings.uiDensity,
      spineStyle: settings.spineStyle,
      spineWidth: settings.spineWidth,
      customTokens: settings.customTokens,
      fontFamily: settings.fontFamily,
      customFontName: settings.customFontName,
      baseFontSize: settings.baseFontSize,
      headingWeight: settings.headingWeight,
      letterSpacingEm: settings.letterSpacingEm,
      customCss: settings.customCss,
    },
    null,
    2
  );
}

export function parseThemeJson(raw: string): Partial<AppSettings> {
  const obj = JSON.parse(raw) as Partial<AppSettings>;
  const patch: Partial<AppSettings> = {};
  if (obj.theme) patch.theme = obj.theme;
  if (typeof obj.useAlbumAccent === "boolean") patch.useAlbumAccent = obj.useAlbumAccent;
  if (typeof obj.customAccentHex === "string") patch.customAccentHex = obj.customAccentHex;
  if (obj.cornerStyle) patch.cornerStyle = obj.cornerStyle;
  if (obj.uiDensity) patch.uiDensity = obj.uiDensity;
  if (obj.spineStyle) patch.spineStyle = obj.spineStyle;
  if (typeof obj.spineWidth === "number") patch.spineWidth = obj.spineWidth;
  if (obj.customTokens && typeof obj.customTokens === "object") {
    patch.customTokens = obj.customTokens;
  }
  if (typeof obj.fontFamily === "string") patch.fontFamily = obj.fontFamily;
  if (typeof obj.customFontName === "string") patch.customFontName = obj.customFontName;
  if (typeof obj.baseFontSize === "number") patch.baseFontSize = obj.baseFontSize;
  if (typeof obj.headingWeight === "number") patch.headingWeight = obj.headingWeight;
  if (typeof obj.letterSpacingEm === "number") patch.letterSpacingEm = obj.letterSpacingEm;
  if (typeof obj.customCss === "string") patch.customCss = obj.customCss;
  return patch;
}
