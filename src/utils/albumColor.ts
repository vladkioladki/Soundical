import { useEffect, useState } from "react";
import { resolveCoverUrl } from "../api";
import type { ColorAlgo, CustomExtras, Release } from "../types";

let activeColorAlgo: ColorAlgo = "histogram";
const algoListeners = new Set<() => void>();

export function setActiveColorAlgo(algo: ColorAlgo): void {
  if (activeColorAlgo === algo) return;
  activeColorAlgo = algo;
  for (const fn of algoListeners) fn();
}

export function getActiveColorAlgo(): ColorAlgo {
  return activeColorAlgo;
}

function useColorAlgoVersion(): ColorAlgo {
  const [algo, setAlgo] = useState<ColorAlgo>(activeColorAlgo);
  useEffect(() => {
    const cb = () => setAlgo(activeColorAlgo);
    algoListeners.add(cb);
    return () => {
      algoListeners.delete(cb);
    };
  }, []);
  return algo;
}

export interface AlbumTheme {
  spineBg: string;
  spineText: string;
  spineSubText: string;
  cardBg: string;
  cardText: string;
  cardSubText: string;
  backdropBg: string;
  washRgb: [number, number, number];
  isLight: boolean;
  hue: number;
  sat: number;
  light: number;
}

// Curated 16-color editorial spine palette inspired by the reference shelf
const EDITORIAL_SPINE_PALETTE = [
  "#a8e2dd", // seafoam mint
  "#e5dbd0", // warm cream
  "#c83e1d", // burnt orange
  "#7a1c2d", // deep burgundy
  "#b6d0e2", // soft slate blue
  "#e9e2d6", // linen parchment
  "#633da8", // royal violet
  "#e67e9d", // candy rose
  "#b9cde2", // ice steel blue
  "#c94318", // terracotta flame
  "#df7696", // bubblegum pink
  "#5b488e", // twilight indigo
  "#b8d4c5", // sage green
  "#d9a45b", // warm ochre
  "#2f5a9e", // cobalt blue
  "#8c3046", // plum crimson
];

const MAX_THEME_CACHE = 256;
const themeCache = new Map<string, AlbumTheme>();

function setThemeCached(key: string, value: AlbumTheme) {
  if (themeCache.has(key)) {
    themeCache.delete(key);
  } else if (themeCache.size >= MAX_THEME_CACHE) {
    const oldest = themeCache.keys().next().value;
    if (oldest !== undefined) themeCache.delete(oldest);
  }
  themeCache.set(key, value);
}

let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;

function getSharedSampleCtx(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement("canvas");
    sharedSampleCanvas.width = 24;
    sharedSampleCanvas.height = 24;
    sharedSampleCtx = sharedSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  return sharedSampleCtx;
}

const extractionQueue: Array<() => void> = [];
let activeExtractions = 0;
const MAX_CONCURRENT_EXTRACTIONS = 2;

function pumpExtractionQueue() {
  while (activeExtractions < MAX_CONCURRENT_EXTRACTIONS && extractionQueue.length > 0) {
    const job = extractionQueue.shift()!;
    activeExtractions++;
    const run = () => job();
    if (typeof window !== "undefined" && "requestIdleCallback" in window) {
      (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(run, { timeout: 120 });
    } else {
      setTimeout(run, 16);
    }
  }
}

function enqueueExtraction<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve) => {
    extractionQueue.push(() => {
      void fn()
        .then(resolve)
        .finally(() => {
          activeExtractions = Math.max(0, activeExtractions - 1);
          pumpExtractionQueue();
        });
    });
    pumpExtractionQueue();
  });
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function getCustomAlbumColor(
  release: { custom_extras_json?: string | null } | null | undefined
): string | null {
  const raw = release?.custom_extras_json;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CustomExtras;
    const hex = parsed?.color_hex?.trim();
    if (hex && /^#[0-9a-fA-F]{6}$/.test(hex)) {
      return hex.toLowerCase();
    }
  } catch {
    // ignore malformed extras JSON
  }
  return null;
}

export function buildThemeFromRgb(r: number, g: number, b: number): AlbumTheme {
  const [h, s, l] = rgbToHsl(r, g, b);
  const spineBg = rgbToHex(r, g, b);
  const lum = relativeLuminance(r, g, b);
  const isLight = lum > 0.36;
  const isNeutral = s < 0.12;

  // Keep achromatic (White Album / B&W / Black) cards crisp neutral slate instead of muddy brown/yellow
  const cardSat = isNeutral ? Math.min(0.06, s) : Math.min(0.68, Math.max(0.26, s * 0.92));
  const cardLit = isNeutral ? 0.16 : Math.min(0.29, Math.max(0.18, l * 0.52));
  const [cr, cg, cb] = hslToRgb(h, cardSat, cardLit);

  const bgSat = isNeutral ? Math.min(0.06, s) : Math.min(0.66, Math.max(0.28, s * 0.9));
  const bgLit = isNeutral ? 0.12 : Math.min(0.24, Math.max(0.15, l * 0.44));
  const [br, bg, bb] = hslToRgb(h, bgSat, bgLit);

  const washSat = isNeutral ? Math.min(0.08, s) : Math.min(0.82, Math.max(0.4, s));
  const washLit = isNeutral ? 0.24 : Math.min(0.42, Math.max(0.24, l * 0.72));
  const washRgb = hslToRgb(h, washSat, washLit);

  return {
    spineBg,
    spineText: isLight ? "#121215" : "#f7f7f9",
    spineSubText: isLight ? "rgba(18, 18, 21, 0.62)" : "rgba(247, 247, 249, 0.68)",
    cardBg: rgbToHex(cr, cg, cb),
    cardText: "#ffffff",
    cardSubText: "rgba(255, 255, 255, 0.72)",
    backdropBg: rgbToHex(br, bg, bb),
    washRgb,
    isLight,
    hue: h,
    sat: s,
    light: l,
  };
}

/**
 * Smooth spectrum sort key: chromatic covers ordered Red → Orange → Yellow → Green → Cyan → Blue → Violet → Magenta,
 * followed by achromatic covers ordered White → Silver → Gray → Black.
 */
export function getColorSortKey(theme: AlbumTheme): number {
  if (theme.sat < 0.13) {
    return 1000 + (1 - theme.light) * 100;
  }
  return theme.hue * 360 + (1 - theme.light) * 0.5;
}

export function getFallbackTheme(
  release: Pick<Release, "id" | "title" | "artist"> & { custom_extras_json?: string | null }
): AlbumTheme {
  const custom = getCustomAlbumColor(release);
  if (custom) {
    const [r, g, b] = hexToRgb(custom);
    return buildThemeFromRgb(r, g, b);
  }
  const idx =
    hashString(`${release.artist}::${release.title}::${release.id}`) %
    EDITORIAL_SPINE_PALETTE.length;
  const [r, g, b] = hexToRgb(EDITORIAL_SPINE_PALETTE[idx]);
  return buildThemeFromRgb(r, g, b);
}

function cacheKey(
  release: Pick<Release, "id" | "cover_path" | "custom_extras_json">,
  algo: ColorAlgo = activeColorAlgo
): string {
  const custom = getCustomAlbumColor(release) ?? "";
  return `${algo}:${release.id}:${release.cover_path ?? ""}:${custom}`;
}

/**
 * Multi-algorithm cover color extractor supporting 5 distinct modes:
 * 1. `histogram` — 12-bin HSL histogram with White/Black/Monochrome preservation (default).
 * 2. `vibrant`   — Highest-saturation colorful focal accent (Material You / Spotify feel).
 * 3. `dominant`  — Largest-area quantized 3D RGB bucket (true median surface color).
 * 4. `pastel`    — Soft editorial pastel normalization.
 * 5. `deep`      — Rich cinematic dark-toned extraction.
 */
function extractColorFromImage(
  src: string,
  algo: ColorAlgo
): Promise<[number, number, number] | null> {
  return enqueueExtraction(
    () =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.decoding = "async";
        img.onload = () => {
          try {
            const size = 24;
            const ctx = getSharedSampleCtx();
            if (!ctx) return resolve(null);
            ctx.clearRect(0, 0, size, size);
            ctx.drawImage(img, 0, 0, size, size);
            const { data } = ctx.getImageData(0, 0, size, size);

            let totalValid = 0;
            let allR = 0;
            let allG = 0;
            let allB = 0;
            let nearWhiteCount = 0;
            let nearBlackCount = 0;
            let chromaticCount = 0;

            const bins = Array.from({ length: 12 }, () => ({
              weight: 0,
              count: 0,
              r: 0,
              g: 0,
              b: 0,
            }));

            // For `dominant` (quantized 4x4x4 RGB cube) and `vibrant`
            const rgbBuckets = new Map<number, { count: number; r: number; g: number; b: number }>();
            let bestVibrantScore = -1;
            let vibR = 0;
            let vibG = 0;
            let vibB = 0;

            for (let i = 0; i < data.length; i += 4) {
              const a = data[i + 3];
              if (a < 180) continue;
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              totalValid++;
              allR += r;
              allG += g;
              allB += b;

              const [h, s, l] = rgbToHsl(r, g, b);
              if (l >= 0.86 && s <= 0.16) nearWhiteCount++;
              if (l <= 0.14 && s <= 0.22) nearBlackCount++;

              const qKey = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
              const bk = rgbBuckets.get(qKey);
              if (bk) {
                bk.count++;
                bk.r += r;
                bk.g += g;
                bk.b += b;
              } else {
                rgbBuckets.set(qKey, { count: 1, r, g, b });
              }

              if (s >= 0.16 && l >= 0.11 && l <= 0.89) {
                const idx = Math.floor(h * 12) % 12;
                const w = algo === "vibrant" ? 0.2 + s * s * 4.0 : 0.5 + s * 1.5;
                bins[idx].weight += w;
                bins[idx].count++;
                bins[idx].r += r * w;
                bins[idx].g += g * w;
                bins[idx].b += b * w;
                chromaticCount++;

                const vScore = s * (1 - Math.abs(l - 0.52) * 1.3);
                if (vScore > bestVibrantScore) {
                  bestVibrantScore = vScore;
                  vibR = r;
                  vibG = g;
                  vibB = b;
                }
              }
            }

            if (totalValid === 0) return resolve(null);

            // 1. White Album / Black Album detection shared across all modes (except pure vibrant if strong accent)
            if (nearWhiteCount / totalValid >= 0.62) {
              return resolve(algo === "deep" ? [216, 215, 212] : [236, 235, 232]);
            }

            let bestIdx = 0;
            for (let i = 1; i < 12; i++) {
              if (bins[i].weight > bins[bestIdx].weight) bestIdx = i;
            }

            if (
              algo !== "vibrant" &&
              nearBlackCount / totalValid >= 0.68 &&
              bins[bestIdx].count / totalValid < 0.14
            ) {
              return resolve([32, 33, 38]);
            }

            let outRgb: [number, number, number];
            if (algo === "dominant") {
              let topBucket = { count: 0, r: allR, g: allG, b: allB };
              for (const bk of rgbBuckets.values()) {
                if (bk.count > topBucket.count) topBucket = bk;
              }
              outRgb = [
                topBucket.r / Math.max(1, topBucket.count),
                topBucket.g / Math.max(1, topBucket.count),
                topBucket.b / Math.max(1, topBucket.count),
              ];
            } else if (algo === "vibrant" && bestVibrantScore > 0.25 && bins[bestIdx].weight > 0) {
              const bx = bins[bestIdx];
              outRgb = [
                (bx.r / bx.weight) * 0.7 + vibR * 0.3,
                (bx.g / bx.weight) * 0.7 + vibG * 0.3,
                (bx.b / bx.weight) * 0.7 + vibB * 0.3,
              ];
            } else if (chromaticCount / totalValid < 0.1 || bins[bestIdx].weight === 0) {
              const avgLum = (allR + allG + allB) / (3 * totalValid);
              outRgb = [avgLum, avgLum, avgLum];
            } else {
              const peakWeight = bins[bestIdx].weight;
              let sumW = bins[bestIdx].weight;
              let sumR = bins[bestIdx].r;
              let sumG = bins[bestIdx].g;
              let sumB = bins[bestIdx].b;
              for (const offset of [-1, 1]) {
                const nb = bins[(bestIdx + offset + 12) % 12];
                if (nb.weight >= peakWeight * 0.35) {
                  sumW += nb.weight;
                  sumR += nb.r;
                  sumG += nb.g;
                  sumB += nb.b;
                }
              }
              outRgb = [sumR / sumW, sumG / sumW, sumB / sumW];
            }

            if (algo === "pastel") {
              const [h, s, l] = rgbToHsl(outRgb[0], outRgb[1], outRgb[2]);
              return resolve(hslToRgb(h, Math.min(0.48, Math.max(0.18, s * 0.72)), Math.min(0.76, Math.max(0.56, l * 1.15))));
            }
            if (algo === "deep") {
              const [h, s, l] = rgbToHsl(outRgb[0], outRgb[1], outRgb[2]);
              return resolve(hslToRgb(h, Math.min(0.72, s * 1.05), Math.min(0.32, Math.max(0.14, l * 0.62))));
            }
            return resolve(outRgb);
          } catch {
            resolve(null);
          }
        };
        img.onerror = () => resolve(null);
        img.src = src;
      })
  );
}

async function resolveThemeForRelease(release: Release, algo: ColorAlgo = activeColorAlgo): Promise<AlbumTheme> {
  const key = cacheKey(release, algo);
  const cached = themeCache.get(key);
  if (cached) return cached;

  const custom = getCustomAlbumColor(release);
  if (custom) {
    const [r, g, b] = hexToRgb(custom);
    const theme = buildThemeFromRgb(r, g, b);
    setThemeCached(key, theme);
    return theme;
  }

  const fallback = getFallbackTheme(release);
  if (!release.cover_path) {
    setThemeCached(key, fallback);
    return fallback;
  }

  const src = await resolveCoverUrl(release.cover_path, true);
  if (!src) {
    setThemeCached(key, fallback);
    return fallback;
  }

  const rgb = await extractColorFromImage(src, algo);
  if (!rgb) {
    setThemeCached(key, fallback);
    return fallback;
  }

  const theme = buildThemeFromRgb(rgb[0], rgb[1], rgb[2]);
  setThemeCached(key, theme);
  return theme;
}

export function useAlbumTheme(release: Release | null | undefined): AlbumTheme {
  const algo = useColorAlgoVersion();
  const [theme, setTheme] = useState<AlbumTheme>(() => {
    if (!release) {
      const [r, g, b] = hexToRgb("#7a1c2d");
      return buildThemeFromRgb(r, g, b);
    }
    return themeCache.get(cacheKey(release, algo)) ?? getFallbackTheme(release);
  });

  useEffect(() => {
    if (!release) return;
    const key = cacheKey(release, algo);
    const cached = themeCache.get(key);
    if (cached) {
      setTheme(cached);
      return;
    }
    const custom = getCustomAlbumColor(release);
    if (custom) {
      const [r, g, b] = hexToRgb(custom);
      const t = buildThemeFromRgb(r, g, b);
      setThemeCached(key, t);
      setTheme(t);
      return;
    }
    setTheme(getFallbackTheme(release));
    let cancelled = false;
    void resolveThemeForRelease(release, algo).then((next) => {
      if (!cancelled) setTheme(next);
    });
    return () => {
      cancelled = true;
    };
  }, [release?.id, release?.cover_path, release?.custom_extras_json, algo]);

  return theme;
}

export function useAlbumThemes(releases: Release[]): Record<string, AlbumTheme> {
  const algo = useColorAlgoVersion();
  const [map, setMap] = useState<Record<string, AlbumTheme>>(() => {
    const init: Record<string, AlbumTheme> = {};
    for (const r of releases) {
      init[r.id] = themeCache.get(cacheKey(r, algo)) ?? getFallbackTheme(r);
    }
    return init;
  });

  const sig = `${algo}::${releases.map((r) => cacheKey(r, algo)).join("|")}`;

  useEffect(() => {
    let cancelled = false;
    const immediate: Record<string, AlbumTheme> = {};
    const pending: Release[] = [];
    for (const r of releases) {
      const cached = themeCache.get(cacheKey(r, algo));
      immediate[r.id] = cached ?? getFallbackTheme(r);
      if (!cached && (r.cover_path || getCustomAlbumColor(r))) pending.push(r);
    }
    setMap(immediate);

    if (pending.length === 0) return;

    void Promise.all(
      pending.map(async (r) => [r.id, await resolveThemeForRelease(r, algo)] as const)
    ).then((entries) => {
      if (cancelled) return;
      setMap((prev) => {
        const next = { ...prev };
        for (const [id, theme] of entries) {
          next[id] = theme;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [sig, algo]);

  return map;
}

/**
 * Computes color themes for the whole library lazily ONLY when `enabled` is true (i.e. when sorting by cover color).
 */
export function useAllAlbumThemes(releases: Release[], enabled: boolean): Record<string, AlbumTheme> {
  const algo = useColorAlgoVersion();
  const [map, setMap] = useState<Record<string, AlbumTheme>>({});
  const sig = enabled ? `${algo}::${releases.map((r) => cacheKey(r, algo)).join("|")}` : "";

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const immediate: Record<string, AlbumTheme> = {};
    const pending: Release[] = [];
    for (const r of releases) {
      const custom = getCustomAlbumColor(r);
      if (custom) {
        const [cr, cg, cb] = hexToRgb(custom);
        const t = buildThemeFromRgb(cr, cg, cb);
        setThemeCached(cacheKey(r, algo), t);
        immediate[r.id] = t;
        continue;
      }
      const cached = themeCache.get(cacheKey(r, algo));
      immediate[r.id] = cached ?? getFallbackTheme(r);
      if (!cached && r.cover_path) pending.push(r);
    }
    setMap(immediate);
    if (pending.length === 0) return;

    void Promise.all(
      pending.map(async (r) => [r.id, await resolveThemeForRelease(r, algo)] as const)
    ).then((entries) => {
      if (cancelled) return;
      setMap((prev) => {
        const next = { ...prev };
        for (const [id, theme] of entries) {
          next[id] = theme;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, sig, algo]);

  return map;
}
