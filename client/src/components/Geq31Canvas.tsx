import React, { useEffect, useRef, useState } from 'react';
import { GEQ_BANDS_31, eqGainNormToDb, type MixerState, tr } from '@aura18/shared';
import { RotateCcw, Settings, X, Activity } from 'lucide-react';

type RtaAveraging = 'none' | 'fast' | 'medium' | 'slow' | 'peak';
type RtaStyle = 'bars' | 'area' | 'line';

interface Geq31CanvasProps {
  eqOn: boolean;
  geq: number[]; // 31 values 0..1 (0.5 = 0dB)
  rta: number[]; // 100-band RTA 0..1
  state?: MixerState;
  rtaFollow?: boolean;
  onToggleRtaFollow?: () => void;
  onSetRtaSource?: (stripId: string) => void;
  onSetRtaPos?: (pos: 'pre' | 'post') => void;
  onToggleEq: () => void;
  onChangeBand: (index: number, normVal: number) => void;
  onResetFlat: () => void;
}

/** Map 31 ISO 1/3-octave band index (0..30) to closest XR18 100-band RTA bin (0..99) */
function sampleRtaForGeqBand(rta: number[], bandHz: number): number {
  if (!rta.length) return 0;
  const norm = Math.log10(Math.max(20, Math.min(20000, bandHz)) / 20) / 3;
  const centerBin = Math.round(norm * (rta.length - 1));
  const b0 = Math.max(0, centerBin - 1);
  const b1 = Math.min(rta.length - 1, centerBin + 1);
  let maxV = 0;
  for (let i = b0; i <= b1; i++) {
    if ((rta[i] ?? 0) > maxV) maxV = rta[i] ?? 0;
  }
  return maxV;
}

export const Geq31Canvas: React.FC<Geq31CanvasProps> = ({
  eqOn,
  geq,
  rta,
  state,
  rtaFollow = true,
  onToggleRtaFollow,
  onSetRtaSource,
  onSetRtaPos,
  onToggleEq,
  onChangeBand,
  onResetFlat,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef(false);

  // Full Mixing-Station style RTA Settings
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rtaOffsetDb, setRtaOffsetDb] = useState<number>(0); // -24..+24 dB
  const [averaging, setAveraging] = useState<RtaAveraging>('fast');
  const [rtaStyle, setRtaStyle] = useState<RtaStyle>('bars');
  const smoothRtaRef = useRef<number[]>(new Array(31).fill(0));
  const [displayRta31, setDisplayRta31] = useState<number[]>(new Array(31).fill(0));

  useEffect(() => {
    const raw31 = GEQ_BANDS_31.map((b) => {
      const base = sampleRtaForGeqBand(rta, b.hz);
      return Math.max(0, Math.min(1, base + rtaOffsetDb / 60));
    });

    const prev = smoothRtaRef.current;
    const next = raw31.map((v, i) => {
      const p = prev[i] ?? 0;
      if (averaging === 'none') return v;
      if (averaging === 'peak') return Math.max(v, p * 0.985);
      const alpha = averaging === 'fast' ? 0.45 : averaging === 'medium' ? 0.22 : 0.1;
      return p + (v - p) * alpha;
    });
    smoothRtaRef.current = next;
    setDisplayRta31(next);
  }, [rta, rtaOffsetDb, averaging]);

  const applyPointerAt = (clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const xRel = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
    const bandIdx = Math.floor(xRel * 31);
    const padY = 22;
    const usableH = Math.max(1, rect.height - padY * 2 - 22);
    const yRel = 1 - (clientY - (rect.top + padY)) / usableH;
    const clamped = Math.max(0, Math.min(1, yRel));
    const snapped = Math.abs(clamped - 0.5) < 0.02 ? 0.5 : clamped;
    onChangeBand(bandIdx, snapped);
  };

  // Build SVG path for 'area' or 'line' RTA overlay styles
  const buildSvgRtaPoints = () => {
    const pts = displayRta31.map((v, i) => {
      const x = ((i + 0.5) / 31) * 1000;
      const y = (1 - Math.min(1, v)) * 220;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return pts.join(' ');
  };

  return (
    <div className="console-panel rounded-2xl p-4 flex flex-col gap-3 select-none relative">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleEq}
            className={`px-3 py-1 rounded-lg text-xs font-extrabold border cursor-pointer ${
              eqOn
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
                : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
          >
            {tr('GEQ 31 BANDE:')} {eqOn ? tr('ATTIVO') : 'BYPASS'}
          </button>

          {onToggleRtaFollow && (
            <button
              type="button"
              onClick={onToggleRtaFollow}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border flex items-center gap-1 cursor-pointer ${
                rtaFollow
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                  : 'bg-[#121724] text-slate-400 border-white/10'
              }`}
              title={tr("RTA Follow: segue automaticamente il canale/bus selezionato")}
            >
              <Activity className="w-3.5 h-3.5" />
              {tr("Follow:")} {rtaFollow ? 'ON' : 'OFF'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold border flex items-center gap-1 cursor-pointer ${
              settingsOpen
                ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60'
                : 'bg-[#141b29] hover:bg-[#1c263b] text-slate-200 border-white/10'
            }`}
            title={tr("Impostazioni RTA: Sorgente, Pre/Post, Offset dB, Media/Peak Hold e Stile")}
          >
            <Settings className="w-3.5 h-3.5 text-cyan-400" />
            {tr("Impostazioni RTA")}
          </button>
        </div>

        <button
          type="button"
          onClick={onResetFlat}
          className="px-3 py-1 rounded-lg bg-[#141b29] hover:bg-[#1c263b] border border-white/10 text-xs font-semibold text-slate-300 flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
          {tr("Appiattisci (0 dB)")}
        </button>
      </div>

      {/* Mixing Station style RTA Settings Panel */}
      {settingsOpen && (
        <div className="p-3.5 rounded-xl bg-[#0b101b] border border-cyan-400/40 shadow-2xl flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-cyan-300 uppercase tracking-wider">
              {tr("Impostazioni RTA Live (Sorgente, Pre/Post, Offset, Media & Stile)")}
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 items-end">
            {/* 1. Source */}
            {state && onSetRtaSource && (
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase">{tr("Sorgente RTA")}</label>
                <select
                  value={state.rtaSource}
                  onChange={(e) => onSetRtaSource(e.target.value)}
                  className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                >
                  <option value="lr">MAIN LR</option>
                  {state.buses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {tr("Bus")} {b.index} · {b.name}
                    </option>
                  ))}
                  <option value="aux">{tr("Aux ·")} {state.aux.name}</option>
                  {state.channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      CH {String(c.index).padStart(2, '0')} · {c.name || `CH ${c.index}`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 2. Follow */}
            {onToggleRtaFollow && (
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase">{tr("Follow")}</label>
                <button
                  type="button"
                  onClick={onToggleRtaFollow}
                  className={`h-8 rounded-lg text-xs font-extrabold border cursor-pointer ${
                    rtaFollow
                      ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60'
                      : 'bg-[#121827] text-slate-400 border-white/10'
                  }`}
                >
                  {rtaFollow ? 'ON' : 'OFF'}
                </button>
              </div>
            )}

            {/* 3. Pre / Post EQ hardware tap */}
            {onSetRtaPos && (
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-slate-400 uppercase">{tr("Pre / Post EQ")}</label>
                <button
                  type="button"
                  onClick={() => onSetRtaPos((state?.rtaPos ?? 'pre') === 'pre' ? 'post' : 'pre')}
                  className={`h-8 rounded-lg text-xs font-extrabold border cursor-pointer ${
                    state?.rtaPos === 'post'
                      ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60'
                      : 'bg-[#121827] text-slate-200 border-white/15'
                  }`}
                >
                  {state?.rtaPos === 'post' ? 'POST-EQ' : 'PRE-EQ'}
                </button>
              </div>
            )}

            {/* 4. RTA Offset dB */}
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase">
                <span>{tr("RTA Offset")}</span>
                <span className="font-mono-num text-cyan-300">
                  {rtaOffsetDb >= 0 ? `+${rtaOffsetDb}` : rtaOffsetDb} dB
                </span>
              </div>
              <input
                type="range"
                min={-24}
                max={24}
                step={1}
                value={rtaOffsetDb}
                onChange={(e) => setRtaOffsetDb(Number(e.target.value))}
                onDoubleClick={() => setRtaOffsetDb(0)}
                className="h-8 accent-cyan-400 cursor-ew-resize"
              />
            </div>

            {/* 5. Averaging */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-slate-400 uppercase">{tr("Media (Averaging)")}</label>
              <select
                value={averaging}
                onChange={(e) => setAveraging(e.target.value as RtaAveraging)}
                className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
              >
                <option value="none">{tr("Nessuna (Istantaneo)")}</option>
                <option value="fast">{tr("Veloce (Fast)")}</option>
                <option value="medium">{tr("Media (Medium)")}</option>
                <option value="slow">{tr("Lenta (Slow)")}</option>
                <option value="peak">{tr("Peak Hold")}</option>
              </select>
            </div>

            {/* 6. Style */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-slate-400 uppercase">{tr("Stile Grafico")}</label>
              <select
                value={rtaStyle}
                onChange={(e) => setRtaStyle(e.target.value as RtaStyle)}
                className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
              >
                <option value="bars">{tr("Barre 1/3 Ottava")}</option>
                <option value="area">{tr("Area (Filled)")}</option>
                <option value="line">{tr("Linea Continua")}</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* 31-Band Interactive Fader Bank with Live RTA Spectrum Overlay */}
      <div className="overflow-x-auto pb-1">
        <div
          ref={containerRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawingRef.current = true;
            applyPointerAt(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!drawingRef.current) return;
            applyPointerAt(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            drawingRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          className="min-w-[760px] h-[290px] bg-[#070a10] rounded-xl border border-white/10 px-2 pt-[22px] pb-1 grid gap-[3px] relative touch-none cursor-crosshair overflow-hidden"
          style={{ gridTemplateColumns: 'repeat(31, minmax(0, 1fr))' }}
        >
          {/* Optional Area / Line SVG RTA Layer behind all 31 sliders */}
          {(rtaStyle === 'area' || rtaStyle === 'line') && (
            <svg
              viewBox="0 0 1000 220"
              preserveAspectRatio="none"
              className="absolute inset-x-2 top-[22px] bottom-[26px] w-[calc(100%-16px)] h-[calc(100%-48px)] pointer-events-none z-0"
            >
              {rtaStyle === 'area' && (
                <polygon
                  points={`0,220 ${buildSvgRtaPoints()} 1000,220`}
                  fill="rgba(6, 182, 212, 0.24)"
                />
              )}
              <polyline
                points={buildSvgRtaPoints()}
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2.5"
                strokeLinejoin="round"
              />
            </svg>
          )}

          {/* Horizontal dB Reference Lines */}
          {[
            { label: '+15', frac: 0 },
            { label: '+6', frac: 0.3 },
            { label: tr("0 dB"), frac: 0.5, zero: true },
            { label: '-6', frac: 0.7 },
            { label: '-15', frac: 1 },
          ].map((line) => (
            <div
              key={line.label}
              className={`absolute left-1 right-1 pointer-events-none border-t ${
                line.zero ? 'border-cyan-400/35' : 'border-white/[0.06]'
              }`}
              style={{ top: `calc(22px + (100% - 66px) * ${line.frac})` }}
            >
              <span className="text-[8px] font-mono-num text-slate-500 bg-[#070a10]/80 px-0.5 -top-2 relative">
                {line.label}
              </span>
            </div>
          ))}

          {GEQ_BANDS_31.map((band, idx) => {
            const val = geq[idx] ?? 0.5;
            const db = eqGainNormToDb(val);
            const rtaEnergy = displayRta31[idx] ?? 0;
            const isHotFeedback = rtaEnergy > 0.72;
            const isCut = val < 0.48;
            const isBoost = val > 0.52;

            return (
              <div
                key={band.oscKey}
                onDoubleClick={() => onChangeBand(idx, 0.5)}
                className="flex flex-col items-center h-full relative z-10"
                title={`${band.label} Hz: ${db >= 0 ? '+' : ''}${db.toFixed(1)} dB (Doppio clic = 0 dB)`}
              >
                <div className="flex-1 w-full relative rounded-md bg-[#0b101b]/65 border border-white/[0.05] overflow-hidden flex justify-center">
                  {rtaStyle === 'bars' && (
                    <div
                      className="absolute bottom-0 left-0 right-0 transition-[height] duration-75 pointer-events-none"
                      style={{
                        height: `${Math.min(100, rtaEnergy * 100)}%`,
                        background: isHotFeedback
                          ? 'linear-gradient(to top, rgba(245,158,11,0.22), rgba(239,68,68,0.68))'
                          : 'linear-gradient(to top, rgba(6,182,212,0.08), rgba(6,182,212,0.34))',
                      }}
                    />
                  )}

                  <div
                    className="absolute w-1.5 rounded-full pointer-events-none"
                    style={{
                      bottom: val >= 0.5 ? '50%' : `${val * 100}%`,
                      height: `${Math.abs(val - 0.5) * 100}%`,
                      backgroundColor: isCut ? '#38bdf8' : isBoost ? '#f59e0b' : 'transparent',
                    }}
                  />

                  <div
                    className={`absolute left-0.5 right-0.5 h-3 rounded-[3px] border pointer-events-none ${
                      Math.abs(val - 0.5) < 0.015
                        ? 'bg-slate-700 border-slate-400/50'
                        : isCut
                          ? 'bg-cyan-500 border-cyan-200 shadow-[0_0_8px_rgba(6,182,212,0.6)]'
                          : 'bg-amber-500 border-amber-200 shadow-[0_0_8px_rgba(245,158,11,0.6)]'
                    }`}
                    style={{ bottom: `calc(${val * 100}% - 6px)` }}
                  />
                </div>

                <div className="h-[22px] pt-1 flex flex-col items-center justify-end leading-none">
                  <span
                    className={`text-[8px] font-mono-num tracking-tighter ${
                      isHotFeedback
                        ? 'text-red-400 font-extrabold'
                        : Math.abs(db) >= 0.5
                          ? 'text-cyan-300 font-bold'
                          : 'text-slate-400'
                    }`}
                  >
                    {band.label}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
