import React, { useEffect, useRef, useState } from 'react';
import type { DmxFixture, LightEnergy, LightingState, MeterFrame } from '@aura18/shared';
import { Sun, Zap, CloudFog, Power, Plus, Sparkles, Eye, Trash2 } from 'lucide-react';

import { tr } from '@aura18/shared';
const PALETTES = [
  { name: tr("Cyber Cyan / Magenta"), primary: '#06b6d4', secondary: '#d946ef' },
  { name: tr("Sunset Amber / Red"), primary: '#f59e0b', secondary: '#ef4444' },
  { name: tr("Ocean Blue / Emerald"), primary: '#3b82f6', secondary: '#10b981' },
  { name: tr("Arena White / Crimson"), primary: '#f8fafc', secondary: '#dc2626' },
];

interface LightingViewProps {
  lighting: LightingState;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onPatchLighting: (patch: Partial<LightingState>) => void;
}

export const LightingView: React.FC<LightingViewProps> = ({
  lighting,
  subscribeMeters,
  onPatchLighting,
}) => {
  const [stageMode, setStageMode] = useState<'3d' | '2d'>('3d');
  const [showPatch, setShowPatch] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const kickRef = useRef(0);
  const beatPhaseRef = useRef(0);
  const prevKickRef = useRef(0);

  useEffect(() => {
    return subscribeMeters((frame) => {
      const k = frame.ch[0] ?? 0;
      kickRef.current = k;
      if (k > 0.62 && prevKickRef.current <= 0.62) {
        beatPhaseRef.current = (beatPhaseRef.current + 1) % 8;
      }
      prevKickRef.current = k;
    });
  }, [subscribeMeters]);

  // 60fps Volumetric 3D / 2D Stage Visualizer
  useEffect(() => {
    let raf = 0;

    const render = () => {
      raf = requestAnimationFrame(render);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(320, Math.floor(rect.width));
      const H = Math.max(240, Math.floor(rect.height));
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep stage background
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#04060b');
      bg.addColorStop(0.65, '#090d18');
      bg.addColorStop(1, '#0e1422');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const activeScene = lighting.scenes.find((s) => s.id === lighting.activeSceneId) ?? null;
      const pal = PALETTES[lighting.paletteIndex % PALETTES.length];
      const colA = activeScene ? activeScene.colorPrimary : pal.primary;
      const colB = activeScene ? activeScene.colorSecondary : pal.secondary;
      const t = performance.now() / 1000;
      const speed =
        lighting.energy === 'intense'
          ? 2.6
          : lighting.energy === 'lively'
            ? 1.4
            : lighting.energy === 'calm'
              ? 0.5
              : 0;
      const pulse = lighting.autoMusic ? 0.52 + kickRef.current * 0.48 : 0.85;

      if (stageMode === '3d') {
        // Draw perspective stage deck trapezoid
        const backY = H * 0.62;
        const frontY = H * 0.92;
        ctx.fillStyle = '#0c111d';
        ctx.strokeStyle = 'rgba(148,163,184,0.18)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(W * 0.2, backY);
        ctx.lineTo(W * 0.8, backY);
        ctx.lineTo(W * 0.94, frontY);
        ctx.lineTo(W * 0.06, frontY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Overhead Aluminum Truss
        ctx.strokeStyle = 'rgba(148,163,184,0.3)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(W * 0.16, H * 0.14);
        ctx.lineTo(W * 0.84, H * 0.14);
        ctx.stroke();

        // Atmospheric Haze / Fog layer
        if (lighting.fogActive && !lighting.blackout) {
          const fogGrad = ctx.createRadialGradient(W * 0.5, H * 0.6, 20, W * 0.5, H * 0.6, W * 0.48);
          fogGrad.addColorStop(0, 'rgba(203,213,225,0.22)');
          fogGrad.addColorStop(1, 'rgba(15,23,42,0)');
          ctx.fillStyle = fogGrad;
          ctx.fillRect(0, 0, W, H);
        }

        // Volumetric Light Beams (additive blending!)
        if (!lighting.blackout) {
          ctx.globalCompositeOperation = 'lighter';
          const hazeBoost = lighting.fogActive ? 1.45 : 1.0;

          lighting.fixtures.forEach((fx, idx) => {
            if (!fx.enabled || fx.role === 'fog') return;
            const srcX = W * (0.5 + fx.x * 0.36);
            const srcY = H * (fx.role === 'front' ? 0.08 : 0.14);

            let beamColor = '#fde68a';
            let alpha = 0.25 * lighting.masterDimmer * hazeBoost;
            let targetX = srcX;
            let targetY = H * 0.78;
            let spread = 56;

            if (fx.role === 'front') {
              beamColor = '#fef3c7';
              alpha = 0.2 * lighting.frontDimmer * lighting.masterDimmer;
              spread = 78;
            } else if (fx.role === 'wash' || fx.role === 'back') {
              const swap = (idx + beatPhaseRef.current) % 2 === 0;
              beamColor = swap ? colA : colB;
              alpha = 0.34 * lighting.masterDimmer * pulse * hazeBoost;
              spread = 66;
            } else if (fx.role === 'moving') {
              beamColor = colB;
              alpha = 0.48 * lighting.masterDimmer * hazeBoost;
              targetX = srcX + Math.sin(t * speed + idx * 1.8) * (W * 0.22);
              targetY = H * (0.72 + Math.cos(t * speed * 1.3 + idx) * 0.14);
              spread = 34;
            } else if (fx.role === 'strobe') {
              const flash = (lighting.strobeActive && Math.sin(t * 55) > 0) || lighting.blinderActive;
              if (!flash) return;
              beamColor = '#ffffff';
              alpha = 0.75;
              spread = 160;
            }

            if (lighting.blinderActive) {
              beamColor = '#fffbeb';
              alpha = 0.65;
            }

            const g = ctx.createLinearGradient(srcX, srcY, targetX, targetY);
            g.addColorStop(0, beamColor);
            g.addColorStop(1, 'rgba(0,0,0,0)');

            ctx.save();
            ctx.globalAlpha = Math.min(0.9, alpha);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(srcX - 5, srcY);
            ctx.lineTo(srcX + 5, srcY);
            ctx.lineTo(targetX + spread, targetY);
            ctx.lineTo(targetX - spread, targetY);
            ctx.closePath();
            ctx.fill();

            // Floor light pool ellipse
            ctx.beginPath();
            ctx.ellipse(targetX, targetY, spread * 0.85, 13, 0, 0, Math.PI * 2);
            ctx.fillStyle = beamColor;
            ctx.globalAlpha = Math.min(0.55, alpha * 0.75);
            ctx.fill();
            ctx.restore();

            // Fixture lens dot
            ctx.beginPath();
            ctx.arc(srcX, srcY, 5, 0, Math.PI * 2);
            ctx.fillStyle = beamColor;
            ctx.fill();
          });
          ctx.globalCompositeOperation = 'source-over';
        }
      } else {
        // 2D Top-Down Plot View
        ctx.strokeStyle = 'rgba(148,163,184,0.2)';
        ctx.strokeRect(W * 0.12, H * 0.12, W * 0.76, H * 0.76);
        ctx.fillStyle = '#64748b';
        ctx.font = '11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('PUBBLICO (FRONTE PALCO)', W / 2, H * 0.94);

        lighting.fixtures.forEach((fx, idx) => {
          const x = W * (0.5 + fx.x * 0.36);
          const y = H * (0.5 + fx.z * 0.34);
          const col = !fx.enabled || lighting.blackout ? '#334155' : idx % 2 === 0 ? colA : colB;
          ctx.beginPath();
          ctx.arc(x, y, 12, 0, Math.PI * 2);
          ctx.fillStyle = `${col}44`;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = col;
          ctx.stroke();
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText(`${fx.name} (${fx.dmxAddress})`, x, y + 24);
        });
      }

      ctx.restore();
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [lighting, stageMode]);

  const addFixture = () => {
    const nextAddr =
      lighting.fixtures.reduce((m, f) => Math.max(m, f.dmxAddress), 0) + 16;
    const fx: DmxFixture = {
      id: `fx-${Date.now()}`,
      name: tr("Proiettore {v0}", { v0: lighting.fixtures.length + 1 }),
      kind: 'par',
      role: 'wash',
      dmxAddress: Math.min(500, nextAddr),
      x: (Math.random() - 0.5) * 1.4,
      y: 0.88,
      z: -0.55,
      enabled: true,
    };
    onPatchLighting({ fixtures: [...lighting.fixtures, fx] });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10] p-4 gap-3.5 overflow-y-auto">
      {/* Top Show Controls */}
      <div className="console-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onPatchLighting({ autoMusic: !lighting.autoMusic, activeSceneId: null })}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              lighting.autoMusic && !lighting.activeSceneId
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60 shadow-[0_0_14px_rgba(6,182,212,0.25)]'
                : 'bg-[#131926] text-slate-300 border-white/10'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {tr("Auto-Show Musicale")} {lighting.autoMusic ? 'ON' : 'OFF'}
          </button>

          {/* Energy buttons */}
          {(
            [
              ['calm', tr("Calma")],
              ['lively', tr("Vivace")],
              ['intense', tr("Incalzante")],
            ] as Array<[LightEnergy, string]>
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => onPatchLighting({ energy: id })}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                lighting.energy === id
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                  : 'bg-[#0c1018] text-slate-400 border-white/10'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {/* Live Flash / Override Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onPointerDown={() => onPatchLighting({ blinderActive: true })}
            onPointerUp={() => onPatchLighting({ blinderActive: false })}
            onPointerLeave={() => lighting.blinderActive && onPatchLighting({ blinderActive: false })}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1 border cursor-pointer ${
              lighting.blinderActive
                ? 'bg-amber-300 text-slate-950 border-white shadow-[0_0_24px_#fde68a]'
                : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
            }`}
          >
            <Sun className="w-3.5 h-3.5" /> BLINDER
          </button>

          <button
            type="button"
            onClick={() => onPatchLighting({ strobeActive: !lighting.strobeActive })}
            className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1 border cursor-pointer ${
              lighting.strobeActive
                ? 'bg-white text-slate-950 border-white'
                : 'bg-[#141b2a] text-slate-200 border-white/10'
            }`}
          >
            <Zap className="w-3.5 h-3.5" /> STROBO
          </button>

          <button
            type="button"
            onClick={() => onPatchLighting({ fogActive: !lighting.fogActive })}
            className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1 border cursor-pointer ${
              lighting.fogActive
                ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60'
                : 'bg-[#141b2a] text-slate-200 border-white/10'
            }`}
          >
            <CloudFog className="w-3.5 h-3.5" /> NEBBIA
          </button>

          <button
            type="button"
            onClick={() => onPatchLighting({ blackout: !lighting.blackout })}
            className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1 border cursor-pointer ${
              lighting.blackout
                ? 'bg-red-600 text-white border-red-400 shadow-[0_0_16px_rgba(239,68,68,0.6)]'
                : 'bg-[#141b2a] text-slate-300 border-white/10'
            }`}
          >
            <Power className="w-3.5 h-3.5" /> BLACKOUT
          </button>
        </div>
      </div>

      {/* Main 3D / 2D Stage Visualizer + Side Scene/Palette Deck */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-[340px]">
        <div className="lg:col-span-8 rounded-2xl overflow-hidden border border-white/10 relative min-h-[300px]">
          <canvas ref={canvasRef} className="w-full h-full block" />
          <div className="absolute top-3 left-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setStageMode(stageMode === '3d' ? '2d' : '3d')}
              className="px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur border border-white/15 text-xs font-bold text-cyan-300 flex items-center gap-1 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" /> {tr("Vista")} {stageMode === '3d' ? tr("Palco 3D") : tr("Pianta 2D")}
            </button>
            <button
              type="button"
              onClick={() => setShowPatch((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur border border-white/15 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              {tr("Patch DMX & Art-Net (")}{lighting.fixtures.length} {tr("fari)")}
            </button>
          </div>
        </div>

        {/* Right Deck: Dimmers, Palettes & Fixed Scenes */}
        <div className="lg:col-span-4 console-panel rounded-2xl p-4 flex flex-col gap-4">
          <div>
            <div className="text-xs font-bold text-slate-300 mb-2">{tr("Dimmer Generale & Luce Frontale")}</div>
            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="w-16 text-slate-400">{tr("Master")}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={lighting.masterDimmer}
                  onChange={(e) => onPatchLighting({ masterDimmer: parseFloat(e.target.value) })}
                  className="flex-1 accent-cyan-400"
                />
                <span className="w-9 text-right font-mono-num">{Math.round(lighting.masterDimmer * 100)}%</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 text-slate-400">{tr("Frontale")}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={lighting.frontDimmer}
                  onChange={(e) => onPatchLighting({ frontDimmer: parseFloat(e.target.value) })}
                  className="flex-1 accent-amber-300"
                />
                <span className="w-9 text-right font-mono-num">{Math.round(lighting.frontDimmer * 100)}%</span>
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-bold text-slate-300 mb-2">{tr("Tavolozze Armoniche (Auto-Show)")}</div>
            <div className="grid grid-cols-2 gap-2">
              {PALETTES.map((p, idx) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => onPatchLighting({ paletteIndex: idx, activeSceneId: null })}
                  className={`p-2 rounded-xl border text-left text-[11px] font-semibold cursor-pointer flex items-center gap-2 ${
                    lighting.paletteIndex === idx && !lighting.activeSceneId
                      ? 'bg-white/10 border-cyan-400 text-white'
                      : 'bg-[#090d16] border-white/10 text-slate-400'
                  }`}
                >
                  <span className="flex shrink-0">
                    <span className="w-3 h-3 rounded-l-full" style={{ backgroundColor: p.primary }} />
                    <span className="w-3 h-3 rounded-r-full" style={{ backgroundColor: p.secondary }} />
                  </span>
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs font-bold text-slate-300 mb-2">{tr("Scene Fisse")}</div>
            <div className="grid grid-cols-2 gap-2">
              {lighting.scenes.map((sc) => {
                const active = lighting.activeSceneId === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() =>
                      onPatchLighting({ activeSceneId: active ? null : sc.id })
                    }
                    className={`p-2.5 rounded-xl border text-left cursor-pointer ${
                      active
                        ? 'bg-cyan-500/20 border-cyan-400 text-white'
                        : 'bg-[#090d16] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <div className="text-xs font-bold">{sc.name}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5 uppercase">{sc.movement}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Art-Net & DMX Patch Panel */}
      {showPatch && (
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => onPatchLighting({ artNetEnabled: !lighting.artNetEnabled })}
                className={`px-3 py-1.5 rounded-lg font-bold border cursor-pointer ${
                  lighting.artNetEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                    : 'bg-[#121724] text-slate-400 border-white/10'
                }`}
              >
                {tr("Art-Net UDP 6454:")} {lighting.artNetEnabled ? 'IN TRASMISSIONE' : 'OFF'}
              </button>
              <input
                value={lighting.artNetIp}
                onChange={(e) => onPatchLighting({ artNetIp: e.target.value })}
                placeholder={tr("IP Nodo Art-Net o 255.255.255.255")}
                className="h-8 px-2.5 rounded-lg bg-[#070a10] border border-white/15 font-mono-num text-white"
              />
              <span className="text-slate-400">{tr("Universe:")}</span>
              <input
                type="number"
                min={0}
                max={15}
                value={lighting.artNetUniverse}
                onChange={(e) => onPatchLighting({ artNetUniverse: Number(e.target.value) })}
                className="w-14 h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 font-mono-num text-center text-white"
              />
            </div>

            <button
              type="button"
              onClick={addFixture}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> {tr("Aggiungi Faro DMX")}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {lighting.fixtures.map((fx) => (
              <div
                key={fx.id}
                className="p-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate">{fx.name}</div>
                  <div className="text-[10px] font-mono-num text-cyan-300">
                    DMX {fx.dmxAddress} · {fx.role}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={fx.enabled}
                    onChange={() =>
                      onPatchLighting({
                        fixtures: lighting.fixtures.map((f) =>
                          f.id === fx.id ? { ...f, enabled: !f.enabled } : f,
                        ),
                      })
                    }
                    className="accent-cyan-400 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onPatchLighting({
                        fixtures: lighting.fixtures.filter((f) => f.id !== fx.id),
                      })
                    }
                    className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
