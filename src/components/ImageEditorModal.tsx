import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  ArrowDown,
  ArrowUp,
  Circle,
  ClipboardPaste,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  ImagePlus,
  Layers,
  Lock,
  Merge,
  Minus,
  MousePointer2,
  PaintBucket,
  Paintbrush,
  Pipette,
  Redo2,
  RotateCcw,
  RotateCw,
  Square,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { resolveImageSrc } from "../api";
import type { CustomExtras, Release, Sticker } from "../types";

export type EditTarget = "cover" | "spine";

type ToolId =
  | "move"
  | "brush"
  | "eraser"
  | "fill"
  | "line"
  | "rect"
  | "circle"
  | "text"
  | "sticker"
  | "eyedropper";

type BlendMode =
  | "source-over"
  | "multiply"
  | "screen"
  | "overlay"
  | "soft-light"
  | "darken"
  | "lighten"
  | "difference";

type FontKey = "sans" | "serif" | "mono" | "impact";
type StickerStyle = "pill" | "round" | "hype" | "tape";

interface BaseLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BlendMode;
}

interface FillLayer extends BaseLayer {
  type: "fill";
  color: string;
  color2: string;
  gradient: boolean;
}

interface ImageLayer extends BaseLayer {
  type: "image";
  src: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  brightness: number;
  contrast: number;
  saturate: number;
  blur: number;
}

interface PaintLayer extends BaseLayer {
  type: "paint";
}

interface TextLayer extends BaseLayer {
  type: "text";
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
  font: FontKey;
  bold: boolean;
  outline: boolean;
  rotation: number;
}

interface StickerLayer extends BaseLayer {
  type: "sticker";
  label: string;
  color: string;
  style: StickerStyle;
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

type StudioLayer = FillLayer | ImageLayer | PaintLayer | TextLayer | StickerLayer;

interface HistorySnapshot {
  layers: StudioLayer[];
  activeLayerId: string | null;
  paintMap: Map<string, ImageData>;
}

interface ImageEditorModalProps {
  release: Release;
  stickers: Sticker[];
  initialTarget?: EditTarget;
  onSaveDataUrl: (target: EditTarget, dataUrl: string) => Promise<void> | void;
  onClose: () => void;
}

const FONT_STACK: Record<FontKey, string> = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "SF Mono", ui-monospace, monospace',
  impact: 'Impact, "Arial Black", system-ui, sans-serif',
};

const BLEND_OPTIONS: { value: BlendMode; label: string }[] = [
  { value: "source-over", label: "Звичайний" },
  { value: "multiply", label: "Множення" },
  { value: "screen", label: "Екран" },
  { value: "overlay", label: "Перекриття" },
  { value: "soft-light", label: "М’яке світло" },
  { value: "darken", label: "Затемнення" },
  { value: "lighten", label: "Освітлення" },
  { value: "difference", label: "Різниця" },
];

const BUILTIN_STAMPS: { label: string; color: string; style: StickerStyle }[] = [
  { label: "HI-RES", color: "#7aa2f7", style: "tape" },
  { label: "DELUXE", color: "#cba6f7", style: "pill" },
  { label: "LIMITED", color: "#e05a2b", style: "hype" },
  { label: "REMASTER", color: "#2a9d8f", style: "pill" },
  { label: "EXPLICIT", color: "#141417", style: "hype" },
  { label: "★", color: "#e9c46a", style: "round" },
];

const SWATCHES = [
  "#ffffff",
  "#ededee",
  "#8b8e96",
  "#2a2d35",
  "#09090b",
  "#e05a2b",
  "#e63946",
  "#f4a261",
  "#e9c46a",
  "#2a9d8f",
  "#457b9d",
  "#a78bfa",
];

const TOOLS: { id: ToolId; key: string; label: string; icon: typeof MousePointer2 }[] = [
  { id: "move", key: "V", label: "Переміщення / Оверлей", icon: MousePointer2 },
  { id: "brush", key: "B", label: "Пензель", icon: Paintbrush },
  { id: "eraser", key: "E", label: "Гумка", icon: Eraser },
  { id: "fill", key: "G", label: "Заливка", icon: PaintBucket },
  { id: "line", key: "L", label: "Лінія", icon: Minus },
  { id: "rect", key: "R", label: "Прямокутник", icon: Square },
  { id: "circle", key: "O", label: "Еліпс", icon: Circle },
  { id: "text", key: "T", label: "Текст", icon: Type },
  { id: "sticker", key: "S", label: "Стікер / Штамп", icon: Stamp },
  { id: "eyedropper", key: "I", label: "Піпетка", icon: Pipette },
];

function dimsForTarget(target: EditTarget): { w: number; h: number } {
  return target === "spine" ? { w: 220, h: 1024 } : { w: 1024, h: 1024 };
}

let layerSeq = 1;
const makeId = (prefix: string) => `${prefix}-${Date.now()}-${layerSeq++}`;

function parseSpinePath(extrasJson: string | null): string | null {
  if (!extrasJson) return null;
  try {
    return (JSON.parse(extrasJson) as CustomExtras).spine ?? null;
  } catch {
    return null;
  }
}

export function ImageEditorModal({
  release,
  stickers,
  initialTarget = "cover",
  onSaveDataUrl,
  onClose,
}: ImageEditorModalProps) {
  const [target, setTarget] = useState<EditTarget>(initialTarget);
  const { w: docW, h: docH } = dimsForTarget(target);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const paintCanvasesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const undoRef = useRef<HistorySnapshot[]>([]);
  const redoRef = useRef<HistorySnapshot[]>([]);

  const dragRef = useRef<{
    active: boolean;
    mode: "move" | "draw" | "shape";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    origX: number;
    origY: number;
    shapeSnapshot: ImageData | null;
  }>({
    active: false,
    mode: "draw",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    origX: 0,
    origY: 0,
    shapeSnapshot: null,
  });

  const [layers, setLayers] = useState<StudioLayer[]>([]);
  const [activeLayerId, setActiveLayerId] = useState<string | null>(null);
  const [tool, setTool] = useState<ToolId>("move");
  const [fgColor, setFgColor] = useState("#e05a2b");
  const [bgColor, setBgColor] = useState("#14151a");
  const [brushSize, setBrushSize] = useState(14);
  const [brushOpacity, setBrushOpacity] = useState(100);
  const [shapeFilled, setShapeFilled] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [dragOver, setDragOver] = useState(false);
  const [saving, setSaving] = useState(false);
  const [imgVersion, setImgVersion] = useState(0);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [statusMsg, setStatusMsg] = useState("Перетягніть фото, вставте Ctrl+V або додайте шар");
  const [customStampLabel, setCustomStampLabel] = useState("EDITION");
  const [customStampStyle, setCustomStampStyle] = useState<StickerStyle>("pill");

  const ensurePaintCanvas = useCallback(
    (id: string, width = docW, height = docH): HTMLCanvasElement => {
      let c = paintCanvasesRef.current.get(id);
      if (!c) {
        c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        paintCanvasesRef.current.set(id, c);
      } else if (c.width !== width || c.height !== height) {
        const next = document.createElement("canvas");
        next.width = width;
        next.height = height;
        next.getContext("2d")?.drawImage(c, 0, 0);
        paintCanvasesRef.current.set(id, next);
        return next;
      }
      return c;
    },
    [docW, docH]
  );

  const loadHtmlImage = useCallback((src: string) => {
    if (imageCacheRef.current.has(src)) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      imageCacheRef.current.set(src, img);
      setImgVersion((v) => v + 1);
    };
    img.src = src;
  }, []);

  const syncHistoryCounts = () => {
    setHistoryCounts({ undo: undoRef.current.length, redo: redoRef.current.length });
  };

  const captureSnapshot = useCallback((): HistorySnapshot => {
    const paintMap = new Map<string, ImageData>();
    for (const [id, c] of paintCanvasesRef.current.entries()) {
      const ctx = c.getContext("2d");
      if (ctx) paintMap.set(id, ctx.getImageData(0, 0, c.width, c.height));
    }
    return {
      layers: JSON.parse(JSON.stringify(layers)) as StudioLayer[],
      activeLayerId,
      paintMap,
    };
  }, [layers, activeLayerId]);

  const pushHistory = useCallback(() => {
    undoRef.current.push(captureSnapshot());
    if (undoRef.current.length > 20) undoRef.current.shift();
    redoRef.current = [];
    syncHistoryCounts();
  }, [captureSnapshot]);

  const applySnapshot = useCallback(
    (snap: HistorySnapshot) => {
      for (const [id, data] of snap.paintMap.entries()) {
        const c = ensurePaintCanvas(id, data.width, data.height);
        c.getContext("2d")?.putImageData(data, 0, 0);
      }
      setLayers(snap.layers);
      setActiveLayerId(snap.activeLayerId);
      syncHistoryCounts();
    },
    [ensurePaintCanvas]
  );

  const handleUndo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(captureSnapshot());
    applySnapshot(prev);
  }, [captureSnapshot, applySnapshot]);

  const handleRedo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(captureSnapshot());
    applySnapshot(next);
  }, [captureSnapshot, applySnapshot]);

  const initDocument = useCallback(
    async (nextTarget: EditTarget) => {
      const { w, h } = dimsForTarget(nextTarget);
      paintCanvasesRef.current.clear();
      undoRef.current = [];
      redoRef.current = [];
      syncHistoryCounts();

      const bgId = makeId("fill");
      const paintId = makeId("paint");
      const bgLayer: FillLayer = {
        id: bgId,
        name: "Фон",
        type: "fill",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
        color: nextTarget === "spine" ? "#1d1d24" : "#14151a",
        color2: nextTarget === "spine" ? "#3b1e29" : "#25141c",
        gradient: true,
      };
      const initLayers: StudioLayer[] = [bgLayer];

      const existingPath =
        nextTarget === "spine" ? parseSpinePath(release.custom_extras_json) : release.cover_path;
      if (existingPath) {
        const resolved = await resolveImageSrc(existingPath);
        if (resolved) {
          loadHtmlImage(resolved);
          initLayers.push({
            id: makeId("img"),
            name: nextTarget === "spine" ? "Корінець" : "Обкладинка",
            type: "image",
            visible: true,
            locked: false,
            opacity: 1,
            blendMode: "source-over",
            src: resolved,
            x: 0,
            y: 0,
            scale: 1,
            rotation: 0,
            flipX: false,
            flipY: false,
            brightness: 100,
            contrast: 100,
            saturate: 100,
            blur: 0,
          });
        }
      }

      if (nextTarget === "spine" && !existingPath) {
        initLayers.push({
          id: makeId("txt"),
          name: "Назва на корінці",
          type: "text",
          visible: true,
          locked: false,
          opacity: 1,
          blendMode: "source-over",
          text: `${release.title} — ${release.artist}`,
          x: w / 2,
          y: h / 2,
          size: 38,
          color: "#f5f5f7",
          font: "sans",
          bold: true,
          outline: false,
          rotation: 90,
        });
      }

      ensurePaintCanvas(paintId, w, h);
      initLayers.push({
        id: paintId,
        name: "Малювання 1",
        type: "paint",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
      });

      setLayers(initLayers);
      setActiveLayerId(initLayers[initLayers.length - 1].id);
      setStatusMsg(
        nextTarget === "spine"
          ? "Вертикальний корінець 220×1024px"
          : "Обкладинка 1024×1024px — можна додавати оверлеї та стікери"
      );
    },
    [release.cover_path, release.custom_extras_json, release.title, release.artist, ensurePaintCanvas, loadHtmlImage]
  );

  useEffect(() => {
    void initDocument(target);
  }, [target, initDocument]);

  const drawStickerShape = (
    ctx: CanvasRenderingContext2D,
    layer: StickerLayer
  ) => {
    ctx.save();
    ctx.translate(layer.x, layer.y);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.scale(layer.scale, layer.scale);
    ctx.font = `800 32px ${FONT_STACK.sans}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const metrics = ctx.measureText(layer.label);
    const padX = 28;
    const rw = Math.max(92, metrics.width + padX * 2);
    const rh = layer.style === "round" ? rw : 66;

    ctx.fillStyle = layer.color;
    ctx.beginPath();
    if (layer.style === "round") {
      ctx.arc(0, 0, rh / 2, 0, Math.PI * 2);
    } else if (layer.style === "pill") {
      ctx.roundRect(-rw / 2, -rh / 2, rw, rh, rh / 2);
    } else {
      ctx.roundRect(-rw / 2, -rh / 2, rw, rh, 10);
    }
    ctx.fill();

    if (layer.style === "tape" || layer.style === "hype") {
      ctx.strokeStyle = "rgba(255,255,255,0.4)";
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillText(layer.label, 0, 1);
    ctx.restore();
    return { w: rw * layer.scale, h: rh * layer.scale };
  };

  const renderLayerToCtx = useCallback(
    (ctx: CanvasRenderingContext2D, layer: StudioLayer, showSelection: boolean) => {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity));
      ctx.globalCompositeOperation = layer.blendMode;

      if (layer.type === "fill") {
        if (layer.gradient) {
          const grad = ctx.createLinearGradient(0, 0, docW, docH);
          grad.addColorStop(0, layer.color);
          grad.addColorStop(1, layer.color2);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = layer.color;
        }
        ctx.fillRect(0, 0, docW, docH);
      } else if (layer.type === "image") {
        const img = imageCacheRef.current.get(layer.src);
        if (img) {
          const baseScale = Math.max(docW / img.width, docH / img.height);
          const drawW = img.width * baseScale * layer.scale;
          const drawH = img.height * baseScale * layer.scale;
          ctx.translate(docW / 2 + layer.x, docH / 2 + layer.y);
          ctx.rotate((layer.rotation * Math.PI) / 180);
          ctx.scale(layer.flipX ? -1 : 1, layer.flipY ? -1 : 1);
          ctx.filter = `brightness(${layer.brightness}%) contrast(${layer.contrast}%) saturate(${layer.saturate}%) blur(${layer.blur}px)`;
          ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
          ctx.filter = "none";

          if (showSelection && layer.id === activeLayerId) {
            ctx.globalCompositeOperation = "source-over";
            ctx.globalAlpha = 1;
            ctx.setLineDash([10, 7]);
            ctx.strokeStyle = "#ff6b3d";
            ctx.lineWidth = 3;
            ctx.strokeRect(-drawW / 2, -drawH / 2, drawW, drawH);
          }
        }
      } else if (layer.type === "paint") {
        const pc = paintCanvasesRef.current.get(layer.id);
        if (pc) ctx.drawImage(pc, 0, 0);
      } else if (layer.type === "text") {
        ctx.translate(layer.x, layer.y);
        ctx.rotate((layer.rotation * Math.PI) / 180);
        ctx.font = `${layer.bold ? "800" : "500"} ${layer.size}px ${FONT_STACK[layer.font]}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (layer.outline) {
          ctx.lineWidth = Math.max(4, Math.round(layer.size * 0.14));
          ctx.strokeStyle = "rgba(0,0,0,0.85)";
          ctx.strokeText(layer.text, 0, 0);
        }
        ctx.fillStyle = layer.color;
        ctx.fillText(layer.text, 0, 0);

        if (showSelection && layer.id === activeLayerId) {
          const m = ctx.measureText(layer.text);
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = 1;
          ctx.setLineDash([8, 6]);
          ctx.strokeStyle = "#ff6b3d";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(-(m.width + 20) / 2, -(layer.size * 1.25) / 2, m.width + 20, layer.size * 1.25);
        }
      } else if (layer.type === "sticker") {
        const bounds = drawStickerShape(ctx, layer);
        if (showSelection && layer.id === activeLayerId) {
          ctx.globalCompositeOperation = "source-over";
          ctx.globalAlpha = 1;
          ctx.translate(layer.x, layer.y);
          ctx.rotate((layer.rotation * Math.PI) / 180);
          ctx.setLineDash([8, 6]);
          ctx.strokeStyle = "#ff6b3d";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(-bounds.w / 2 - 6, -bounds.h / 2 - 6, bounds.w + 12, bounds.h + 12);
        }
      }
      ctx.restore();
    },
    [docW, docH, activeLayerId]
  );

  const renderComposite = useCallback(
    (includeOverlays: boolean): HTMLCanvasElement | null => {
      const targetCanvas = includeOverlays
        ? canvasRef.current
        : document.createElement("canvas");
      if (!targetCanvas) return null;
      if (!includeOverlays) {
        targetCanvas.width = docW;
        targetCanvas.height = docH;
      }
      const ctx = targetCanvas.getContext("2d");
      if (!ctx) return null;
      ctx.clearRect(0, 0, docW, docH);
      for (const layer of layers) {
        if (!layer.visible) continue;
        renderLayerToCtx(ctx, layer, includeOverlays);
      }
      return targetCanvas;
    },
    [docW, docH, layers, renderLayerToCtx, imgVersion]
  );

  useEffect(() => {
    renderComposite(true);
  }, [renderComposite]);

  const addImageOverlayFromSrc = useCallback(
    (src: string, name = "Оверлей") => {
      pushHistory();
      loadHtmlImage(src);
      const id = makeId("img");
      const layer: ImageLayer = {
        id,
        name,
        type: "image",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
        src,
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        flipX: false,
        flipY: false,
        brightness: 100,
        contrast: 100,
        saturate: 100,
        blur: 0,
      };
      setLayers((prev) => [...prev, layer]);
      setActiveLayerId(id);
      setTool("move");
      setStatusMsg(`Додано шар "${name}"`);
    },
    [pushHistory, loadHtmlImage]
  );

  const readFileAsDataUrl = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        addImageOverlayFromSrc(reader.result, file.name.replace(/\.[^.]+$/, ""));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOpenPhoto = async () => {
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      const picked = await open({
        multiple: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const src = await resolveImageSrc(picked);
      if (src) addImageOverlayFromSrc(src, "Фото-оверлей");
      return;
    }
    fileRef.current?.click();
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            readFileAsDataUrl(blob);
          }
          break;
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === "Escape") {
        onClose();
        return;
      }
      const match = TOOLS.find((t) => t.key.toLowerCase() === e.key.toLowerCase());
      if (match) setTool(match.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleUndo, handleRedo, onClose]);

  const activeLayer = layers.find((l) => l.id === activeLayerId) ?? null;

  const updateLayer = (id: string, patch: Partial<StudioLayer>) => {
    setLayers((prev) =>
      prev.map((l) => (l.id === id ? ({ ...l, ...patch } as StudioLayer) : l))
    );
  };

  const addPaintLayer = () => {
    pushHistory();
    const id = makeId("paint");
    ensurePaintCanvas(id);
    const num = layers.filter((l) => l.type === "paint").length + 1;
    setLayers((prev) => [
      ...prev,
      {
        id,
        name: `Малювання ${num}`,
        type: "paint",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
      },
    ]);
    setActiveLayerId(id);
    setTool("brush");
  };

  const addTextLayer = (x = docW / 2, y = docH / 2) => {
    pushHistory();
    const id = makeId("txt");
    setLayers((prev) => [
      ...prev,
      {
        id,
        name: "Текст",
        type: "text",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
        text: release.title,
        x,
        y,
        size: target === "spine" ? 36 : 64,
        color: fgColor,
        font: "sans",
        bold: true,
        outline: true,
        rotation: target === "spine" ? 90 : 0,
      },
    ]);
    setActiveLayerId(id);
  };

  const addStickerLayer = (
    label: string,
    color: string,
    style: StickerStyle,
    x = docW / 2,
    y = docH / 2
  ) => {
    pushHistory();
    const id = makeId("stk");
    setLayers((prev) => [
      ...prev,
      {
        id,
        name: `Стікер: ${label}`,
        type: "sticker",
        visible: true,
        locked: false,
        opacity: 1,
        blendMode: "source-over",
        label,
        color,
        style,
        x,
        y,
        scale: target === "spine" ? 0.65 : 1,
        rotation: -6,
      },
    ]);
    setActiveLayerId(id);
  };

  const moveLayerOrder = (dir: -1 | 1) => {
    if (!activeLayerId) return;
    const idx = layers.findIndex((l) => l.id === activeLayerId);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= layers.length) return;
    pushHistory();
    const copy = [...layers];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    setLayers(copy);
  };

  const duplicateLayer = () => {
    if (!activeLayer) return;
    pushHistory();
    const id = makeId(activeLayer.type);
    const copy = JSON.parse(JSON.stringify(activeLayer)) as StudioLayer;
    copy.id = id;
    copy.name = `${activeLayer.name} (копія)`;
    if (copy.type === "paint") {
      const src = ensurePaintCanvas(activeLayer.id);
      const dst = ensurePaintCanvas(id);
      dst.getContext("2d")?.drawImage(src, 0, 0);
    } else if (copy.type === "image" || copy.type === "text" || copy.type === "sticker") {
      copy.x += 24;
      copy.y += 24;
    }
    const idx = layers.findIndex((l) => l.id === activeLayer.id);
    const next = [...layers];
    next.splice(idx + 1, 0, copy);
    setLayers(next);
    setActiveLayerId(id);
  };

  const mergeDown = () => {
    if (!activeLayer) return;
    const idx = layers.findIndex((l) => l.id === activeLayer.id);
    if (idx <= 0) return;
    pushHistory();
    const lower = layers[idx - 1];
    const mergedId = makeId("paint");
    const mergedCanvas = ensurePaintCanvas(mergedId);
    const ctx = mergedCanvas.getContext("2d");
    if (!ctx) return;
    renderLayerToCtx(ctx, lower, false);
    renderLayerToCtx(ctx, activeLayer, false);
    const newLayer: PaintLayer = {
      id: mergedId,
      name: `${lower.name} + ${activeLayer.name}`,
      type: "paint",
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: "source-over",
    };
    const next = [...layers];
    next.splice(idx - 1, 2, newLayer);
    setLayers(next);
    setActiveLayerId(mergedId);
    setStatusMsg("Шари об’єднано");
  };

  const deleteLayer = () => {
    if (!activeLayer || layers.length <= 1) return;
    pushHistory();
    const next = layers.filter((l) => l.id !== activeLayer.id);
    setLayers(next);
    setActiveLayerId(next[next.length - 1]?.id ?? null);
  };

  const canvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - rect.left) / rect.width) * docW),
      y: Math.round(((e.clientY - rect.top) / rect.height) * docH),
    };
  };

  const getWritablePaintLayerId = (): string => {
    if (activeLayer?.type === "paint" && !activeLayer.locked) return activeLayer.id;
    const unlockedPaint = [...layers].reverse().find((l) => l.type === "paint" && !l.locked);
    if (unlockedPaint) {
      setActiveLayerId(unlockedPaint.id);
      return unlockedPaint.id;
    }
    const id = makeId("paint");
    ensurePaintCanvas(id);
    const newLayer: PaintLayer = {
      id,
      name: `Малювання ${layers.filter((l) => l.type === "paint").length + 1}`,
      type: "paint",
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: "source-over",
    };
    setLayers((prev) => [...prev, newLayer]);
    setActiveLayerId(id);
    return id;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = canvasCoords(e);
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === "eyedropper") {
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx) {
        const px = ctx.getImageData(
          Math.max(0, Math.min(docW - 1, pt.x)),
          Math.max(0, Math.min(docH - 1, pt.y)),
          1,
          1
        ).data;
        const hex = `#${[px[0], px[1], px[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
        setFgColor(hex);
        setStatusMsg(`Колір взято: ${hex}`);
      }
      return;
    }

    if (tool === "fill") {
      pushHistory();
      if (activeLayer?.type === "fill" && !activeLayer.locked) {
        updateLayer(activeLayer.id, { color: fgColor, gradient: false });
      } else {
        const pid = getWritablePaintLayerId();
        const pc = ensurePaintCanvas(pid);
        const pctx = pc.getContext("2d");
        if (pctx) {
          pctx.globalAlpha = brushOpacity / 100;
          pctx.fillStyle = fgColor;
          pctx.fillRect(0, 0, docW, docH);
          pctx.globalAlpha = 1;
          renderComposite(true);
        }
      }
      return;
    }

    if (tool === "text") {
      addTextLayer(pt.x, pt.y);
      setTool("move");
      return;
    }

    if (tool === "sticker") {
      addStickerLayer(customStampLabel.trim().toUpperCase() || "TAG", fgColor, customStampStyle, pt.x, pt.y);
      setTool("move");
      return;
    }

    if (tool === "move") {
      if (activeLayer && !activeLayer.locked && (activeLayer.type === "image" || activeLayer.type === "text" || activeLayer.type === "sticker")) {
        pushHistory();
        dragRef.current = {
          active: true,
          mode: "move",
          startX: pt.x,
          startY: pt.y,
          lastX: pt.x,
          lastY: pt.y,
          origX: activeLayer.x,
          origY: activeLayer.y,
          shapeSnapshot: null,
        };
      }
      return;
    }

    // Brush / Eraser / Shapes draw on active paint layer
    pushHistory();
    const pid = getWritablePaintLayerId();
    const pc = ensurePaintCanvas(pid);
    const pctx = pc.getContext("2d");
    if (!pctx) return;

    if (tool === "brush" || tool === "eraser") {
      dragRef.current = {
        active: true,
        mode: "draw",
        startX: pt.x,
        startY: pt.y,
        lastX: pt.x,
        lastY: pt.y,
        origX: 0,
        origY: 0,
        shapeSnapshot: null,
      };
      pctx.save();
      pctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
      pctx.globalAlpha = brushOpacity / 100;
      pctx.fillStyle = fgColor;
      pctx.beginPath();
      pctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
      pctx.fill();
      pctx.restore();
      renderComposite(true);
    } else {
      dragRef.current = {
        active: true,
        mode: "shape",
        startX: pt.x,
        startY: pt.y,
        lastX: pt.x,
        lastY: pt.y,
        origX: 0,
        origY: 0,
        shapeSnapshot: pctx.getImageData(0, 0, docW, docH),
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = canvasCoords(e);
    setCursorPos(pt);
    if (!dragRef.current.active) return;

    if (dragRef.current.mode === "move" && activeLayer && (activeLayer.type === "image" || activeLayer.type === "text" || activeLayer.type === "sticker")) {
      updateLayer(activeLayer.id, {
        x: dragRef.current.origX + (pt.x - dragRef.current.startX),
        y: dragRef.current.origY + (pt.y - dragRef.current.startY),
      });
      return;
    }

    const pid = activeLayer?.type === "paint" ? activeLayer.id : getWritablePaintLayerId();
    const pc = ensurePaintCanvas(pid);
    const pctx = pc.getContext("2d");
    if (!pctx) return;

    if (dragRef.current.mode === "draw") {
      pctx.save();
      pctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
      pctx.globalAlpha = brushOpacity / 100;
      pctx.strokeStyle = fgColor;
      pctx.lineWidth = brushSize;
      pctx.lineCap = "round";
      pctx.lineJoin = "round";
      pctx.beginPath();
      pctx.moveTo(dragRef.current.lastX, dragRef.current.lastY);
      pctx.lineTo(pt.x, pt.y);
      pctx.stroke();
      pctx.restore();
      dragRef.current.lastX = pt.x;
      dragRef.current.lastY = pt.y;
      renderComposite(true);
    } else if (dragRef.current.mode === "shape" && dragRef.current.shapeSnapshot) {
      pctx.putImageData(dragRef.current.shapeSnapshot, 0, 0);
      pctx.save();
      pctx.globalAlpha = brushOpacity / 100;
      pctx.strokeStyle = fgColor;
      pctx.fillStyle = fgColor;
      pctx.lineWidth = Math.max(2, brushSize / 2);
      const sx = dragRef.current.startX;
      const sy = dragRef.current.startY;
      pctx.beginPath();
      if (tool === "line") {
        pctx.moveTo(sx, sy);
        pctx.lineTo(pt.x, pt.y);
        pctx.stroke();
      } else if (tool === "rect") {
        if (shapeFilled) pctx.fillRect(sx, sy, pt.x - sx, pt.y - sy);
        pctx.strokeRect(sx, sy, pt.x - sx, pt.y - sy);
      } else if (tool === "circle") {
        const rx = Math.abs(pt.x - sx) / 2;
        const ry = Math.abs(pt.y - sy) / 2;
        const cx = (sx + pt.x) / 2;
        const cy = (sy + pt.y) / 2;
        pctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        if (shapeFilled) pctx.fill();
        pctx.stroke();
      }
      pctx.restore();
      renderComposite(true);
    }
  };

  const onPointerUp = () => {
    dragRef.current.active = false;
    dragRef.current.shapeSnapshot = null;
  };

  const handleSave = async () => {
    const clean = renderComposite(false);
    if (!clean) return;
    setSaving(true);
    try {
      const dataUrl = clean.toDataURL("image/png");
      await onSaveDataUrl(target, dataUrl);
      onClose();
    } catch (err) {
      setStatusMsg(`Помилка збереження: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const topToBottomLayers = [...layers].reverse();
  const activeIdx = layers.findIndex((l) => l.id === activeLayerId);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="studio-modal" onClick={(e) => e.stopPropagation()}>
        {/* Strictly 2 sections: Cover Art & Side Cover */}
        <header className="studio-header">
          <div className="studio-targets">
            <button
              className={target === "cover" ? "active-pill" : ""}
              onClick={() => setTarget("cover")}
              title="Передня обкладинка (1024×1024)"
            >
              Обкладинка
            </button>
            <button
              className={target === "spine" ? "active-pill" : ""}
              onClick={() => setTarget("spine")}
              title="Бічний корінець коробки (220×1024)"
            >
              Корінець
            </button>
          </div>

          <div className="studio-top-actions">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) readFileAsDataUrl(file);
                e.target.value = "";
              }}
            />
            <button onClick={() => void handleOpenPhoto()} title="Додати фото-оверлей як новий шар">
              <ImagePlus size={14} strokeWidth={1.85} />
              <span>Додати фото</span>
            </button>
            <button onClick={() => setStatusMsg("Натисніть Ctrl+V щоб вставити картинку як новий шар")} title="Вставити з буфера (Ctrl+V)">
              <ClipboardPaste size={14} strokeWidth={1.85} />
            </button>
            <button onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))} title="Зменшити">
              <ZoomOut size={14} strokeWidth={1.85} />
            </button>
            <span className="studio-zoom-readout">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))} title="Збільшити">
              <ZoomIn size={14} strokeWidth={1.85} />
            </button>
            <button onClick={handleUndo} disabled={historyCounts.undo === 0} title="Скасувати (Ctrl+Z)">
              <Undo2 size={14} strokeWidth={1.85} />
            </button>
            <button onClick={handleRedo} disabled={historyCounts.redo === 0} title="Повторити (Ctrl+Y)">
              <Redo2 size={14} strokeWidth={1.85} />
            </button>
            <button onClick={() => void initDocument(target)} title="Скинути">
              Скинути
            </button>
            <button className="primary" disabled={saving} onClick={() => void handleSave()}>
              {saving ? "Збереження..." : "Зберегти"}
            </button>
            <button className="icon-x" onClick={onClose} title="Закрити (Esc)">
              <X size={16} strokeWidth={2} />
            </button>
          </div>
        </header>

        <div className="studio-workspace">
          {/* Paint.NET-style tool rail */}
          <nav className="studio-toolrail" aria-label="Інструменти">
            {TOOLS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  className={`studio-tool-btn ${tool === item.id ? "active" : ""}`}
                  onClick={() => setTool(item.id)}
                  title={`${item.label} (${item.key})`}
                >
                  <Icon size={17} strokeWidth={1.8} />
                </button>
              );
            })}
          </nav>

          {/* Center canvas stage */}
          <div
            className={`studio-stage ${dragOver ? "drag-over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file && file.type.startsWith("image/")) readFileAsDataUrl(file);
            }}
          >
            <div className="studio-checker" style={{ transform: `scale(${zoom})` }}>
              <canvas
                ref={canvasRef}
                width={docW}
                height={docH}
                className="studio-canvas"
                style={{
                  cursor: tool === "move" ? "grab" : tool === "text" ? "text" : "crosshair",
                }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
            </div>

            <div className="studio-statusbar">
              <span>
                {docW}×{docH}px{cursorPos ? ` · ${cursorPos.x}, ${cursorPos.y}` : ""}
              </span>
              <span className="truncate">{statusMsg}</span>
            </div>
          </div>

          {/* Right Inspector + Multi-Layer Panel */}
          <aside className="studio-inspector">
            {/* Colors */}
            <section className="studio-section">
              <div className="studio-sec-title">Колір</div>
              <div className="studio-color-row">
                <label className="studio-swatch-input">
                  <input type="color" value={fgColor} onChange={(e) => setFgColor(e.target.value)} />
                  <span>Основний</span>
                </label>
                <label className="studio-swatch-input">
                  <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} />
                  <span>Фон</span>
                </label>
              </div>
              <div className="swatch-grid">
                {SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    className={`swatch-btn ${fgColor.toLowerCase() === hex ? "active" : ""}`}
                    style={{ background: hex }}
                    onClick={() => {
                      setFgColor(hex);
                      if (activeLayer?.type === "text") updateLayer(activeLayer.id, { color: hex });
                      if (activeLayer?.type === "sticker") updateLayer(activeLayer.id, { color: hex });
                    }}
                    title={hex}
                  />
                ))}
              </div>
            </section>

            {/* Contextual Tool Options */}
            {(tool === "brush" || tool === "eraser" || tool === "line" || tool === "rect" || tool === "circle") && (
              <section className="studio-section">
                <div className="studio-sec-title">Пензель і фігури</div>
                <label className="studio-slider">
                  <span>Розмір · {brushSize}px</span>
                  <input type="range" min={2} max={120} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} />
                </label>
                <label className="studio-slider">
                  <span>Щільність · {brushOpacity}%</span>
                  <input type="range" min={10} max={100} value={brushOpacity} onChange={(e) => setBrushOpacity(Number(e.target.value))} />
                </label>
                {(tool === "rect" || tool === "circle") && (
                  <label className="toggle-row">
                    <input type="checkbox" checked={shapeFilled} onChange={(e) => setShapeFilled(e.target.checked)} />
                    <span>Заливати фігуру</span>
                  </label>
                )}
              </section>
            )}

            {tool === "sticker" && (
              <section className="studio-section">
                <div className="studio-sec-title">Штампи та стікери</div>
                <div className="studio-row-2">
                  <input value={customStampLabel} onChange={(e) => setCustomStampLabel(e.target.value)} placeholder="Текст..." />
                  <select value={customStampStyle} onChange={(e) => setCustomStampStyle(e.target.value as StickerStyle)}>
                    <option value="pill">Pill</option>
                    <option value="hype">Hype</option>
                    <option value="tape">Tape</option>
                    <option value="round">Round</option>
                  </select>
                </div>
                <div className="studio-preset-row">
                  {BUILTIN_STAMPS.map((st) => (
                    <button key={st.label} onClick={() => addStickerLayer(st.label, st.color, st.style)}>
                      {st.label}
                    </button>
                  ))}
                  {stickers.map((st) => (
                    <button
                      key={st.id}
                      onClick={() => addStickerLayer(st.label, st.color_hex, (st.style as StickerStyle) || "pill")}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Active Layer Properties */}
            {activeLayer?.type === "fill" && (
              <section className="studio-section">
                <div className="studio-sec-title">Фон полотна</div>
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={activeLayer.gradient}
                    onChange={(e) => updateLayer(activeLayer.id, { gradient: e.target.checked })}
                  />
                  <span>Градієнт із 2 кольорів</span>
                </label>
                <div className="studio-color-row">
                  <label className="studio-swatch-input">
                    <input type="color" value={activeLayer.color} onChange={(e) => updateLayer(activeLayer.id, { color: e.target.value })} />
                    <span>Колір 1</span>
                  </label>
                  <label className="studio-swatch-input">
                    <input type="color" value={activeLayer.color2} onChange={(e) => updateLayer(activeLayer.id, { color2: e.target.value })} />
                    <span>Колір 2</span>
                  </label>
                </div>
              </section>
            )}

            {activeLayer?.type === "image" && (
              <section className="studio-section">
                <div className="studio-sec-title">Оверлей / Фото</div>
                <label className="studio-slider">
                  <span>Масштаб · {Math.round(activeLayer.scale * 100)}%</span>
                  <input type="range" min={0.2} max={3} step={0.02} value={activeLayer.scale} onChange={(e) => updateLayer(activeLayer.id, { scale: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Поворот · {activeLayer.rotation}°</span>
                  <input type="range" min={-180} max={180} value={activeLayer.rotation} onChange={(e) => updateLayer(activeLayer.id, { rotation: Number(e.target.value) })} />
                </label>
                <div className="studio-btn-grid">
                  <button onClick={() => updateLayer(activeLayer.id, { rotation: activeLayer.rotation - 90 })} title="-90°"><RotateCcw size={13} /></button>
                  <button onClick={() => updateLayer(activeLayer.id, { rotation: activeLayer.rotation + 90 })} title="+90°"><RotateCw size={13} /></button>
                  <button onClick={() => updateLayer(activeLayer.id, { flipX: !activeLayer.flipX })} title="Віддзеркалити X"><FlipHorizontal2 size={13} /></button>
                  <button onClick={() => updateLayer(activeLayer.id, { flipY: !activeLayer.flipY })} title="Віддзеркалити Y"><FlipVertical2 size={13} /></button>
                  <button onClick={() => updateLayer(activeLayer.id, { x: 0, y: 0, scale: 1, rotation: 0 })} title="Центрувати">Центр</button>
                  <button onClick={() => updateLayer(activeLayer.id, { brightness: 100, contrast: 100, saturate: 100, blur: 0 })} title="Скинути фільтри">Скид</button>
                </div>
                <label className="studio-slider">
                  <span>Яскравість · {activeLayer.brightness}%</span>
                  <input type="range" min={20} max={200} value={activeLayer.brightness} onChange={(e) => updateLayer(activeLayer.id, { brightness: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Контраст · {activeLayer.contrast}%</span>
                  <input type="range" min={20} max={200} value={activeLayer.contrast} onChange={(e) => updateLayer(activeLayer.id, { contrast: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Насиченість · {activeLayer.saturate}%</span>
                  <input type="range" min={0} max={220} value={activeLayer.saturate} onChange={(e) => updateLayer(activeLayer.id, { saturate: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Розмиття · {activeLayer.blur}px</span>
                  <input type="range" min={0} max={20} value={activeLayer.blur} onChange={(e) => updateLayer(activeLayer.id, { blur: Number(e.target.value) })} />
                </label>
              </section>
            )}

            {activeLayer?.type === "text" && (
              <section className="studio-section">
                <div className="studio-sec-title">Текст</div>
                <input value={activeLayer.text} onChange={(e) => updateLayer(activeLayer.id, { text: e.target.value })} />
                <div className="studio-row-2">
                  <select value={activeLayer.font} onChange={(e) => updateLayer(activeLayer.id, { font: e.target.value as FontKey })}>
                    <option value="sans">Sans</option>
                    <option value="serif">Serif</option>
                    <option value="mono">Mono</option>
                    <option value="impact">Impact</option>
                  </select>
                  <button className={activeLayer.bold ? "active-pill" : ""} onClick={() => updateLayer(activeLayer.id, { bold: !activeLayer.bold })}>
                    <strong>B</strong>
                  </button>
                </div>
                <label className="studio-slider">
                  <span>Розмір · {activeLayer.size}px</span>
                  <input type="range" min={16} max={140} value={activeLayer.size} onChange={(e) => updateLayer(activeLayer.id, { size: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Поворот · {activeLayer.rotation}°</span>
                  <input type="range" min={-180} max={180} value={activeLayer.rotation} onChange={(e) => updateLayer(activeLayer.id, { rotation: Number(e.target.value) })} />
                </label>
                <label className="toggle-row">
                  <input type="checkbox" checked={activeLayer.outline} onChange={(e) => updateLayer(activeLayer.id, { outline: e.target.checked })} />
                  <span>Темний контур</span>
                </label>
              </section>
            )}

            {activeLayer?.type === "sticker" && (
              <section className="studio-section">
                <div className="studio-sec-title">Стікер</div>
                <input value={activeLayer.label} onChange={(e) => updateLayer(activeLayer.id, { label: e.target.value })} />
                <label className="studio-slider">
                  <span>Масштаб · {Math.round(activeLayer.scale * 100)}%</span>
                  <input type="range" min={0.4} max={2.5} step={0.05} value={activeLayer.scale} onChange={(e) => updateLayer(activeLayer.id, { scale: Number(e.target.value) })} />
                </label>
                <label className="studio-slider">
                  <span>Поворот · {activeLayer.rotation}°</span>
                  <input type="range" min={-180} max={180} value={activeLayer.rotation} onChange={(e) => updateLayer(activeLayer.id, { rotation: Number(e.target.value) })} />
                </label>
              </section>
            )}

            {/* Paint.NET / Photoshop Multi-Layer Stack */}
            <section className="studio-section studio-layers-sec">
              <div className="studio-layers-head">
                <span className="studio-sec-title" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Layers size={12} />
                  Шари ({layers.length})
                </span>
              </div>

              {activeLayer && (
                <>
                  <div className="studio-row-blend">
                    <select
                      value={activeLayer.blendMode}
                      onChange={(e) => updateLayer(activeLayer.id, { blendMode: e.target.value as BlendMode })}
                      title="Режим накладання шару"
                    >
                      {BLEND_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <label className="studio-slider">
                    <span>Непрозорість · {Math.round(activeLayer.opacity * 100)}%</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={activeLayer.opacity}
                      onChange={(e) => updateLayer(activeLayer.id, { opacity: Number(e.target.value) })}
                    />
                  </label>
                </>
              )}

              <div className="studio-layer-add-row">
                <button onClick={addPaintLayer} title="Новий шар для малювання">+ Мал.</button>
                <button onClick={() => void handleOpenPhoto()} title="Додати фото-оверлей">+ Фото</button>
                <button onClick={() => addTextLayer()} title="Новий текстовий шар">+ Текст</button>
                <button onClick={() => addStickerLayer(customStampLabel || "TAG", fgColor, customStampStyle)} title="Додати стікер">+ Стік.</button>
              </div>

              <div className="studio-layers-list">
                {topToBottomLayers.map((layer) => {
                  const isAct = layer.id === activeLayerId;
                  return (
                    <div
                      key={layer.id}
                      className={`layer-item ${isAct ? "is-selected" : ""} ${!layer.visible ? "hidden-layer" : ""}`}
                      onClick={() => setActiveLayerId(layer.id)}
                    >
                      <button
                        className="layer-icon-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLayer(layer.id, { visible: !layer.visible });
                        }}
                        title={layer.visible ? "Сховати" : "Показати"}
                      >
                        {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <span className="layer-name truncate">{layer.name}</span>
                      <button
                        className="layer-icon-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateLayer(layer.id, { locked: !layer.locked });
                        }}
                        title={layer.locked ? "Розблокувати" : "Заблокувати"}
                      >
                        {layer.locked ? <Lock size={12} /> : <Unlock size={12} />}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="studio-layer-ops">
                <button onClick={() => moveLayerOrder(1)} disabled={activeIdx < 0 || activeIdx >= layers.length - 1} title="Підняти шар вище">
                  <ArrowUp size={13} />
                </button>
                <button onClick={() => moveLayerOrder(-1)} disabled={activeIdx <= 0} title="Опустити шар нижче">
                  <ArrowDown size={13} />
                </button>
                <button onClick={duplicateLayer} disabled={!activeLayer} title="Дублювати шар">
                  <Copy size={13} />
                </button>
                <button onClick={mergeDown} disabled={activeIdx <= 0} title="Об’єднати з нижнім">
                  <Merge size={13} />
                </button>
                <button className="danger" onClick={deleteLayer} disabled={!activeLayer || layers.length <= 1} title="Видалити шар">
                  <Trash2 size={13} />
                </button>
              </div>
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}
