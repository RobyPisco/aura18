import React, { useEffect, useRef } from 'react';
import {
  type ChannelStripState,
  type DynState,
  type GateState,
  COMP_RATIOS,
  compGainNormToDb,
  compThrNormToDb,
  eqFreqNormToHz,
  formatHz,
  gateRangeNormToDb,
  gateThrNormToDb, tr } from '@aura18/shared';
import { RotaryKnob } from './RotaryKnob';

const SC_FILTER_TYPES = [
  'LC 6dB',
  'LC 12dB',
  'HC 6dB',
  'HC 12dB',
  'BP 1.0',
  'BP 2.0',
  'BP 3.0',
  'BP 5.0',
  'BP 10.0',
] as const;

interface DynamicsCanvasProps {
  dyn?: DynState;
  gate?: GateState;
  channels?: ChannelStripState[];
  buses?: ChannelStripState[];
  inputLevel: number; // 0..1
  gr: number; // 0..1
  onChange: (path: string, value: unknown, label?: string) => void;
}

export const DynamicsCanvas: React.FC<DynamicsCanvasProps> = ({
  dyn,
  gate,
  channels = [],
  buses = [],
  inputLevel,
  gr,
  onChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !dyn) return;
    const dpr = window.devicePixelRatio || 1;
    const W = 240;
    const H = 200;
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#070a11';
    ctx.fillRect(0, 0, W, H);

    const pad = 22;
    const pw = W - pad * 2;
    const ph = H - pad * 2;

    // Grid
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const x = pad + (i / 4) * pw;
      const y = pad + (i / 4) * ph;
      ctx.beginPath();
      ctx.moveTo(x, pad);
      ctx.lineTo(x, pad + ph);
      ctx.moveTo(pad, y);
      ctx.lineTo(pad + pw, y);
      ctx.stroke();
    }

    // 1:1 Reference diagonal
    ctx.strokeStyle = 'rgba(148,163,184,0.22)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, pad + ph);
    ctx.lineTo(pad + pw, pad);
    ctx.stroke();
    ctx.setLineDash([]);

    // Transfer curve
    const thrDb = compThrNormToDb(dyn.thr); // -60..0
    const ratio = COMP_RATIOS[dyn.ratio] ?? 2.5;
    const makeup = compGainNormToDb(dyn.mgain);

    const dbToX = (db: number) => pad + ((db + 60) / 60) * pw;
    const dbToY = (db: number) => pad + ph - (Math.max(-60, Math.min(0, db)) + 60) / 60 * ph;

    ctx.beginPath();
    for (let db = -60; db <= 0; db += 1) {
      let outDb = db;
      if (dyn.on) {
        if (dyn.mode === 0 && db > thrDb) {
          outDb = thrDb + (db - thrDb) / ratio;
        } else if (dyn.mode === 1 && db < thrDb) {
          outDb = thrDb - (thrDb - db) * Math.min(4, ratio);
        }
        outDb += makeup;
      }
      const x = dbToX(db);
      const y = dbToY(outDb);
      if (db === -60) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = dyn.on ? '#f59e0b' : '#64748b';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Live signal dot
    const liveDb = -60 + inputLevel * 60;
    let liveOut = liveDb;
    if (dyn.on && dyn.mode === 0 && liveDb > thrDb) liveOut = thrDb + (liveDb - thrDb) / ratio + makeup;
    ctx.beginPath();
    ctx.arc(dbToX(liveDb), dbToY(liveOut), 5, 0, Math.PI * 2);
    ctx.fillStyle = '#22d3ee';
    ctx.shadowColor = '#22d3ee';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.restore();
  }, [dyn, inputLevel]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Compressor / Expander Panel */}
      {dyn && (
        <div className="console-panel rounded-xl p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChange('dyn.on', !dyn.on, tr("Compressor On/Off"))}
                className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                  dyn.on
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                    : 'bg-[#141a27] text-slate-400 border-white/10'
                }`}
              >
                {dyn.mode === 0 ? 'COMPRESSORE' : 'EXPANDER'} {dyn.on ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => onChange('dyn.mode', dyn.mode === 0 ? 1 : 0, tr("Comp/Exp Mode"))}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-[#0a0e16] border border-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                {dyn.mode === 0 ? tr("Passa a EXP") : tr("Passa a COMP")}
              </button>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono-num">
              <span className="text-slate-400">GR</span>
              <div className="w-20 h-2.5 rounded bg-[#070a10] border border-white/10 overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-[width] duration-75"
                  style={{ width: `${Math.min(1, gr) * 100}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-4">
            <canvas
              ref={canvasRef}
              className="w-[240px] h-[200px] rounded-lg border border-white/10 shrink-0"
            />
            <div className="grid grid-cols-3 gap-3 flex-1">
              <RotaryKnob
                label={tr("Thresh")}
                value={dyn.thr}
                onChange={(v) => onChange('dyn.thr', v, tr("Comp Threshold"))}
                valueText={`${compThrNormToDb(dyn.thr).toFixed(1)}dB`}
                accent="#f59e0b"
              />
              <RotaryKnob
                label={tr("Ratio")}
                value={dyn.ratio / (COMP_RATIOS.length - 1)}
                onChange={(v) => onChange('dyn.ratio', Math.round(v * (COMP_RATIOS.length - 1)), tr("Comp Ratio"))}
                valueText={`${COMP_RATIOS[dyn.ratio]}:1`}
                accent="#f59e0b"
              />
              <RotaryKnob
                label={tr("Make-up")}
                value={dyn.mgain}
                onChange={(v) => onChange('dyn.mgain', v, tr("Comp Make-up"))}
                valueText={`+${compGainNormToDb(dyn.mgain).toFixed(1)}`}
                accent="#f59e0b"
                defaultValue={0}
              />
              <RotaryKnob
                label={tr("Attack")}
                value={dyn.attack}
                onChange={(v) => onChange('dyn.attack', v, tr("Comp Attack"))}
                valueText={`${Math.round(dyn.attack * 120)}ms`}
                accent="#38bdf8"
              />
              <RotaryKnob
                label={tr("Release")}
                value={dyn.release}
                onChange={(v) => onChange('dyn.release', v, tr("Comp Release"))}
                valueText={`${Math.round(5 + dyn.release * 3995)}ms`}
                accent="#38bdf8"
              />
              <RotaryKnob
                label={tr("Mix")}
                value={dyn.mix}
                onChange={(v) => onChange('dyn.mix', v, tr("Comp Mix"))}
                valueText={`${Math.round(dyn.mix * 100)}%`}
                accent="#22c55e"
                defaultValue={1}
              />
            </div>
          </div>

          {/* Compressor Sidechain & Key Filter (XR18 Hardware) */}
          <div className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300/90">{tr("Sidechain:")}</span>
            <select
              value={dyn.keysrc ?? 0}
              onChange={(e) => onChange('dyn.keysrc', Number(e.target.value), tr("Comp Key Source"))}
              className="h-7 px-2 rounded-lg bg-[#080b12] border border-white/15 text-xs text-white"
            >
              <option value={0}>{tr("Self (Canale stesso)")}</option>
              {channels.map((c) => (
                <option key={c.id} value={c.index}>
                  CH {String(c.index).padStart(2, '0')} · {c.name || `CH ${c.index}`}
                </option>
              ))}
              {buses.map((b) => (
                <option key={b.id} value={16 + b.index}>
                  {tr("Bus")} {b.index} · {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onChange('dyn.filterOn', !dyn.filterOn, tr("Comp SC Filter"))}
              className={`h-7 px-2.5 rounded-lg text-[10px] font-bold border cursor-pointer ${
                dyn.filterOn
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                  : 'bg-[#121827] text-slate-400 border-white/10'
              }`}
            >
              {tr("Filtro")} {dyn.filterOn ? 'ON' : 'OFF'}
            </button>
            {dyn.filterOn && (
              <>
                <select
                  value={dyn.filterType ?? 4}
                  onChange={(e) => onChange('dyn.filterType', Number(e.target.value), tr("Comp SC Type"))}
                  className="h-7 px-1.5 rounded-lg bg-[#080b12] border border-white/10 text-[11px] text-cyan-300"
                >
                  {SC_FILTER_TYPES.map((t, i) => (
                    <option key={t} value={i}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={dyn.filterFreq ?? 0.5}
                  onChange={(e) => onChange('dyn.filterFreq', parseFloat(e.target.value), tr("Comp SC Freq"))}
                  className="w-24 accent-cyan-400"
                />
                <span className="font-mono-num text-[10px] text-cyan-300">
                  {formatHz(eqFreqNormToHz(dyn.filterFreq ?? 0.5))} Hz
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Noise Gate Panel */}
      {gate && (
        <div className="console-panel rounded-xl p-4 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => onChange('gate.on', !gate.on, tr("Gate On/Off"))}
              className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                gate.on
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                  : 'bg-[#141a27] text-slate-400 border-white/10'
              }`}
            >
              GATE / EXPANDER {gate.on ? 'ON' : 'OFF'}
            </button>
            <select
              value={gate.mode}
              onChange={(e) => onChange('gate.mode', Number(e.target.value), tr("Gate Mode"))}
              className="bg-[#0a0e16] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-slate-200"
            >
              <option value={0}>{tr("Expander 2:1")}</option>
              <option value={1}>{tr("Expander 3:1")}</option>
              <option value={2}>{tr("Expander 4:1")}</option>
              <option value={3}>Gate</option>
              <option value={4}>{tr("Ducker")}</option>
            </select>
          </div>

          <div className="grid grid-cols-3 gap-4 py-4">
            <RotaryKnob
              label={tr("Thresh")}
              value={gate.thr}
              onChange={(v) => onChange('gate.thr', v, tr("Gate Threshold"))}
              valueText={`${gateThrNormToDb(gate.thr).toFixed(1)}dB`}
              accent="#10b981"
              size={50}
            />
            <RotaryKnob
              label={tr("Range")}
              value={gate.range}
              onChange={(v) => onChange('gate.range', v, tr("Gate Range"))}
              valueText={`${gateRangeNormToDb(gate.range).toFixed(0)}dB`}
              accent="#10b981"
              size={50}
            />
            <RotaryKnob
              label={tr("Attack")}
              value={gate.attack}
              onChange={(v) => onChange('gate.attack', v, tr("Gate Attack"))}
              valueText={`${Math.round(gate.attack * 120)}ms`}
              accent="#38bdf8"
              size={50}
            />
            <RotaryKnob
              label={tr("Hold")}
              value={gate.hold}
              onChange={(v) => onChange('gate.hold', v, tr("Gate Hold"))}
              valueText={`${Math.round(gate.hold * 2000)}ms`}
              accent="#38bdf8"
              size={50}
            />
            <RotaryKnob
              label={tr("Release")}
              value={gate.release}
              onChange={(v) => onChange('gate.release', v, tr("Gate Release"))}
              valueText={`${Math.round(5 + gate.release * 3995)}ms`}
              accent="#38bdf8"
              size={50}
            />
          </div>

          {/* Gate Sidechain & Key Filter (perfect for Kick/Snare bleed rejection!) */}
          <div className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300/90">{tr("Key Filter:")}</span>
            <select
              value={gate.keysrc ?? 0}
              onChange={(e) => onChange('gate.keysrc', Number(e.target.value), tr("Gate Key Source"))}
              className="h-7 px-2 rounded-lg bg-[#080b12] border border-white/15 text-xs text-white"
            >
              <option value={0}>{tr("Self (Canale stesso)")}</option>
              {channels.map((c) => (
                <option key={c.id} value={c.index}>
                  CH {String(c.index).padStart(2, '0')} · {c.name || `CH ${c.index}`}
                </option>
              ))}
              {buses.map((b) => (
                <option key={b.id} value={16 + b.index}>
                  {tr("Bus")} {b.index} · {b.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onChange('gate.filterOn', !gate.filterOn, tr("Gate Key Filter"))}
              className={`h-7 px-2.5 rounded-lg text-[10px] font-bold border cursor-pointer ${
                gate.filterOn
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                  : 'bg-[#121827] text-slate-400 border-white/10'
              }`}
            >
              {tr("Filtro")} {gate.filterOn ? 'ON' : 'OFF'}
            </button>
            {gate.filterOn && (
              <>
                <select
                  value={gate.filterType ?? 4}
                  onChange={(e) => onChange('gate.filterType', Number(e.target.value), tr("Gate SC Type"))}
                  className="h-7 px-1.5 rounded-lg bg-[#080b12] border border-white/10 text-[11px] text-emerald-300"
                >
                  {SC_FILTER_TYPES.map((t, i) => (
                    <option key={t} value={i}>
                      {t}
                    </option>
                  ))}
                </select>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={gate.filterFreq ?? 0.5}
                  onChange={(e) => onChange('gate.filterFreq', parseFloat(e.target.value), tr("Gate SC Freq"))}
                  className="w-24 accent-emerald-400"
                />
                <span className="font-mono-num text-[10px] text-emerald-300">
                  {formatHz(eqFreqNormToHz(gate.filterFreq ?? 0.5))} Hz
                </span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
