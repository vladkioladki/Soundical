import { useMemo, useRef, useState } from "react";
import {
  Disc3,
  Power,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Waves,
  X,
} from "lucide-react";
import type { DspConfig, EqBandConfig, EqFilterType, EqMode, ReverbPreset } from "../types";

interface SoundFxModalProps {
  open: boolean;
  config: DspConfig;
  onChange: (next: DspConfig) => void;
  onClose: () => void;
}

type FxTab = "eq" | "varispeed" | "reverb";

const FREQS_8BAND = [60, 170, 310, 600, 1000, 3000, 6000, 12000];
const FREQS_GRAPHIC = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

function makeDefaultBands(mode: EqMode): EqBandConfig[] {
  if (mode === "graphic") {
    return FREQS_GRAPHIC.map((f) => ({
      filter_type: "peaking",
      freq_hz: f,
      gain_db: 0,
      q: 1.4,
    }));
  }
  if (mode === "parametric") {
    return [
      { filter_type: "lowshelf", freq_hz: 80, gain_db: 0, q: 0.7 },
      { filter_type: "peaking", freq_hz: 250, gain_db: 0, q: 1.2 },
      { filter_type: "peaking", freq_hz: 1000, gain_db: 0, q: 1.2 },
      { filter_type: "peaking", freq_hz: 4000, gain_db: 0, q: 1.2 },
      { filter_type: "highshelf", freq_hz: 10000, gain_db: 0, q: 0.7 },
    ];
  }
  return FREQS_8BAND.map((f) => ({
    filter_type: "peaking",
    freq_hz: f,
    gain_db: 0,
    q: 1.4,
  }));
}

const EQ_PRESETS_8: Record<string, number[]> = {
  "Плоский": [0, 0, 0, 0, 0, 0, 0, 0],
  "Бас+": [5.5, 4.0, 2.0, 0, -0.5, 0, 1.0, 1.5],
  "Теплий вініл": [3.0, 2.5, 1.5, 0.5, 0, -1.0, -2.0, -3.5],
  "Вокал": [-2.0, -1.0, 1.5, 3.0, 3.5, 2.5, 0.5, -1.0],
  "Рок": [4.0, 2.5, -1.0, -1.5, 0.5, 3.0, 4.0, 3.0],
  "Електроніка": [5.0, 3.5, 0, -1.5, 0, 2.0, 4.5, 5.0],
  "Акустика": [2.0, 1.5, 1.0, 0.5, 1.5, 2.0, 2.5, 1.5],
  "Нічний": [-3.0, -1.5, 0.5, 1.5, 1.5, 0.5, -1.5, -3.0],
};

const EQ_PRESETS_10: Record<string, number[]> = {
  "Плоский": [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Бас+": [6.0, 5.0, 3.5, 1.5, 0, -0.5, 0, 0.5, 1.0, 1.5],
  "Теплий вініл": [3.5, 3.0, 2.0, 1.0, 0.5, 0, -1.0, -2.0, -3.0, -4.0],
  "Вокал": [-2.5, -2.0, -1.0, 1.5, 3.0, 3.5, 2.5, 1.0, -0.5, -1.5],
  "Рок": [4.5, 3.5, 1.5, -1.5, -1.5, 0.5, 2.5, 4.0, 4.0, 3.0],
  "Електроніка": [5.5, 4.5, 2.0, -1.0, -1.5, 0.5, 2.0, 3.5, 5.0, 4.5],
};

const REVERB_VARIATIONS: {
  id: ReverbPreset;
  name: string;
  desc: string;
  defaults: { mix: number; decay: number; damping: number };
}[] = [
  {
    id: "room",
    name: "Студійна кімната",
    desc: "Короткий природний простір без розмиття",
    defaults: { mix: 0.22, decay: 0.35, damping: 0.55 },
  },
  {
    id: "hall",
    name: "Концертний зал",
    desc: "Широке об'ємне стерео й м'який хвіст",
    defaults: { mix: 0.32, decay: 0.68, damping: 0.42 },
  },
  {
    id: "plate",
    name: "Вінтажна пластина",
    desc: "Яскравий щільний студійний блиск",
    defaults: { mix: 0.28, decay: 0.62, damping: 0.22 },
  },
  {
    id: "cathedral",
    name: "Собор / Ethereal",
    desc: "Глибокий довгий хвіст — ідеально для Slowed + Reverb",
    defaults: { mix: 0.46, decay: 0.9, damping: 0.32 },
  },
  {
    id: "lofi_tape",
    name: "Lo-Fi Плівка",
    desc: "Темний приглушений теплий простір",
    defaults: { mix: 0.36, decay: 0.58, damping: 0.78 },
  },
  {
    id: "spring",
    name: "Пружинний",
    desc: "Класичний вінтажний реверб гітарного підсилювача",
    defaults: { mix: 0.3, decay: 0.5, damping: 0.35 },
  },
];

function formatFreq(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return Number.isInteger(k) ? `${k}k` : `${k.toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

function freqToX(freq: number, width: number): number {
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const clamped = Math.max(20, Math.min(20000, freq));
  return ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * width;
}

function xToFreq(x: number, width: number): number {
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const t = Math.max(0, Math.min(1, x / width));
  return Math.round(Math.pow(10, minLog + t * (maxLog - minLog)));
}

function gainToY(gainDb: number, height: number): number {
  const clamped = Math.max(-12, Math.min(12, gainDb));
  return ((12 - clamped) / 24) * height;
}

function yToGain(y: number, height: number): number {
  const t = Math.max(0, Math.min(1, y / height));
  return Math.round((12 - t * 24) * 2) / 2;
}

function approxBandResponseDb(band: EqBandConfig, freq: number): number {
  if (Math.abs(band.gain_db) < 0.01) return 0;
  const ratio = freq / Math.max(20, band.freq_hz);
  const logDist = Math.log2(ratio);
  if (band.filter_type === "lowshelf") {
    return band.gain_db / (1 + Math.exp(logDist * 3.0 * Math.max(0.5, band.q)));
  }
  if (band.filter_type === "highshelf") {
    return band.gain_db / (1 + Math.exp(-logDist * 3.0 * Math.max(0.5, band.q)));
  }
  const bw = 1.0 / Math.max(0.35, band.q);
  return band.gain_db * Math.exp(-0.5 * Math.pow(logDist / (bw * 0.55), 2));
}

export function SoundFxModal({ open, config, onChange, onClose }: SoundFxModalProps) {
  const [tab, setTab] = useState<FxTab>("eq");
  const [selectedParamIdx, setSelectedParamIdx] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragIdxRef = useRef<number | null>(null);

  const anyActive =
    config.eq_enabled ||
    config.varispeed_enabled ||
    config.reverb_enabled ||
    (config.crossfade_sec ?? 0) > 0.05;

  const curvePath = useMemo(() => {
    const W = 520;
    const H = 150;
    const pts: string[] = [];
    for (let i = 0; i <= 80; i++) {
      const x = (i / 80) * W;
      const f = xToFreq(x, W);
      let db = config.preamp_db;
      for (const b of config.eq_bands) {
        db += approxBandResponseDb(b, f);
      }
      const y = gainToY(db, H);
      pts.push(`${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [config.eq_bands, config.preamp_db]);

  if (!open) return null;

  const semitones = 12 * Math.log2(Math.max(0.5, config.varispeed));

  const switchEqMode = (mode: EqMode) => {
    if (mode === config.eq_mode) return;
    onChange({
      ...config,
      eq_mode: mode,
      eq_bands: makeDefaultBands(mode),
    });
    setSelectedParamIdx(0);
  };

  const updateBand = (idx: number, patch: Partial<EqBandConfig>) => {
    const nextBands = config.eq_bands.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    onChange({ ...config, eq_bands: nextBands });
  };

  const applyPreset = (gains: number[]) => {
    const nextBands = config.eq_bands.map((b, i) => ({
      ...b,
      gain_db: gains[i] ?? 0,
    }));
    onChange({ ...config, eq_bands: nextBands });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const idx = dragIdxRef.current;
    if (idx === null || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 520;
    const y = ((e.clientY - rect.top) / rect.height) * 150;
    updateBand(idx, {
      freq_hz: xToFreq(x, 520),
      gain_db: yToGain(y, 150),
    });
  };

  const activeParamBand =
    config.eq_mode === "parametric"
      ? config.eq_bands[Math.min(selectedParamIdx, config.eq_bands.length - 1)]
      : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="fx-modal" onClick={(e) => e.stopPropagation()}>
        <header className="fx-header">
          <div className="fx-title-wrap">
            <SlidersHorizontal size={17} strokeWidth={2} />
            <div>
              <h2>Звукові ефекти (DSP)</h2>
              <span>Еквалайзер, плівковий Varispeed і реверб — вмикаються вручну</span>
            </div>
          </div>
          <div className="fx-header-actions">
            {anyActive && (
              <button
                className="fx-bypass-btn"
                onClick={() =>
                  onChange({
                    ...config,
                    eq_enabled: false,
                    varispeed_enabled: false,
                    reverb_enabled: false,
                    crossfade_sec: 0,
                  })
                }
                title="Вимкнути всі ефекти одночасно"
              >
                <Power size={13} />
                <span>Вимкнути все</span>
              </button>
            )}
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </header>

        <nav className="fx-tabs">
          <button
            className={`fx-tab ${tab === "eq" ? "active" : ""}`}
            onClick={() => setTab("eq")}
          >
            <SlidersHorizontal size={14} />
            <span>Еквалайзер</span>
            <i className={`fx-status-dot ${config.eq_enabled ? "on" : ""}`} />
          </button>
          <button
            className={`fx-tab ${tab === "varispeed" ? "active" : ""}`}
            onClick={() => setTab("varispeed")}
          >
            <Disc3 size={14} />
            <span>Varispeed (Плівка)</span>
            <i className={`fx-status-dot ${config.varispeed_enabled ? "on" : ""}`} />
          </button>
          <button
            className={`fx-tab ${tab === "reverb" ? "active" : ""}`}
            onClick={() => setTab("reverb")}
          >
            <Waves size={14} />
            <span>Реверб</span>
            <i className={`fx-status-dot ${config.reverb_enabled ? "on" : ""}`} />
          </button>
        </nav>

        <div className="fx-body">
          {tab === "eq" && (
            <div className="fx-section">
              <div className="fx-master-row">
                <label className="fx-toggle-label">
                  <input
                    type="checkbox"
                    checked={config.eq_enabled}
                    onChange={(e) => onChange({ ...config, eq_enabled: e.target.checked })}
                  />
                  <strong>
                    {config.eq_enabled ? "Еквалайзер увімкнено" : "Еквалайзер вимкнено"}
                  </strong>
                </label>

                <div className="fx-mode-pills">
                  {(
                    [
                      { id: "8band", label: "8-смуговий" },
                      { id: "graphic", label: "Графічний (10)" },
                      { id: "parametric", label: "Параметричний" },
                    ] as { id: EqMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      className={config.eq_mode === m.id ? "active" : ""}
                      onClick={() => switchEqMode(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={`fx-controls-wrap ${!config.eq_enabled ? "is-disabled" : ""}`}>
                {/* Preamp + Reset */}
                <div className="fx-preamp-row">
                  <span>Preamp</span>
                  <input
                    type="range"
                    min={-12}
                    max={6}
                    step={0.5}
                    value={config.preamp_db}
                    onChange={(e) => onChange({ ...config, preamp_db: Number(e.target.value) })}
                  />
                  <strong className="mono">
                    {config.preamp_db > 0 ? `+${config.preamp_db.toFixed(1)}` : config.preamp_db.toFixed(1)} dB
                  </strong>
                  <button
                    className="fx-reset-btn"
                    onClick={() =>
                      onChange({
                        ...config,
                        preamp_db: 0,
                        eq_bands: makeDefaultBands(config.eq_mode),
                      })
                    }
                    title="Скинути еквалайзер на 0 dB"
                  >
                    <RotateCcw size={13} />
                    <span>Скинути</span>
                  </button>
                </div>

                {/* Live frequency curve (shown for graphic & parametric) */}
                {(config.eq_mode === "parametric" || config.eq_mode === "graphic") && (
                  <div className="fx-curve-box">
                    <svg
                      ref={svgRef}
                      viewBox="0 0 520 150"
                      className="fx-curve-svg"
                      onPointerMove={handleSvgPointerMove}
                      onPointerUp={() => {
                        dragIdxRef.current = null;
                      }}
                      onPointerLeave={() => {
                        dragIdxRef.current = null;
                      }}
                    >
                      {/* Horizontal grid lines (-6, 0, +6 dB) */}
                      {[37.5, 75, 112.5].map((y) => (
                        <line
                          key={y}
                          x1={0}
                          x2={520}
                          y1={y}
                          y2={y}
                          stroke={y === 75 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.08)"}
                          strokeDasharray={y === 75 ? undefined : "3 4"}
                        />
                      ))}
                      {/* Vertical frequency grid */}
                      {[50, 100, 250, 500, 1000, 2000, 5000, 10000].map((f) => {
                        const x = freqToX(f, 520);
                        return (
                          <g key={f}>
                            <line
                              x1={x}
                              x2={x}
                              y1={0}
                              y2={150}
                              stroke="rgba(255,255,255,0.06)"
                            />
                            <text
                              x={x + 2}
                              y={144}
                              fill="rgba(255,255,255,0.38)"
                              fontSize="9"
                            >
                              {formatFreq(f)}
                            </text>
                          </g>
                        );
                      })}

                      <path
                        d={curvePath}
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth={2.4}
                        strokeLinecap="round"
                      />

                      {config.eq_mode === "parametric" &&
                        config.eq_bands.map((b, i) => {
                          const cx = freqToX(b.freq_hz, 520);
                          const cy = gainToY(b.gain_db, 150);
                          const isSel = i === selectedParamIdx;
                          return (
                            <g
                              key={i}
                              style={{ cursor: "grab" }}
                              onPointerDown={(e) => {
                                e.currentTarget.setPointerCapture(e.pointerId);
                                dragIdxRef.current = i;
                                setSelectedParamIdx(i);
                              }}
                            >
                              <circle
                                cx={cx}
                                cy={cy}
                                r={isSel ? 8 : 6}
                                fill={isSel ? "var(--accent)" : "#1c1f26"}
                                stroke="var(--accent)"
                                strokeWidth={2}
                              />
                              <text
                                x={cx}
                                y={cy + 3}
                                textAnchor="middle"
                                fontSize="9"
                                fontWeight="700"
                                fill={isSel ? "#0c0d10" : "#ffffff"}
                                style={{ pointerEvents: "none" }}
                              >
                                {i + 1}
                              </text>
                            </g>
                          );
                        })}
                    </svg>
                  </div>
                )}

                {/* 8-Band or 10-Band Graphic Sliders */}
                {(config.eq_mode === "8band" || config.eq_mode === "graphic") && (
                  <>
                    <div className="fx-presets-row">
                      {Object.entries(
                        config.eq_mode === "8band" ? EQ_PRESETS_8 : EQ_PRESETS_10
                      ).map(([name, gains]) => (
                        <button key={name} onClick={() => applyPreset(gains)}>
                          {name}
                        </button>
                      ))}
                    </div>

                    <div
                      className="fx-sliders-grid"
                      style={{
                        gridTemplateColumns: `repeat(${config.eq_bands.length}, minmax(0, 1fr))`,
                      }}
                    >
                      {config.eq_bands.map((band, idx) => (
                        <div key={`${config.eq_mode}-${idx}`} className="fx-band-col">
                          <span className="fx-band-db mono">
                            {band.gain_db > 0 ? `+${band.gain_db.toFixed(0)}` : band.gain_db.toFixed(0)}
                          </span>
                          <div className="fx-vslider-wrap">
                            <input
                              type="range"
                              className="fx-vslider"
                              min={-12}
                              max={12}
                              step={0.5}
                              value={band.gain_db}
                              onChange={(e) =>
                                updateBand(idx, { gain_db: Number(e.target.value) })
                              }
                            />
                          </div>
                          <span className="fx-band-freq">{formatFreq(band.freq_hz)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                {/* Parametric Band Editor */}
                {config.eq_mode === "parametric" && activeParamBand && (
                  <div className="fx-param-panel">
                    <div className="fx-param-tabs">
                      {config.eq_bands.map((b, i) => (
                        <button
                          key={i}
                          className={i === selectedParamIdx ? "active" : ""}
                          onClick={() => setSelectedParamIdx(i)}
                        >
                          <span>#{i + 1}</span>
                          <small>{formatFreq(b.freq_hz)} Hz</small>
                        </button>
                      ))}
                    </div>

                    <div className="fx-param-fields">
                      <label>
                        <span>Тип фільтра</span>
                        <select
                          value={activeParamBand.filter_type}
                          onChange={(e) =>
                            updateBand(selectedParamIdx, {
                              filter_type: e.target.value as EqFilterType,
                            })
                          }
                        >
                          <option value="lowshelf">Low Shelf (Низ)</option>
                          <option value="peaking">Peaking (Дзвін)</option>
                          <option value="highshelf">High Shelf (Верх)</option>
                        </select>
                      </label>

                      <label>
                        <span>Частота: {Math.round(activeParamBand.freq_hz)} Hz</span>
                        <input
                          type="range"
                          min={20}
                          max={20000}
                          step={10}
                          value={activeParamBand.freq_hz}
                          onChange={(e) =>
                            updateBand(selectedParamIdx, { freq_hz: Number(e.target.value) })
                          }
                        />
                      </label>

                      <label>
                        <span>
                          Підсилення:{" "}
                          {activeParamBand.gain_db > 0
                            ? `+${activeParamBand.gain_db.toFixed(1)}`
                            : activeParamBand.gain_db.toFixed(1)}{" "}
                          dB
                        </span>
                        <input
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={activeParamBand.gain_db}
                          onChange={(e) =>
                            updateBand(selectedParamIdx, { gain_db: Number(e.target.value) })
                          }
                        />
                      </label>

                      <label>
                        <span>Добротність (Q): {activeParamBand.q.toFixed(2)}</span>
                        <input
                          type="range"
                          min={0.35}
                          max={8}
                          step={0.05}
                          value={activeParamBand.q}
                          onChange={(e) =>
                            updateBand(selectedParamIdx, { q: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "varispeed" && (
            <div className="fx-section">
              <div className="fx-master-row">
                <label className="fx-toggle-label">
                  <input
                    type="checkbox"
                    checked={config.varispeed_enabled}
                    onChange={(e) =>
                      onChange({ ...config, varispeed_enabled: e.target.checked })
                    }
                  />
                  <strong>
                    {config.varispeed_enabled
                      ? "Плівковий Varispeed увімкнено"
                      : "Varispeed вимкнено (1.00× оригінал)"}
                  </strong>
                </label>
                <button
                  className="fx-reset-btn"
                  onClick={() => onChange({ ...config, varispeed: 1.0 })}
                >
                  <RotateCcw size={13} />
                  <span>1.00×</span>
                </button>
              </div>

              <div className={`fx-controls-wrap ${!config.varispeed_enabled ? "is-disabled" : ""}`}>
                <div className="fx-varispeed-hero">
                  <div className="fx-speed-readout">
                    <strong>{config.varispeed.toFixed(2)}×</strong>
                    <span>
                      Тональність:{" "}
                      {semitones > 0.05
                        ? `+${semitones.toFixed(2)}`
                        : semitones.toFixed(2)}{" "}
                      півтонів
                    </span>
                  </div>
                  <p className="fx-hint">
                    Працює як аналоговий магнітофон або вініл: повільніше — нижчий і глибший тембр,
                    швидше — вищий і яскравіший.
                  </p>
                </div>

                <div className="fx-slider-row">
                  <span>0.50×</span>
                  <input
                    type="range"
                    min={0.5}
                    max={1.5}
                    step={0.01}
                    value={config.varispeed}
                    onChange={(e) => onChange({ ...config, varispeed: Number(e.target.value) })}
                  />
                  <span>1.50×</span>
                </div>

                <div className="fx-presets-row">
                  {[
                    { label: "0.75× Vapor", v: 0.75 },
                    { label: "0.85× Slowed", v: 0.85 },
                    { label: "0.92× Tape", v: 0.92 },
                    { label: "1.00× Норма", v: 1.0 },
                    { label: "1.15× Sped Up", v: 1.15 },
                    { label: "1.25× Nightcore", v: 1.25 },
                  ].map((p) => (
                    <button
                      key={p.label}
                      className={Math.abs(config.varispeed - p.v) < 0.015 ? "active" : ""}
                      onClick={() => onChange({ ...config, varispeed: p.v })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="fx-crossfade-box">
                <div className="fx-master-row">
                  <strong>
                    Кросфейд між треками:{" "}
                    {(config.crossfade_sec ?? 0) < 0.1
                      ? "Вимкнено"
                      : `${(config.crossfade_sec ?? 0).toFixed(1)} с`}
                  </strong>
                  {(config.crossfade_sec ?? 0) > 0 && (
                    <button
                      className="fx-reset-btn"
                      onClick={() => onChange({ ...config, crossfade_sec: 0 })}
                    >
                      Вимкнути
                    </button>
                  )}
                </div>
                <div className="fx-slider-row">
                  <span>0 с</span>
                  <input
                    type="range"
                    min={0}
                    max={12}
                    step={0.5}
                    value={config.crossfade_sec ?? 0}
                    onChange={(e) =>
                      onChange({ ...config, crossfade_sec: Number(e.target.value) })
                    }
                  />
                  <span>12 с</span>
                </div>
                <p className="fx-hint">
                  Плавне накладання (equal-power) кінця поточного треку на початок наступного.
                </p>
              </div>
            </div>
          )}

          {tab === "reverb" && (
            <div className="fx-section">
              <div className="fx-master-row">
                <label className="fx-toggle-label">
                  <input
                    type="checkbox"
                    checked={config.reverb_enabled}
                    onChange={(e) => onChange({ ...config, reverb_enabled: e.target.checked })}
                  />
                  <strong>
                    {config.reverb_enabled ? "Реверб увімкнено" : "Реверб вимкнено"}
                  </strong>
                </label>

                <button
                  className="fx-reset-btn"
                  onClick={() =>
                    onChange({
                      ...config,
                      varispeed_enabled: true,
                      varispeed: 0.85,
                      reverb_enabled: true,
                      reverb_preset: "cathedral",
                      reverb_mix: 0.42,
                      reverb_decay: 0.86,
                      reverb_damping: 0.35,
                    })
                  }
                  title="Увімкнути комбо Slowed (0.85×) + Cathedral Reverb"
                >
                  <Sparkles size={13} />
                  <span>Slowed + Reverb</span>
                </button>
              </div>

              <div className={`fx-controls-wrap ${!config.reverb_enabled ? "is-disabled" : ""}`}>
                <div className="fx-reverb-grid">
                  {REVERB_VARIATIONS.map((v) => (
                    <button
                      key={v.id}
                      className={`fx-reverb-card ${config.reverb_preset === v.id ? "active" : ""}`}
                      onClick={() =>
                        onChange({
                          ...config,
                          reverb_preset: v.id,
                          reverb_mix: v.defaults.mix,
                          reverb_decay: v.defaults.decay,
                          reverb_damping: v.defaults.damping,
                        })
                      }
                    >
                      <strong>{v.name}</strong>
                      <span>{v.desc}</span>
                    </button>
                  ))}
                </div>

                <div className="fx-param-fields">
                  <label>
                    <span>Мікс (Wet / Dry): {Math.round(config.reverb_mix * 100)}%</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={config.reverb_mix}
                      onChange={(e) =>
                        onChange({ ...config, reverb_mix: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    <span>Довжина хвоста (Decay): {Math.round(config.reverb_decay * 100)}%</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={config.reverb_decay}
                      onChange={(e) =>
                        onChange({ ...config, reverb_decay: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    <span>Приглушення верхів (Damping): {Math.round(config.reverb_damping * 100)}%</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={config.reverb_damping}
                      onChange={(e) =>
                        onChange({ ...config, reverb_damping: Number(e.target.value) })
                      }
                    />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
