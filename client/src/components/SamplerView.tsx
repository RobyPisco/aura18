import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PadSynthPreset, SamplerBank, SamplerPad, SamplerState } from '@aura18/shared';
import { Grid, Plus, Square, Settings2, Upload, Trash2, X, Volume2 } from 'lucide-react';

import { tr } from '@aura18/shared';
interface ActiveVoice {
  padId: string;
  chokeGroup: number;
  stop: (fadeSec?: number) => void;
}

function playSynthPad(
  ctx: AudioContext,
  preset: PadSynthPreset,
  dest: AudioNode,
  loop: boolean,
): { stop: (fadeSec?: number) => void; durationSec: number } {
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.85, ctx.currentTime);
  master.connect(dest);
  const stopFns: Array<() => void> = [];
  let durationSec = 2.2;

  const now = ctx.currentTime;

  if (preset === 'subdrop') {
    durationSec = 2.6;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 2.4);
    master.gain.setValueAtTime(0.95, now);
    master.gain.exponentialRampToValueAtTime(0.001, now + 2.5);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 2.6);
    stopFns.push(() => osc.stop());
  } else if (preset === 'cinematic' || preset === 'warmpad') {
    durationSec = loop ? 60 : 4.2;
    const freqs = preset === 'cinematic' ? [130.81, 196.0, 261.63, 392.0] : [220, 277.18, 329.63, 440];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.value = f;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = preset === 'cinematic' ? 950 : 680;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.35);
      if (!loop) g.gain.exponentialRampToValueAtTime(0.001, now + 4.0);
      osc.connect(flt);
      flt.connect(g);
      g.connect(master);
      osc.start(now);
      if (!loop) osc.stop(now + 4.2);
      stopFns.push(() => osc.stop());
    });
  } else if (preset === 'riser') {
    durationSec = 3.2;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(1400, now + 3.0);
    master.gain.setValueAtTime(0.05, now);
    master.gain.linearRampToValueAtTime(0.7, now + 2.9);
    master.gain.exponentialRampToValueAtTime(0.001, now + 3.2);
    osc.connect(master);
    osc.start(now);
    osc.stop(now + 3.2);
    stopFns.push(() => osc.stop());
  } else if (preset === 'applause') {
    durationSec = 3.0;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const env = Math.sin((Math.PI * i) / data.length);
      data[i] = (Math.random() * 2 - 1) * env * (0.4 + 0.6 * Math.abs(Math.sin(i * 0.015)));
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.value = 1300;
    flt.Q.value = 0.8;
    src.connect(flt);
    flt.connect(master);
    src.start(now);
    stopFns.push(() => src.stop());
  } else if (preset === 'countin') {
    durationSec = 2.0;
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = i === 0 ? 1400 : 980;
      const t0 = now + i * 0.48;
      g.gain.setValueAtTime(0.6, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.06);
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(t0 + 0.07);
      stopFns.push(() => osc.stop());
    }
  } else if (preset === 'airhorn') {
    durationSec = 1.4;
    [390, 466, 587].forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.94, now);
      osc.frequency.linearRampToValueAtTime(f, now + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.35);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 1.4);
      stopFns.push(() => osc.stop());
    });
  } else {
    // bell
    durationSec = 2.4;
    [880, 1760, 2637].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.35 / (idx + 1), now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 2.3);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 2.4);
      stopFns.push(() => osc.stop());
    });
  }

  return {
    durationSec,
    stop: (fadeSec = 0.15) => {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(0.001, master.gain.value), t);
      master.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, fadeSec));
      window.setTimeout(() => {
        stopFns.forEach((fn) => {
          try {
            fn();
          } catch {
            // ignore
          }
        });
      }, fadeSec * 1000 + 40);
    },
  };
}

interface SamplerViewProps {
  sampler: SamplerState;
  isLocalhost: boolean;
  lastTriggeredPadId: { id: string; seq: number } | null;
  onUpdateSampler: (next: SamplerState) => void;
}

export const SamplerView: React.FC<SamplerViewProps> = ({
  sampler,
  isLocalhost,
  lastTriggeredPadId,
  onUpdateSampler,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [editingPad, setEditingPad] = useState<SamplerPad | null>(null);
  const [playingPadIds, setPlayingPadIds] = useState<string[]>([]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const voicesRef = useRef<Map<string, ActiveVoice>>(new Map());

  const activeBank: SamplerBank =
    sampler.banks.find((b) => b.id === sampler.activeBankId) ?? sampler.banks[0];

  const syncPlayingState = () => {
    setPlayingPadIds(Array.from(voicesRef.current.keys()));
  };

  const stopAll = useCallback((fadeSec = 0.25) => {
    for (const v of voicesRef.current.values()) {
      v.stop(fadeSec);
    }
    voicesRef.current.clear();
    syncPlayingState();
  }, []);

  const playPadLocal = useCallback(
    async (pad: SamplerPad) => {
      // Handle Retrigger behavior if already playing
      const existing = voicesRef.current.get(pad.id);
      if (existing) {
        if (pad.retrigger === 'stop') {
          existing.stop(pad.fadeOutSec);
          voicesRef.current.delete(pad.id);
          syncPlayingState();
          return;
        }
        if (pad.retrigger === 'restart') {
          existing.stop(0.03);
          voicesRef.current.delete(pad.id);
        }
      }

      // Choke group: stop other pads in the same chokeGroup (1..8)
      if (pad.chokeGroup > 0) {
        for (const [id, v] of voicesRef.current.entries()) {
          if (id !== pad.id && v.chokeGroup === pad.chokeGroup) {
            v.stop(0.05);
            voicesRef.current.delete(id);
          }
        }
      }

      if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();

      const outGain = ctx.createGain();
      outGain.gain.value = pad.volume * sampler.masterVolume;
      outGain.connect(ctx.destination);

      if (pad.audioDataUrl) {
        const res = await fetch(pad.audioDataUrl);
        const arr = await res.arrayBuffer();
        const audioBuf = await ctx.decodeAudioData(arr);
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.loop = pad.mode === 'loop';
        const startOffset = pad.trimStart * audioBuf.duration;
        const endOffset = Math.max(startOffset + 0.05, pad.trimEnd * audioBuf.duration);
        const playDur = endOffset - startOffset;

        if (pad.fadeInSec > 0.01) {
          outGain.gain.setValueAtTime(0.001, ctx.currentTime);
          outGain.gain.linearRampToValueAtTime(
            pad.volume * sampler.masterVolume,
            ctx.currentTime + pad.fadeInSec,
          );
        }
        src.connect(outGain);
        src.start(0, startOffset, src.loop ? undefined : playDur);

        const voice: ActiveVoice = {
          padId: pad.id,
          chokeGroup: pad.chokeGroup,
          stop: (fade = pad.fadeOutSec) => {
            const t = ctx.currentTime;
            outGain.gain.setValueAtTime(Math.max(0.001, outGain.gain.value), t);
            outGain.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, fade));
            window.setTimeout(() => {
              try {
                src.stop();
              } catch {
                // ignore
              }
            }, fade * 1000 + 30);
          },
        };
        voicesRef.current.set(pad.id, voice);
        syncPlayingState();
        src.onended = () => {
          if (voicesRef.current.get(pad.id) === voice) {
            voicesRef.current.delete(pad.id);
            syncPlayingState();
          }
        };
      } else if (pad.synthPreset !== 'none') {
        const { stop, durationSec } = playSynthPad(
          ctx,
          pad.synthPreset,
          outGain,
          pad.mode === 'loop' || pad.mode === 'hold',
        );
        const voice: ActiveVoice = {
          padId: pad.id,
          chokeGroup: pad.chokeGroup,
          stop,
        };
        voicesRef.current.set(pad.id, voice);
        syncPlayingState();
        if (pad.mode === 'oneshot') {
          window.setTimeout(() => {
            if (voicesRef.current.get(pad.id) === voice) {
              voicesRef.current.delete(pad.id);
              syncPlayingState();
            }
          }, durationSec * 1000);
        }
      }
    },
    [sampler.masterVolume],
  );

  // Remote pad triggers received over WS execute on the main PC
  useEffect(() => {
    if (!lastTriggeredPadId || !isLocalhost) return;
    for (const b of sampler.banks) {
      const found = b.pads.find((p) => p.id === lastTriggeredPadId.id);
      if (found) {
        playPadLocal(found);
        break;
      }
    }
  }, [lastTriggeredPadId, isLocalhost, sampler.banks, playPadLocal]);

  const triggerPad = (pad: SamplerPad) => {
    if (isLocalhost) {
      playPadLocal(pad);
    } else {
      fetch(`/api/sampler/trigger/${pad.id}`, { method: 'POST' }).catch(() => {});
    }
  };

  // Keyboard shortcuts (pad key + Esc to stop all)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || editingPad) return;
      if (e.repeat) return;
      if (e.key === 'Escape') {
        stopAll(0.3);
        return;
      }
      const match = activeBank.pads.find(
        (p) => p.keyShortcut?.toLowerCase() === e.key.toLowerCase(),
      );
      if (match) triggerPad(match);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeBank, editingPad, stopAll]);

  const saveSampler = async (next: SamplerState) => {
    onUpdateSampler(next);
    await fetch('/api/sampler', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sampler: next }),
    });
  };

  const addBank = () => {
    const name = window.prompt(tr("Nome nuovo banco campionatore:"));
    if (!name?.trim()) return;
    const newBank: SamplerBank = {
      id: `bank-${Date.now()}`,
      name: name.trim(),
      cols: 4,
      rows: 2,
      pads: Array.from({ length: 8 }, (_, i) => ({
        id: `pad-${Date.now()}-${i}`,
        label: tr("Pad {v0}", { v0: i + 1 }),
        color: '#06b6d4',
        keyShortcut: String(i + 1),
        mode: 'oneshot',
        retrigger: 'restart',
        volume: 0.85,
        fadeInSec: 0.01,
        fadeOutSec: 0.2,
        trimStart: 0,
        trimEnd: 1,
        chokeGroup: 0,
        synthPreset: 'bell',
      })),
    };
    saveSampler({
      ...sampler,
      banks: [...sampler.banks, newBank],
      activeBankId: newBank.id,
    });
  };

  const changeGridSize = (cols: number, rows: number) => {
    const needed = cols * rows;
    const nextPads = [...activeBank.pads];
    while (nextPads.length < needed) {
      const idx = nextPads.length + 1;
      nextPads.push({
        id: `pad-${Date.now()}-${idx}`,
        label: tr("Pad {idx}", { idx }),
        color: '#38bdf8',
        mode: 'oneshot',
        retrigger: 'restart',
        volume: 0.85,
        fadeInSec: 0.01,
        fadeOutSec: 0.2,
        trimStart: 0,
        trimEnd: 1,
        chokeGroup: 0,
        synthPreset: 'bell',
      });
    }
    const updatedBank: SamplerBank = { ...activeBank, cols, rows, pads: nextPads.slice(0, needed) };
    saveSampler({
      ...sampler,
      banks: sampler.banks.map((b) => (b.id === activeBank.id ? updatedBank : b)),
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10] p-4 gap-3 overflow-y-auto">
      {/* Top Bank Tabs & Master Transport */}
      <div className="console-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Grid className="w-4 h-4 text-cyan-400 mr-1" />
          {sampler.banks.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => saveSampler({ ...sampler, activeBankId: b.id })}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                b.id === activeBank.id
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                  : 'bg-[#121724] text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              {b.name}
            </button>
          ))}
          <button
            type="button"
            onClick={addBank}
            className="px-2.5 py-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e2940] border border-white/10 text-xs font-semibold text-cyan-300 flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> {tr("Banco")}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 bg-[#070a10] px-3 py-1.5 rounded-xl border border-white/10 text-xs">
            <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={sampler.masterVolume}
              onChange={(e) =>
                saveSampler({ ...sampler, masterVolume: parseFloat(e.target.value) })
              }
              className="w-20 accent-cyan-400"
            />
          </div>

          {editMode && (
            <div className="flex items-center gap-1.5 text-xs bg-[#070a10] px-2.5 py-1 rounded-xl border border-white/10">
              <span className="text-slate-400">{tr("Griglia:")}</span>
              <select
                value={`${activeBank.cols}x${activeBank.rows}`}
                onChange={(e) => {
                  const [c, r] = e.target.value.split('x').map(Number);
                  changeGridSize(c, r);
                }}
                className="bg-transparent font-mono-num text-cyan-300 font-bold"
              >
                <option value="4x2">{tr("4 × 2 (8 pad)")}</option>
                <option value="4x4">{tr("4 × 4 (16 pad)")}</option>
                <option value="6x4">{tr("6 × 4 (24 pad)")}</option>
                <option value="8x4">{tr("8 × 4 (32 pad)")}</option>
                <option value="8x8">{tr("8 × 8 (64 pad)")}</option>
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              editMode
                ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                : 'bg-[#141a27] text-slate-300 border-white/10 hover:text-white'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            {editMode ? tr("Esci Modifica") : tr("Modifica Pad")}
          </button>

          <button
            type="button"
            onClick={() => stopAll(0.25)}
            className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
            {tr("Ferma Tutto (Esc)")}
          </button>
        </div>
      </div>

      {/* Pad Matrix */}
      <div
        className="flex-1 grid gap-3 min-h-[320px]"
        style={{
          gridTemplateColumns: `repeat(${activeBank.cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${activeBank.rows}, minmax(96px, 1fr))`,
        }}
      >
        {activeBank.pads.map((pad) => {
          const isPlaying = playingPadIds.includes(pad.id);
          return (
            <button
              key={pad.id}
              type="button"
              onPointerDown={() => {
                if (editMode) {
                  setEditingPad(pad);
                } else {
                  triggerPad(pad);
                }
              }}
              onPointerUp={() => {
                if (!editMode && pad.mode === 'hold') {
                  const v = voicesRef.current.get(pad.id);
                  if (v) {
                    v.stop(pad.fadeOutSec);
                    voicesRef.current.delete(pad.id);
                    syncPlayingState();
                  }
                }
              }}
              className="relative rounded-2xl border p-3 flex flex-col justify-between text-left transition-all cursor-pointer overflow-hidden active:scale-[0.98]"
              style={{
                background: isPlaying
                  ? `linear-gradient(135deg, ${pad.color}66 0%, ${pad.color}30 100%)`
                  : `linear-gradient(180deg, ${pad.color}24 0%, #0d121d 100%)`,
                borderColor: isPlaying ? pad.color : `${pad.color}55`,
                boxShadow: isPlaying ? `0 0 26px ${pad.color}66` : `inset 0 2px 0 ${pad.color}`,
              }}
            >
              <div className="flex items-center justify-between w-full text-[10px] font-mono-num">
                {pad.keyShortcut ? (
                  <span className="px-1.5 py-0.5 rounded bg-black/45 text-slate-200 border border-white/10">
                    [{pad.keyShortcut.toUpperCase()}]
                  </span>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-1">
                  {pad.chokeGroup > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-black/40 text-amber-300">
                      GRP {pad.chokeGroup}
                    </span>
                  )}
                  <span className="uppercase text-slate-300/80">{pad.mode}</span>
                </div>
              </div>

              <div className="my-auto">
                <div className="text-sm sm:text-base font-extrabold text-white leading-tight">
                  {pad.label}
                </div>
                <div className="text-[10px] text-slate-300/70 mt-0.5">
                  {editMode
                    ? tr("Clicca per configurare")
                    : isPlaying
                      ? tr("▶ IN RIPRODUZIONE")
                      : pad.audioDataUrl
                        ? tr("File Audio Custom")
                        : tr("Synth: {synthPreset}", { synthPreset: pad.synthPreset })}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Pad Editor Modal */}
      {editingPad && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-white/15 p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">{tr("Configura Pad:")} {editingPad.label}</h3>
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Nome Pad")}</label>
                <input
                  value={editingPad.label}
                  onChange={(e) => setEditingPad({ ...editingPad, label: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Tasto PC")}</label>
                <input
                  maxLength={1}
                  value={editingPad.keyShortcut ?? ''}
                  onChange={(e) => setEditingPad({ ...editingPad, keyShortcut: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-center text-cyan-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Modalità")}</label>
                <select
                  value={editingPad.mode}
                  onChange={(e) =>
                    setEditingPad({ ...editingPad, mode: e.target.value as SamplerPad['mode'] })
                  }
                  className="w-full h-9 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                >
                  <option value="oneshot">{tr("Completo (1×)")}</option>
                  <option value="hold">{tr("Finché premuto")}</option>
                  <option value="loop">{tr("Loop continuo")}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("2° Tocco")}</label>
                <select
                  value={editingPad.retrigger}
                  onChange={(e) =>
                    setEditingPad({
                      ...editingPad,
                      retrigger: e.target.value as SamplerPad['retrigger'],
                    })
                  }
                  className="w-full h-9 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                >
                  <option value="restart">{tr("Da capo")}</option>
                  <option value="stop">{tr("Ferma")}</option>
                  <option value="overlap">{tr("Sovrapponi")}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Choke Grp")}</label>
                <select
                  value={editingPad.chokeGroup}
                  onChange={(e) =>
                    setEditingPad({ ...editingPad, chokeGroup: Number(e.target.value) })
                  }
                  className="w-full h-9 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                >
                  <option value={0}>{tr("Nessuno")}</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((g) => (
                    <option key={g} value={g}>
                      {tr("Gruppo")} {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Suono Synth Integrato")}</label>
                <select
                  value={editingPad.synthPreset}
                  onChange={(e) =>
                    setEditingPad({
                      ...editingPad,
                      synthPreset: e.target.value as PadSynthPreset,
                      audioDataUrl: undefined,
                    })
                  }
                  className="w-full h-9 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                >
                  <option value="subdrop">{tr("Sub Drop 808")}</option>
                  <option value="cinematic">{tr("Intro Synth")}</option>
                  <option value="warmpad">{tr("Warm Pad")}</option>
                  <option value="riser">{tr("Riser Tensione")}</option>
                  <option value="applause">{tr("Applausi Live")}</option>
                  <option value="countin">{tr("Count-In 1-2-3-4")}</option>
                  <option value="airhorn">{tr("Stadium Horn")}</option>
                  <option value="bell">{tr("Chime / Bell")}</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">{tr("Colore Pad")}</label>
                <input
                  type="color"
                  value={editingPad.color}
                  onChange={(e) => setEditingPad({ ...editingPad, color: e.target.value })}
                  className="w-full h-9 rounded-lg bg-[#070a10] border border-white/15 cursor-pointer p-1"
                />
              </div>
            </div>

            <div className="flex items-center justify-between bg-[#080b12] p-2.5 rounded-xl border border-white/10">
              <span className="text-xs text-slate-300">
                {editingPad.audioDataUrl ? tr("File Audio Caricato ✓") : tr("Oppure carica WAV/MP3/OGG:")}
              </span>
              <div className="flex items-center gap-1.5">
                {editingPad.audioDataUrl && (
                  <button
                    type="button"
                    onClick={() => setEditingPad({ ...editingPad, audioDataUrl: undefined })}
                    className="p-1.5 text-red-400 hover:text-red-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <label className="px-3 py-1 rounded-lg bg-cyan-600/25 border border-cyan-400/40 text-cyan-200 text-xs font-bold flex items-center gap-1 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> {tr("Carica File")}
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () =>
                        setEditingPad({
                          ...editingPad,
                          label: file.name.replace(/\.[^.]+$/, '').slice(0, 18),
                          audioDataUrl: String(reader.result),
                        });
                      reader.readAsDataURL(file);
                    }}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="px-4 py-1.5 rounded-lg bg-[#161d2e] text-slate-300 text-xs font-semibold cursor-pointer"
              >
                {tr("Annulla")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const updatedBank: SamplerBank = {
                    ...activeBank,
                    pads: activeBank.pads.map((p) => (p.id === editingPad.id ? editingPad : p)),
                  };
                  saveSampler({
                    ...sampler,
                    banks: sampler.banks.map((b) => (b.id === activeBank.id ? updatedBank : b)),
                  });
                  setEditingPad(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
              >
                {tr("Salva Pad")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
