import React, { useEffect, useRef, useState } from 'react';
import {
  SOUND_PRESETS,
  type MeterFrame,
  type MixerState,
  eqFreqNormToHz,
  formatHz,
  gainNormToDb, tr } from '@aura18/shared';
import { Wand2, Zap, ShieldAlert, Radio, Volume2, VolumeX, Sparkles } from 'lucide-react';
import { ChannelIcon } from './ChannelIcon';

interface SoundcheckViewProps {
  state: MixerState;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onRunAutoGain: (stripIds: string[], targetPeak?: number) => void;
  onApplyPreset: (stripId: string, presetId: string) => void;
  onApplyFeedbackNotch: (targetStripId: string, freqHz: number, gainDb?: number) => void;
  onSetAutomix: (on: boolean) => void;
  onSetAutoFxSpeech: (on: boolean) => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

export const SoundcheckView: React.FC<SoundcheckViewProps> = ({
  state,
  subscribeMeters,
  onRunAutoGain,
  onApplyPreset,
  onApplyFeedbackNotch,
  onSetAutomix,
  onSetAutoFxSpeech,
  onChangeParam,
}) => {
  const [selectedChId, setSelectedChId] = useState('ch/12');
  const [presetCat, setPresetCat] = useState<'Tutti' | 'Batteria' | 'Strumenti' | 'Voci' | 'Utility'>('Tutti');
  const [feedbackTarget, setFeedbackTarget] = useState('lr');
  const [suspectedPeaks, setSuspectedPeaks] = useState<Array<{ hz: number; level: number }>>([]);
  const [automixGainDb, setAutomixGainDb] = useState<number[]>(new Array(16).fill(0));
  const [pinkNoiseOn, setPinkNoiseOn] = useState(false);
  const [pinkVolume, setPinkVolume] = useState(0.18);
  const [toast, setToast] = useState<string | null>(null);

  const pinkCtxRef = useRef<AudioContext | null>(null);
  const pinkGainRef = useRef<GainNode | null>(null);

  // Live Feedback / Larsen detector on RTA 100 bands
  useEffect(() => {
    let tick = 0;
    return subscribeMeters((frame) => {
      tick++;
      if (frame.automixGainDb) setAutomixGainDb(frame.automixGainDb);
      if (tick % 8 !== 0) return;
      const rta = frame.rta;
      if (!rta.length) return;
      const avg = rta.reduce((a, b) => a + b, 0) / rta.length;
      const found: Array<{ hz: number; level: number }> = [];
      for (let i = 4; i < rta.length - 4; i++) {
        const v = rta[i];
        const localAvg = (rta[i - 2] + rta[i - 1] + rta[i + 1] + rta[i + 2]) / 4;
        if (v > avg + 0.16 && v > localAvg + 0.05 && v > 0.55) {
          found.push({ hz: Math.round(eqFreqNormToHz(i / 99)), level: v });
        }
      }
      found.sort((a, b) => b.level - a.level);
      setSuspectedPeaks(found.slice(0, 4));
    });
  }, [subscribeMeters]);

  // Pink noise generator for PA Calibration (Paul Kellet filter)
  useEffect(() => {
    if (!pinkNoiseOn) {
      pinkCtxRef.current?.close().catch(() => {});
      pinkCtxRef.current = null;
      pinkGainRef.current = null;
      return;
    }
    const ctx = new AudioContext();
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const out = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.08;
      b6 = white * 0.115926;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = pinkVolume;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    pinkCtxRef.current = ctx;
    pinkGainRef.current = gain;

    return () => {
      src.stop();
      ctx.close().catch(() => {});
    };
  }, [pinkNoiseOn]);

  useEffect(() => {
    if (pinkGainRef.current) pinkGainRef.current.gain.value = pinkVolume;
  }, [pinkVolume]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  };

  const selectedCh = state.channels.find((c) => c.id === selectedChId) ?? state.channels[0];
  const filteredPresets =
    presetCat === 'Tutti' ? SOUND_PRESETS : SOUND_PRESETS.filter((p) => p.category === presetCat);

  return (
    <div className="flex-1 overflow-y-auto p-4 bg-[#090b10]">
      <div className="max-w-6xl mx-auto flex flex-col gap-4">
        {toast && (
          <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-emerald-950/95 border border-emerald-400/60 text-emerald-200 text-xs font-semibold shadow-2xl">
            {toast}
          </div>
        )}

        {/* Row 1: Auto-Gain + Live Automations */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Auto-Gain Assistito */}
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-400" />
                  {tr("Auto-Gain Assistito (Headroom -12 dBFS)")}
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {tr("Misura i picchi live e porta il preamp al livello ottimale senza clippare. Sempre annullabile con Undo.")}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onRunAutoGain(state.channels.map((c) => c.id), 0.72);
                  showToast(tr("Auto-Gain eseguito su tutti i canali con segnale attivo"));
                }}
                className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold cursor-pointer"
              >
                {tr("Auto-Gain Tutta la Band")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const lbl = selectedCh.name?.trim() || `CH ${String(selectedCh.index).padStart(2, '0')}`;
                  onRunAutoGain([selectedCh.id], 0.72);
                  showToast(tr("Auto-Gain eseguito su {lbl}", { lbl }));
                }}
                className="px-3.5 py-2 rounded-xl bg-[#141b2a] hover:bg-[#1c263b] border border-white/10 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Solo {selectedCh.name?.trim() || `CH ${String(selectedCh.index).padStart(2, '0')}`} ({gainNormToDb(selectedCh.preamp?.gain ?? 0).toFixed(0)} {tr("dB)")}
              </button>
            </div>
          </div>

          {/* Automazioni Live: Automix & Reazioni alla Musica */}
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              {tr("Automazioni Live (Automix & Reazioni alla Musica)")}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onSetAutomix(!state.automixOn)}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  state.automixOn
                    ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                    : 'bg-[#0b0f18] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <div className="text-xs font-bold flex items-center justify-between">
                  {tr("Automix Bilanciamento")}
                  <span className={`px-1.5 py-0.5 rounded text-[9px] ${state.automixOn ? 'bg-cyan-400 text-slate-950' : 'bg-white/10'}`}>
                    {state.automixOn ? tr('ATTIVO') : 'OFF'}
                  </span>
                </div>
                <p className="text-[10px] opacity-80 mt-1">
                  {tr("Mantiene il bilanciamento fader attenuando delicatamente i picchi prolungati.")}
                </p>
              </button>

              <button
                type="button"
                onClick={() => onSetAutoFxSpeech(!state.autoFxSpeechOn)}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  state.autoFxSpeechOn
                    ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                    : 'bg-[#0b0f18] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                <div className="text-xs font-bold flex items-center justify-between">
                  {tr("Auto-FX Annunci")}
                  <span className={`px-1.5 py-0.5 rounded text-[9px] ${state.autoFxSpeechOn ? 'bg-emerald-400 text-slate-950' : 'bg-white/10'}`}>
                    {state.autoFxDuckingActive ? 'DUCKING' : state.autoFxSpeechOn ? tr('ATTIVO') : 'OFF'}
                  </span>
                </div>
                <p className="text-[10px] opacity-80 mt-1">
                  {tr("Spegne automaticamente riverberi/delay quando parli tra un brano e l'altro.")}
                </p>
              </button>
            </div>
          </div>
        </div>

        {/* Row 1.5: Hardware Native XR18 Dugan Automix X / Y */}
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-cyan-400" />
                {tr("Automix Hardware DSP Nativo XR18 (Gain-Sharing Dugan Gruppi X & Y)")}
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {tr("Gira direttamente sul chip DSP interno dell'XR18 a latenza zero (`/ch/01..16/automix/group` & `/meters/7`): perfetto per più microfoni voce o parlato aperti insieme.")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                state.channels.forEach((ch) => {
                  if (ch.automixGroup) onChangeParam(ch.id, 'automixGroup', 0, tr("Automix Off"));
                });
                showToast(tr("Gruppi Automix X/Y azzerati"));
              }}
              className="px-3 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] border border-white/10 text-xs font-semibold text-slate-300 cursor-pointer"
            >
              {tr("Spegni Tutti X/Y")}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {state.channels.map((ch, idx) => {
              const grp = ch.automixGroup ?? 0;
              const weightDb = Math.round(((ch.automixWeight ?? 0.5) - 0.5) * 24);
              const deltaDb = automixGainDb[idx] ?? 0;
              return (
                <div
                  key={ch.id}
                  className={`p-2 rounded-xl border flex flex-col gap-1.5 min-w-0 overflow-hidden ${
                    grp === 1
                      ? 'bg-cyan-950/35 border-cyan-400/50'
                      : grp === 2
                        ? 'bg-amber-950/35 border-amber-400/50'
                        : 'bg-[#0b0f18] border-white/[0.07]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-bold text-white truncate">{ch.name?.trim() || `CH ${String(ch.index).padStart(2, '0')}`}</span>
                    {grp > 0 && (
                      <span className="font-mono-num text-[9px] text-emerald-300">
                        {deltaDb > 0 ? `+${deltaDb}` : deltaDb}dB
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {([0, 1, 2] as const).map((gVal) => (
                      <button
                        key={gVal}
                        type="button"
                        onClick={() =>
                          onChangeParam(ch.id, 'automixGroup', gVal, tr("{name} Automix", { name: ch.name }))
                        }
                        className={`h-6 rounded text-[9px] font-extrabold border cursor-pointer ${
                          grp === gVal
                            ? gVal === 1
                              ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                              : gVal === 2
                                ? 'bg-amber-400 text-slate-950 border-amber-200'
                                : 'bg-slate-700 text-white border-white/20'
                            : 'bg-[#131926] text-slate-400 border-white/10'
                        }`}
                      >
                        {gVal === 0 ? 'OFF' : gVal === 1 ? 'X' : 'Y'}
                      </button>
                    ))}
                  </div>

                  {grp > 0 && (
                    <div className="flex items-center gap-1 pt-0.5 min-w-0">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.04}
                        value={ch.automixWeight ?? 0.5}
                        onChange={(e) =>
                          onChangeParam(
                            ch.id,
                            'automixWeight',
                            parseFloat(e.target.value),
                            tr("{name} Automix Weight", { name: ch.name }),
                          )
                        }
                        className="flex-1 min-w-0 w-full h-1 accent-cyan-400"
                        title={`Priorità canale: ${weightDb >= 0 ? '+' : ''}${weightDb} dB`}
                      />
                      <span className="text-[8px] font-mono-num text-slate-300 shrink-0 w-6 text-right">
                        {weightDb >= 0 ? `+${weightDb}` : weightDb}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Row 2: Caccia al Larsen & Rumore Rosa PA */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Feedback Killer */}
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-400" />
                {tr("Caccia al Larsen (Feedback Killer)")}
              </h2>
              <select
                value={feedbackTarget}
                onChange={(e) => setFeedbackTarget(e.target.value)}
                className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-cyan-300 font-semibold"
              >
                <option value="lr">{tr("Applica su MAIN LR")}</option>
                {state.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {tr("Applica su Bus")} {b.index} ({b.name})
                  </option>
                ))}
              </select>
            </div>

            {suspectedPeaks.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
                {tr("Nessun fischio/risonanza stretta rilevata sullo spettro live.")}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {suspectedPeaks.map((pk) => (
                  <div
                    key={pk.hz}
                    className="px-3 py-2 rounded-xl bg-red-950/35 border border-red-500/35 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-sm font-mono-num font-bold text-red-300">
                        {formatHz(pk.hz)} Hz
                      </div>
                      <div className="text-[10px] text-slate-400">{tr("Picco stretto")}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyFeedbackNotch(feedbackTarget, pk.hz, -6);
                        showToast(tr("Notch -6 dB applicato a {v0} Hz su {v1}", { v0: formatHz(pk.hz), v1: feedbackTarget.toUpperCase() }));
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold cursor-pointer"
                    >
                      {tr("Notch -6dB")}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* PA Calibration Pink Noise */}
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-pink-400" />
              {tr("Calibrazione PA — Generatore Rumore Rosa")}
            </h2>
            <p className="text-[11px] text-slate-400">
              {tr("Invia rumore rosa dall'uscita audio del PC verso l'impianto per controllare la risposta della sala nell'Analizzatore e regolare l'EQ del Main LR.")}
            </p>
            <div className="flex items-center gap-3 mt-1">
              <button
                type="button"
                onClick={() => setPinkNoiseOn((v) => !v)}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border cursor-pointer ${
                  pinkNoiseOn
                    ? 'bg-pink-600 text-white border-pink-400 shadow-[0_0_16px_rgba(236,72,153,0.5)]'
                    : 'bg-[#141b2a] text-slate-200 border-white/10 hover:text-white'
                }`}
              >
                {pinkNoiseOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                {pinkNoiseOn ? tr("Ferma Rumore Rosa") : tr("Avvia Rumore Rosa")}
              </button>
              <div className="flex-1 flex items-center gap-2 bg-[#080b12] px-3 py-2 rounded-xl border border-white/10">
                <span className="text-[11px] text-slate-400">{tr("Livello")}</span>
                <input
                  type="range"
                  min={0.02}
                  max={0.6}
                  step={0.01}
                  value={pinkVolume}
                  onChange={(e) => setPinkVolume(parseFloat(e.target.value))}
                  className="flex-1 accent-pink-400"
                />
                <span className="text-[11px] font-mono-num text-pink-300 w-9 text-right">
                  {Math.round(pinkVolume * 100)}%
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Row 3: Preset Suono per Ruolo / Strumento */}
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-cyan-400" />
              {tr("Preset Suono XR18 per Strumento (HPF + EQ + Gate + Comp)")}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400">{tr("Canale target:")}</span>
              <select
                value={selectedChId}
                onChange={(e) => setSelectedChId(e.target.value)}
                className="h-8 px-2.5 rounded-lg bg-[#070a10] border border-cyan-400/40 text-xs font-bold text-cyan-300"
              >
                {state.channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name?.trim()
                      ? `CH ${String(c.index).padStart(2, '0')} · ${c.name.trim()}`
                      : `CH ${String(c.index).padStart(2, '0')}`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['Tutti', 'Batteria', 'Strumenti', 'Voci', 'Utility'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setPresetCat(cat)}
                className={`px-3 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                  presetCat === cat
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                    : 'bg-[#0b0f18] text-slate-400 border-white/10'
                }`}
              >
                {tr(cat)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredPresets.map((p) => (
              <div
                key={p.id}
                className="p-3 rounded-xl bg-[#0b0f18] border border-white/10 hover:border-cyan-400/40 transition-all flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white flex items-center gap-2">
                      <span className="text-cyan-400">
                        <ChannelIcon icon={p.icon} className="w-4 h-4" />
                      </span>
                      {tr(p.name)}
                    </span>
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                      {tr(p.category)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">{tr(p.description)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onApplyPreset(selectedCh.id, p.id);
                    showToast(tr("Preset \"{name}\" applicato su {v1}", { name: tr(p.name), v1: selectedCh.name?.trim() || `CH ${String(selectedCh.index).padStart(2, '0')}` }));
                  }}
                  className="w-full py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-xs font-bold cursor-pointer transition-colors"
                >
                  {tr("Applica su")} {selectedCh.name?.trim() || `CH ${String(selectedCh.index).padStart(2, '0')}`}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
