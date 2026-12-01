import React, { useEffect, useRef, useState } from 'react';
import {
  type EqBand,
  type EqBandType,
  EQ_BAND_TYPE_LABELS,
  eqFreqNormToHz,
  eqGainNormToDb,
  eqQNormToVal,
  evaluateTotalEqDb,
  formatHz,
  hpfNormToHz, tr } from '@aura18/shared';
import { RotaryKnob } from './RotaryKnob';

const BAND_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#38bdf8', '#a855f7', '#ec4899'];
const FREQ_GRID = [30, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 16000];

interface EqCanvasProps {
  eqOn: boolean;
  bands: EqBand[];
  hpfOn?: boolean;
  hpfFreq?: number;
  rta: number[];
  onToggleEq: () => void;
  onToggleHpf?: () => void;
  onChangeHpfFreq?: (val: number) => void;
  onChangeBand: (index: number, field: keyof EqBand, value: number) => void;
}

export const EqCanvas: React.FC<EqCanvasProps> = ({
  eqOn,
  bands,
  hpfOn = false,
  hpfFreq = 0.3,
  rta,
  onToggleEq,
  onToggleHpf,
  onChangeHpfFreq,
  onChangeBand,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [activeBand, setActiveBand] = useState<number>(0);
  const draggingBandRef = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(300, Math.floor(rect.width));
    const H = Math.max(180, Math.floor(rect.height));
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#070a11');
    bg.addColorStop(1, '#0b101b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const padL = 34;
    const padR = 14;
    const padT = 14;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const midY = padT + plotH / 2;

    const hzToX = (hz: number) => padL + (Math.log10(hz / 20) / 3) * plotW;
    const dbToY = (db: number) => midY - (db / 18) * (plotH / 2);

    // Frequency grid lines
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    for (const hz of FREQ_GRID) {
      const x = hzToX(hz);
      ctx.strokeStyle = 'rgba(148,163,184,0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(formatHz(hz), x, H - 7);
    }

    // dB grid lines
    ctx.textAlign = 'right';
    for (const db of [-15, -10, -5, 0, 5, 10, 15]) {
      const y = dbToY(db);
      ctx.strokeStyle = db === 0 ? 'rgba(148,163,184,0.32)' : 'rgba(148,163,184,0.09)';
      ctx.lineWidth = db === 0 ? 1.2 : 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      ctx.fillStyle = db === 0 ? '#94a3b8' : '#475569';
      ctx.fillText(`${db > 0 ? '+' : ''}${db}`, padL - 6, y + 3);
    }

    // 100-band RTA Spectrum underlay
    if (rta.length > 0) {
      const barW = plotW / rta.length;
      const rtaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
      rtaGrad.addColorStop(0, 'rgba(34,211,238,0.45)');
      rtaGrad.addColorStop(0.6, 'rgba(59,130,246,0.22)');
      rtaGrad.addColorStop(1, 'rgba(30,58,138,0.05)');
      ctx.fillStyle = rtaGrad;

      for (let i = 0; i < rta.length; i++) {
        const mag = Math.max(0, Math.min(1, rta[i]));
        const bh = mag * plotH * 0.92;
        const x = padL + i * barW;
        ctx.fillRect(x, padT + plotH - bh, Math.max(1.5, barW - 1), bh);
      }
    }

    // Total EQ Curve
    ctx.beginPath();
    const samples = 180;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const hz = eqFreqNormToHz(t);
      const db = eqOn
        ? evaluateTotalEqDb(bands, hz, hpfOn, hpfFreq)
        : hpfOn
          ? evaluateTotalEqDb([], hz, true, hpfFreq)
          : 0;
      const x = padL + t * plotW;
      const y = dbToY(Math.max(-18, Math.min(18, db)));
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }

    // Soft fill under/over 0dB line
    ctx.save();
    ctx.lineTo(padL + plotW, midY);
    ctx.lineTo(padL, midY);
    ctx.closePath();
    ctx.fillStyle = eqOn ? 'rgba(6,182,212,0.14)' : 'rgba(100,116,139,0.08)';
    ctx.fill();
    ctx.restore();

    // Glowing stroke
    ctx.strokeStyle = eqOn ? '#22d3ee' : '#64748b';
    ctx.lineWidth = eqOn ? 2.4 : 1.5;
    ctx.shadowColor = eqOn ? 'rgba(34,211,238,0.75)' : 'transparent';
    ctx.shadowBlur = eqOn ? 8 : 0;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Band Control Nodes
    bands.forEach((b, idx) => {
      const bx = padL + b.f * plotW;
      const by = dbToY(eqGainNormToDb(b.g));
      const color = BAND_COLORS[idx % BAND_COLORS.length];
      const isSelected = idx === activeBand;

      ctx.beginPath();
      ctx.arc(bx, by, isSelected ? 10 : 8, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? color : '#0f172a';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#020617' : '#f8fafc';
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(idx + 1), bx, by + 3.5);
    });

    ctx.restore();
  }, [bands, eqOn, hpfOn, hpfFreq, rta, activeBand]);

  const pointerToPlot = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 34;
    const padR = 14;
    const padT = 14;
    const padB = 24;
    const plotW = rect.width - padL - padR;
    const plotH = rect.height - padT - padB;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const fNorm = Math.max(0, Math.min(1, (x - padL) / plotW));
    const db = ((padT + plotH / 2 - y) / (plotH / 2)) * 18;
    const gNorm = Math.max(0, Math.min(1, db / 30 + 0.5));
    return { x, y, fNorm, gNorm, padL, padT, plotW, plotH };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = pointerToPlot(e);
    let nearest = -1;
    let bestDist = 26;
    bands.forEach((b, idx) => {
      const bx = p.padL + b.f * p.plotW;
      const by = p.padT + p.plotH / 2 - (eqGainNormToDb(b.g) / 18) * (p.plotH / 2);
      const dist = Math.hypot(p.x - bx, p.y - by);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = idx;
      }
    });
    if (nearest >= 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingBandRef.current = nearest;
      setActiveBand(nearest);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const idx = draggingBandRef.current;
    if (idx === null) return;
    const p = pointerToPlot(e);
    onChangeBand(idx, 'f', p.fNorm);
    onChangeBand(idx, 'g', p.gNorm);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingBandRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const b = bands[activeBand];
    if (!b) return;
    const delta = e.deltaY > 0 ? 0.04 : -0.04;
    onChangeBand(activeBand, 'q', Math.max(0, Math.min(1, b.q + delta)));
  };

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleEq}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold tracking-wider border cursor-pointer transition-all ${
              eqOn
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60 shadow-[0_0_12px_rgba(6,182,212,0.25)]'
                : 'bg-[#141a27] text-slate-400 border-white/10 hover:text-white'
            }`}
          >
            EQ {eqOn ? tr('ATTIVO') : 'BYPASS'}
          </button>

          {onToggleHpf && (
            <div className="flex items-center gap-2 bg-[#0b0f18] px-2.5 py-1 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={onToggleHpf}
                className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                  hpfOn ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40' : 'text-slate-400'
                }`}
              >
                LOW CUT
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={hpfFreq}
                onChange={(e) => onChangeHpfFreq?.(parseFloat(e.target.value))}
                className="w-20 accent-amber-400 h-1.5"
              />
              <span className="text-[11px] font-mono-num text-amber-300 w-12">
                {Math.round(hpfNormToHz(hpfFreq))} Hz
              </span>
            </div>
          )}
        </div>
        <span className="text-[11px] text-slate-500">
          {tr("Trascina i nodi sul grafico · Rotellina mouse = Q · RTA 100 bande live")}
        </span>
      </div>

      {/* Main EQ + RTA Interactive Canvas */}
      <div className="flex-1 min-h-[220px] rounded-xl overflow-hidden border border-white/10 shadow-inner">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          className="w-full h-full block cursor-crosshair touch-none"
        />
      </div>

      {/* Band Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
        {bands.map((b, idx) => {
          const color = BAND_COLORS[idx % BAND_COLORS.length];
          const isSelected = idx === activeBand;
          const gainDb = eqGainNormToDb(b.g);
          return (
            <div
              key={idx}
              onClick={() => setActiveBand(idx)}
              className={`rounded-xl p-2.5 border transition-all cursor-pointer ${
                isSelected
                  ? 'bg-[#141b2a] border-white/25'
                  : 'bg-[#0d121c] border-white/[0.07] hover:border-white/15'
              }`}
              style={isSelected ? { boxShadow: `inset 0 2px 0 ${color}` } : undefined}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold flex items-center gap-1.5" style={{ color }}>
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                  {tr("Banda")} {idx + 1}
                </span>
                <select
                  value={b.type}
                  onChange={(e) => onChangeBand(idx, 'type', Number(e.target.value) as EqBandType)}
                  className="bg-[#070a10] border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono-num text-slate-200"
                >
                  {Object.entries(EQ_BAND_TYPE_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-around">
                <RotaryKnob
                  label={tr("Freq")}
                  value={b.f}
                  onChange={(v) => onChangeBand(idx, 'f', v)}
                  valueText={`${formatHz(eqFreqNormToHz(b.f))}Hz`}
                  size={40}
                  accent={color}
                  defaultValue={0.5}
                />
                <RotaryKnob
                  label="Gain"
                  value={b.g}
                  onChange={(v) => onChangeBand(idx, 'g', v)}
                  valueText={`${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)}`}
                  size={40}
                  accent={color}
                  bipolar
                  defaultValue={0.5}
                />
                <RotaryKnob
                  label="Q"
                  value={b.q}
                  onChange={(v) => onChangeBand(idx, 'q', v)}
                  valueText={eqQNormToVal(b.q).toFixed(1)}
                  size={40}
                  accent={color}
                  defaultValue={0.55}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
