import React, { useEffect, useRef, useState } from 'react';
import { Headphones, Copy, ClipboardPaste, Check } from 'lucide-react';
import {
  type ChannelStripState,
  type CopyStripScope,
  type MeterFrame,
  type MixerState,
  type Xr18ColorIndex,
  SEND_TAP_LABELS,
  XR18_COLORS,
  compThrNormToDb,
  eqFreqNormToHz,
  eqGainNormToDb,
  eqQNormToVal,
  formatDb,
  gainNormToDb,
  hpfNormToHz,
  stripDisplayName, tr } from '@aura18/shared';
import { ChannelStripCard } from './ChannelStripCard';
import { EqCanvas } from './EqCanvas';
import { Geq31Canvas } from './Geq31Canvas';
import { DynamicsCanvas } from './DynamicsCanvas';
import { RotaryKnob } from './RotaryKnob';
import { Fader } from './Fader';
import { CHANNEL_ICONS, ChannelIcon } from './ChannelIcon';

const CUSTOM_PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308',
  '#84cc16', '#22c55e', '#10b981', '#14b8a6',
  '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
];

type DetailTab = 'general' | 'eq' | 'dyn' | 'sends';

interface ChannelDetailViewProps {
  state: MixerState;
  strip: ChannelStripState;
  initialSubTab?: DetailTab;
  clipboardStrip: { id: string; name: string } | null;
  onCopyStrip: (strip: { id: string; name: string }) => void;
  onPasteStrip: (fromId: string, toId: string, scope: CopyStripScope) => void;
  onCloneBusMix: (fromBusIndex: number, toBusIndex: number) => void;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onSelectStrip: (stripId: string) => void;
  onSetRtaSource?: (stripId: string) => void;
  onSetRtaPos?: (pos: 'pre' | 'post') => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
  onSetStereoLink: (kind: 'ch' | 'bus', oddIndex: number, linked: boolean) => void;
  onSetLinkCfg?: (patch: Partial<{ preamp: boolean; eq: boolean; dyn: boolean; fdrmute: boolean }>) => void;
}

export const ChannelDetailView: React.FC<ChannelDetailViewProps> = ({
  state,
  strip,
  initialSubTab,
  clipboardStrip,
  onCopyStrip,
  onPasteStrip,
  onCloneBusMix,
  subscribeMeters,
  onSelectStrip,
  onSetRtaSource,
  onSetRtaPos,
  onChangeParam,
  onSetStereoLink,
  onSetLinkCfg,
}) => {
  const [tab, setTab] = useState<DetailTab>(initialSubTab ?? 'eq');
  const [pasteMenuOpen, setPasteMenuOpen] = useState(false);
  const [copyScope, setCopyScope] = useState<CopyStripScope>({
    preamp: false,
    eq: true,
    gate: true,
    dyn: true,
    sends: false,
  });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (initialSubTab) setTab(initialSubTab);
  }, [initialSubTab, strip.id]);
  const [meters, setMeters] = useState<MeterFrame | null>(null);
  const [listening, setListening] = useState(false);
  const [listenProcessed, setListenProcessed] = useState(true);
  const [listenVol, setListenVol] = useState(0.75);
  const listenCtxRef = useRef<AudioContext | null>(null);
  const listenStreamRef = useRef<MediaStream | null>(null);
  const listenGainRef = useRef<GainNode | null>(null);

  useEffect(() => subscribeMeters(setMeters), [subscribeMeters]);

  // 🎧 Listen to channel in browser via USB audio input (Raw vs Processed EQ+Comp)
  useEffect(() => {
    if (!listening) {
      listenStreamRef.current?.getTracks().forEach((t) => t.stop());
      listenStreamRef.current = null;
      listenCtxRef.current?.close().catch(() => {});
      listenCtxRef.current = null;
      listenGainRef.current = null;
      return;
    }

    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        listenStreamRef.current = stream;
        const ctx = new AudioContext();
        listenCtxRef.current = ctx;
        let node: AudioNode = ctx.createMediaStreamSource(stream);

        if (listenProcessed) {
          if (strip.preamp?.hpfOn) {
            const hpf = ctx.createBiquadFilter();
            hpf.type = 'highpass';
            hpf.frequency.value = hpfNormToHz(strip.preamp.hpfFreq);
            node.connect(hpf);
            node = hpf;
          }
          if (strip.eq?.on) {
            for (const band of strip.eq.bands) {
              const f = ctx.createBiquadFilter();
              f.type = band.type === 1 ? 'lowshelf' : band.type === 4 ? 'highshelf' : 'peaking';
              f.frequency.value = eqFreqNormToHz(band.f);
              f.gain.value = eqGainNormToDb(band.g);
              f.Q.value = eqQNormToVal(band.q);
              node.connect(f);
              node = f;
            }
          }
          if (strip.dyn?.on) {
            const comp = ctx.createDynamicsCompressor();
            comp.threshold.value = compThrNormToDb(strip.dyn.thr);
            node.connect(comp);
            node = comp;
          }
        }

        const out = ctx.createGain();
        out.gain.value = listenVol;
        node.connect(out);
        out.connect(ctx.destination);
        listenGainRef.current = out;
      })
      .catch(() => setListening(false));

    return () => {
      cancelled = true;
      listenStreamRef.current?.getTracks().forEach((t) => t.stop());
      listenCtxRef.current?.close().catch(() => {});
    };
  }, [listening, listenProcessed, strip.id]);

  useEffect(() => {
    if (listenGainRef.current) listenGainRef.current.gain.value = listenVol;
  }, [listenVol]);

  const allStrips = [...state.channels, state.aux, ...state.fxReturns, ...state.buses, ...state.dcas, state.lr];
  const chMeter =
    strip.kind === 'ch'
      ? meters?.ch[strip.index - 1] ?? 0
      : strip.kind === 'lr'
        ? meters?.lr[0] ?? 0
        : strip.kind === 'bus'
          ? meters?.bus[strip.index - 1] ?? 0
          : 0;
  const chGr =
    strip.kind === 'ch'
      ? meters?.gr[strip.index - 1] ?? 0
      : strip.kind === 'bus'
        ? meters?.busGr?.[strip.index - 1] ?? 0
        : strip.kind === 'lr'
          ? meters?.lrGr ?? 0
          : 0;

  const set = (path: string, value: unknown, label?: string) => onChangeParam(strip.id, path, value, label);

  const togglePhantom = () => {
    if (!strip.preamp) return;
    if (!strip.preamp.phantom48v) {
      const ok = window.confirm(tr("Attivare alimentazione Phantom +48V su {name}?", { name: strip.name }));
      if (!ok) return;
    }
    set('preamp.phantom48v', !strip.preamp.phantom48v, `${strip.name} 48V`);
  };

  return (
    <div className="flex-1 flex min-h-0 bg-[#090b10] overflow-hidden">
      {/* Persistent Left Strip (hidden on narrow phones to give 100% width to EQ/Dyn!) */}
      <div className="hidden md:flex shrink-0 p-3 bg-[#0c1018] border-r border-white/[0.08] flex-col gap-2">
        <select
          value={strip.id}
          onChange={(e) => onSelectStrip(e.target.value)}
          className="w-[86px] bg-[#070a10] border border-white/15 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-cyan-300"
        >
          {allStrips.map((s) => (
            <option key={s.id} value={s.id}>
              {stripDisplayName(s)}
            </option>
          ))}
        </select>
        <div className="flex-1 min-h-0">
          <ChannelStripCard
            strip={strip}
            meter={chMeter}
            meterRight={strip.kind === 'lr' ? meters?.lr[1] : undefined}
            gr={chGr}
            selected
            onSelect={() => {}}
            onChange={set}
          />
        </div>
      </div>

      {/* Right Detail Workspace */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Sub-tabs (compact & scrollable on mobile) */}
        <div className="h-10 sm:h-11 shrink-0 px-2 sm:px-4 bg-[#0d111a] border-b border-white/[0.07] flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <select
              value={strip.id}
              onChange={(e) => onSelectStrip(e.target.value)}
              className="md:hidden h-7 bg-[#070a10] border border-cyan-400/40 rounded-lg px-1.5 text-[11px] font-bold text-cyan-300"
            >
              {allStrips.map((s) => (
                <option key={s.id} value={s.id}>
                  {stripDisplayName(s)}
                </option>
              ))}
            </select>
            {(
              [
                ['general', tr("Generico & Preamp")],
                ['eq', tr("EQ + RTA Live")],
                ['dyn', tr("Compressore & Gate")],
                ['sends', tr("Mandate Bus & FX")],
              ] as Array<[DetailTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold whitespace-nowrap transition-all cursor-pointer border ${
                  tab === id
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                    : 'bg-[#121724] text-slate-400 border-white/[0.06] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 relative">
            {toast && (
              <span className="text-[11px] font-bold text-emerald-300 bg-emerald-950/80 border border-emerald-400/40 px-2.5 py-0.5 rounded-lg">
                {toast}
              </span>
            )}

            {/* Clone Monitor Bus Mix when inspecting a Bus */}
            {strip.kind === 'bus' && (
              <select
                value=""
                onChange={(e) => {
                  const srcIdx = Number(e.target.value);
                  if (!isNaN(srcIdx)) {
                    onCloneBusMix(srcIdx, strip.index - 1);
                    setToast(tr("Mix spia clonato da {v0}", { v0: state.buses[srcIdx]?.name }));
                    window.setTimeout(() => setToast(null), 2200);
                  }
                }}
                className="h-7 px-2 rounded-lg bg-[#121724] border border-emerald-400/35 text-[11px] font-bold text-emerald-300 cursor-pointer"
              >
                <option value="" disabled>
                  {tr("Clona Spia da…")}
                </option>
                {state.buses.map((b, bi) =>
                  bi === strip.index - 1 ? null : (
                    <option key={b.id} value={bi}>
                      {tr("Bus")} {bi + 1}: {b.name}
                    </option>
                  ),
                )}
              </select>
            )}

            {/* Mixing Station Copy / Paste Strip */}
            <button
              type="button"
              onClick={() => {
                onCopyStrip({ id: strip.id, name: strip.name });
                setToast(tr("Copiato \"{name}\"", { name: strip.name }));
                window.setTimeout(() => setToast(null), 1800);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#121724] hover:bg-[#1a2235] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
              title={tr("Copia parametri di questo canale negli appunti")}
            >
              <Copy className="w-3.5 h-3.5 text-cyan-400" />
              {tr("Copia")}
            </button>

            <button
              type="button"
              disabled={!clipboardStrip || clipboardStrip.id === strip.id}
              onClick={() => setPasteMenuOpen((v) => !v)}
              className="px-2.5 py-1 rounded-lg bg-[#121724] hover:bg-[#1a2235] disabled:opacity-35 border border-cyan-400/35 text-xs font-bold text-cyan-200 flex items-center gap-1 cursor-pointer"
              title={clipboardStrip ? tr("Incolla da {name}", { name: clipboardStrip.name }) : tr("Copia prima un canale")}
            >
              <ClipboardPaste className="w-3.5 h-3.5 text-cyan-300" />
              {tr("Incolla")}
            </button>

            {pasteMenuOpen && clipboardStrip && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setPasteMenuOpen(false)} />
                <div className="absolute right-0 top-9 z-50 w-64 rounded-2xl bg-[#111728] border border-white/15 shadow-2xl p-3 flex flex-col gap-2">
                  <div className="text-xs font-bold text-white">
                    {tr("Incolla da")} <span className="text-cyan-300">{clipboardStrip.name}</span> →{' '}
                    <span className="text-amber-300">{strip.name}</span>
                  </div>
                  {(
                    [
                      ['eq', 'EQ / GEQ'],
                      ['dyn', tr("Compressore")],
                      ['gate', tr("Noise Gate")],
                      ['sends', tr("Mandate Bus & FX")],
                      ['preamp', tr("Preamp & Low-Cut")],
                    ] as Array<[keyof CopyStripScope, string]>
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setCopyScope((s) => ({ ...s, [k]: !s[k] }))}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center justify-between cursor-pointer ${
                        copyScope[k]
                          ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                          : 'bg-[#090d16] border-white/10 text-slate-400'
                      }`}
                    >
                      <span>{lbl}</span>
                      {copyScope[k] && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      onPasteStrip(clipboardStrip.id, strip.id, copyScope);
                      setPasteMenuOpen(false);
                      setToast(tr("Incollato da {name}!", { name: clipboardStrip.name }));
                      window.setTimeout(() => setToast(null), 2000);
                    }}
                    className="mt-1 h-8 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
                  >
                    {tr("Conferma Incolla")}
                  </button>
                </div>
              </>
            )}

            {/* 🎧 Listen in browser button */}
            <button
              type="button"
              onClick={() => setListening((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
                listening
                  ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60 shadow-[0_0_12px_rgba(16,185,129,0.3)]'
                  : 'bg-[#121724] text-slate-300 border-white/10 hover:text-white'
              }`}
              title={tr("Ascolta il canale in cuffia nel browser (via USB XR18)")}
            >
              <Headphones className="w-3.5 h-3.5" />
              {tr("Ascolta")}
            </button>
            {listening && (
              <div className="hidden md:flex items-center gap-1.5 bg-[#070a10] px-2 py-0.5 rounded-lg border border-white/10 text-[10px]">
                <button
                  type="button"
                  onClick={() => setListenProcessed((p) => !p)}
                  className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-bold cursor-pointer"
                >
                  {listenProcessed ? tr("Elaborato") : tr("Grezzo")}
                </button>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={listenVol}
                  onChange={(e) => setListenVol(parseFloat(e.target.value))}
                  className="w-14 accent-emerald-400"
                />
              </div>
            )}
            <div className="text-xs font-mono-num text-slate-400 hidden lg:block">
              {strip.id.toUpperCase()} · <span className="text-white font-semibold">{strip.name}</span>
            </div>
          </div>
        </div>

        {/* Tab Body */}
        <div className="flex-1 p-4 overflow-y-auto min-h-0">
          {tab === 'general' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-4xl">
              {/* Identity & Color */}
              <div className="console-panel rounded-xl p-4 flex flex-col gap-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {tr("Identità & Scribble Strip")}
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">{tr("Nome Canale")}</label>
                    <input
                      type="text"
                      maxLength={12}
                      value={strip.name}
                      onChange={(e) => set('name', e.target.value, tr("Rinomina canale"))}
                      className="w-full h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-sm font-semibold text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">{tr("Ruolo / Strumento")}</label>
                    <input
                      type="text"
                      value={strip.role ?? ''}
                      onChange={(e) => set('role', e.target.value, tr("Ruolo strumento"))}
                      placeholder={tr("es. Lead Vocal, Kick...")}
                      className="w-full h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-sm text-slate-200"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1.5">{tr("Colore XR18 (hardware)")}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {([0, 1, 2, 3, 4, 5, 6, 7] as Xr18ColorIndex[]).map((idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          set('color', idx, tr("Colore XR18"));
                          set('customColor', undefined, tr("Reset colore custom"));
                        }}
                        className={`w-7 h-7 rounded-lg border-2 cursor-pointer transition-transform ${
                          !strip.customColor && strip.color % 8 === idx
                            ? 'border-white scale-110'
                            : 'border-transparent opacity-75 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: XR18_COLORS[idx].hex }}
                        title={XR18_COLORS[idx].name}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[11px] text-slate-400">{tr("Colore Personalizzato (AURA 18)")}</label>
                    {strip.customColor && (
                      <button
                        type="button"
                        onClick={() => set('customColor', undefined, tr("Reset colore"))}
                        className="text-[10px] text-cyan-400 hover:underline cursor-pointer"
                      >
                        {tr("Ripristina XR18")}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {CUSTOM_PALETTE.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => set('customColor', hex, tr("Colore personalizzato"))}
                        className={`w-6 h-6 rounded-md border-2 cursor-pointer transition-transform ${
                          strip.customColor === hex
                            ? 'border-white scale-110'
                            : 'border-transparent opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                    <label
                      className="h-6 px-2 rounded-md bg-[#070a10] border border-white/15 flex items-center gap-1.5 text-[10px] text-slate-300 cursor-pointer hover:border-cyan-400"
                      title={tr("Scegli qualsiasi colore")}
                    >
                      <input
                        type="color"
                        value={strip.customColor || XR18_COLORS[strip.color]?.hex || '#06b6d4'}
                        onChange={(e) => set('customColor', e.target.value, tr("Colore personalizzato"))}
                        className="w-4 h-4 bg-transparent border-0 cursor-pointer"
                      />
                      {tr("Libero")}
                    </label>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 block mb-1.5">
                    {tr("Icona Strumento (stile Mixing Station)")}
                  </label>
                  <div className="grid grid-cols-6 gap-1.5">
                    {CHANNEL_ICONS.map((item) => {
                      const active = (strip.icon ?? 'none') === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => set('icon', item.id, tr("Icona {label}", { label: item.label }))}
                          className={`flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-lg border text-[9px] transition-all cursor-pointer ${
                            active
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 shadow-[0_0_10px_rgba(6,182,212,0.2)]'
                              : 'bg-[#080c14] border-white/[0.07] text-slate-400 hover:text-white hover:border-white/20'
                          }`}
                          title={item.label}
                        >
                          {item.id === 'none' ? (
                            <span className="h-4 flex items-center text-[10px] font-mono-num">—</span>
                          ) : (
                            <ChannelIcon icon={item.id} className="w-4 h-4" />
                          )}
                          <span className="truncate w-full text-center">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Preamp Controls */}
              {strip.preamp && (
                <div className="console-panel rounded-xl p-4 flex flex-col gap-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {tr("Preamplificatore Midas (XR18)")}
                  </h3>
                  <div className="flex items-center justify-around">
                    <RotaryKnob
                      label="Gain"
                      value={strip.preamp.gain}
                      onChange={(v) => set('preamp.gain', v, `${strip.name} Gain`)}
                      valueText={`${gainNormToDb(strip.preamp.gain) >= 0 ? '+' : ''}${gainNormToDb(strip.preamp.gain).toFixed(1)} dB`}
                      size={64}
                      accent="#ef4444"
                      defaultValue={0.35}
                    />
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={togglePhantom}
                        className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                          strip.preamp.phantom48v
                            ? 'bg-red-600 text-white border-red-400 shadow-[0_0_12px_rgba(239,68,68,0.5)]'
                            : 'bg-[#141a27] text-slate-300 border-white/10'
                        }`}
                      >
                        +48V PHANTOM
                      </button>
                      <button
                        type="button"
                        onClick={() => set('preamp.invert', !strip.preamp!.invert, tr("{name} Polarità", { name: strip.name }))}
                        className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                          strip.preamp.invert
                            ? 'bg-amber-500/25 text-amber-300 border-amber-400/50'
                            : 'bg-[#141a27] text-slate-300 border-white/10'
                        }`}
                      >
                        {tr("Ø INVERTI FASE")}
                      </button>
                      <button
                        type="button"
                        onClick={() => set('preamp.usbReturn', !strip.preamp!.usbReturn, tr("{name} USB Return", { name: strip.name }))}
                        className={`px-4 py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                          strip.preamp.usbReturn
                            ? 'bg-cyan-500/25 text-cyan-300 border-cyan-400/50'
                            : 'bg-[#141a27] text-slate-300 border-white/10'
                        }`}
                      >
                        {tr("SORGENTE:")} {strip.preamp.usbReturn ? 'USB PLAYBACK' : 'ANALOG IN'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Mute Groups, DCA, Stereo Link & Channel FX Insert */}
              <div className="console-panel rounded-xl p-4 flex flex-col gap-4 lg:col-span-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  {tr("Link Stereo, Insert FX & Gruppi")}
                </h3>
                <div className="flex flex-wrap items-center gap-5">
                  {(strip.kind === 'ch' || strip.kind === 'bus') && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const odd = strip.index % 2 === 1 ? strip.index : strip.index - 1;
                          onSetStereoLink(strip.kind as 'ch' | 'bus', odd, !strip.stereoLink);
                        }}
                        className={`px-3.5 h-8 rounded-lg text-xs font-bold border cursor-pointer ${
                          strip.stereoLink
                            ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/60'
                            : 'bg-[#121724] text-slate-300 border-white/10 hover:text-white'
                        }`}
                      >
                        {tr("🔗 Link Stereo")} {strip.index % 2 === 1 ? `${strip.index}-${strip.index + 1}` : `${strip.index - 1}-${strip.index}`}:{' '}
                        {strip.stereoLink ? 'ON' : 'OFF'}
                      </button>

                      {onSetLinkCfg && (
                        <div className="flex items-center gap-1 bg-[#080c14] px-2 py-1 rounded-lg border border-white/10 text-[10px]">
                          <span className="text-slate-500 mr-1">{tr("Condividi:")}</span>
                          {(
                            [
                              ['preamp', tr("Preamp")],
                              ['eq', 'EQ'],
                              ['dyn', tr("Dyn")],
                              ['fdrmute', tr("Fader/Mute")],
                            ] as const
                          ).map(([k, lbl]) => {
                            const active = (state.linkCfg ?? { preamp: false, eq: true, dyn: true, fdrmute: true })[k];
                            return (
                              <button
                                key={k}
                                type="button"
                                onClick={() => onSetLinkCfg({ [k]: !active })}
                                className={`px-1.5 py-0.5 rounded font-bold border cursor-pointer ${
                                  active
                                    ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                                    : 'bg-[#121724] text-slate-500 border-white/10'
                                }`}
                              >
                                {lbl}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {(strip.kind === 'ch' || strip.kind === 'bus' || strip.kind === 'lr') && (
                    <div className="flex items-center gap-2 bg-[#080c14] px-2.5 py-1 rounded-lg border border-white/10">
                      <span className="text-[11px] text-slate-400 font-semibold">{tr("Insert FX:")}</span>
                      <select
                        value={strip.insertSlot ?? 0}
                        onChange={(e) => set('insertSlot', Number(e.target.value), tr("Insert FX Slot"))}
                        className="bg-[#0e1420] border border-white/10 rounded px-2 py-0.5 text-xs text-slate-200"
                      >
                        <option value={0}>{tr("Nessuno (Off)")}</option>
                        {strip.kind === 'lr'
                          ? state.fxSlots.map((fx) => (
                              <option key={fx.index} value={fx.index}>
                                FX {fx.index} {tr("Stereo (")}{fx.typeName})
                              </option>
                            ))
                          : state.fxSlots.flatMap((fx) => [
                              <option key={`${fx.index}-L`} value={(fx.index - 1) * 2 + 1}>
                                FX {fx.index} L ({fx.typeName})
                              </option>,
                              <option key={`${fx.index}-R`} value={(fx.index - 1) * 2 + 2}>
                                FX {fx.index} R ({fx.typeName})
                              </option>,
                            ])}
                      </select>
                      <button
                        type="button"
                        onClick={() => set('insertOn', !strip.insertOn, tr("Insert FX On/Off"))}
                        disabled={!strip.insertSlot}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer disabled:opacity-35 ${
                          strip.insertOn
                            ? 'bg-amber-500/25 text-amber-300 border-amber-400/50'
                            : 'bg-[#141a27] text-slate-400 border-white/10'
                        }`}
                      >
                        {strip.insertOn ? 'INS ON' : 'OFF'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-6 pt-1 border-t border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400 mr-1">{tr("Mute Groups:")}</span>
                    {[0, 1, 2, 3].map((i) => {
                      const active = (strip.muteGroups & (1 << i)) !== 0;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => set('muteGroups', strip.muteGroups ^ (1 << i), tr("Mute Group"))}
                          className={`w-9 h-8 rounded-lg text-xs font-bold border cursor-pointer ${
                            active
                              ? 'bg-red-500/25 text-red-300 border-red-400/60'
                              : 'bg-[#121724] text-slate-400 border-white/10'
                          }`}
                        >
                          M{i + 1}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400 mr-1">{tr("DCA Groups:")}</span>
                    {[0, 1, 2, 3].map((i) => {
                      const active = (strip.dcaGroups & (1 << i)) !== 0;
                      const dcaLabel = state.dcas[i]?.name?.trim()
                        ? `DCA ${i + 1} (${state.dcas[i].name.trim()})`
                        : `DCA ${i + 1}`;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => set('dcaGroups', strip.dcaGroups ^ (1 << i), tr("DCA Group"))}
                          className={`px-3 h-8 rounded-lg text-xs font-bold border cursor-pointer ${
                            active
                              ? 'bg-cyan-500/25 text-cyan-300 border-cyan-400/60'
                              : 'bg-[#121724] text-slate-400 border-white/10'
                          }`}
                        >
                          {dcaLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'eq' && strip.eq && (
            <div className="flex flex-col gap-3">
              {/* On Bus 1..6 and Main LR, XR18 offers both 6-band PEQ and 31-band GEQ! */}
              {(strip.kind === 'bus' || strip.kind === 'lr') && (
                <div className="flex items-center justify-between bg-[#0c101a] px-3 py-2 rounded-xl border border-white/[0.08]">
                  <span className="text-xs font-bold text-slate-300">
                    {tr("Modalità Equalizzatore (")}{strip.name}):
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => set('eq.mode', 'peq', tr("{name} Modo PEQ", { name: strip.name }))}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        (strip.eq.mode ?? 'peq') === 'peq'
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                          : 'bg-[#141a29] text-slate-400 border-white/10 hover:text-white'
                      }`}
                    >
                      {tr("PEQ Parametrico (6 Bande)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => set('eq.mode', 'geq', tr("{name} Modo GEQ 31", { name: strip.name }))}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        strip.eq.mode === 'geq'
                          ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                          : 'bg-[#141a29] text-slate-400 border-white/10 hover:text-white'
                      }`}
                    >
                      {tr("GEQ Grafico (31 Bande + Anti-Fischio RTA)")}
                    </button>
                  </div>
                </div>
              )}

              {(strip.kind === 'bus' || strip.kind === 'lr') && strip.eq.mode === 'geq' ? (
                <Geq31Canvas
                  eqOn={strip.eq.on}
                  geq={strip.eq.geq ?? new Array(31).fill(0.5)}
                  rta={meters?.rta ?? []}
                  state={state}
                  onSetRtaSource={onSetRtaSource}
                  onSetRtaPos={onSetRtaPos}
                  onToggleEq={() => set('eq.on', !strip.eq!.on, `${strip.name} GEQ`)}
                  onChangeBand={(idx, val) => set(`eq.geq.${idx}`, val, `${strip.name} GEQ`)}
                  onResetFlat={() => {
                    for (let i = 0; i < 31; i++) {
                      set(`eq.geq.${i}`, 0.5, tr("{name} Reset GEQ", { name: strip.name }));
                    }
                  }}
                />
              ) : (
                <EqCanvas
                  eqOn={strip.eq.on}
                  bands={strip.eq.bands}
                  hpfOn={strip.preamp?.hpfOn}
                  hpfFreq={strip.preamp?.hpfFreq}
                  rta={meters?.rta ?? []}
                  onToggleEq={() => set('eq.on', !strip.eq!.on, `${strip.name} EQ`)}
                  onToggleHpf={strip.preamp ? () => set('preamp.hpfOn', !strip.preamp!.hpfOn, 'HPF') : undefined}
                  onChangeHpfFreq={strip.preamp ? (v) => set('preamp.hpfFreq', v, tr("HPF Freq")) : undefined}
                  onChangeBand={(idx, field, val) => set(`eq.bands.${idx}.${field}`, val, `EQ B${idx + 1} ${field}`)}
                />
              )}
            </div>
          )}

          {tab === 'dyn' && (
            <DynamicsCanvas
              dyn={strip.dyn}
              gate={strip.gate}
              channels={state.channels}
              buses={state.buses}
              inputLevel={chMeter}
              gr={chGr}
              onChange={set}
            />
          )}

          {tab === 'sends' && strip.sends && (
            <div className="flex items-stretch gap-2.5 overflow-x-auto pb-2 h-[370px]">
              {strip.sends.map((s, idx) => {
                const isBus = idx < 6;
                const targetName = isBus
                  ? state.buses[idx]?.name?.trim() || `Bus ${idx + 1}`
                  : state.fxReturns[idx - 6]?.name?.trim() || `FX ${idx - 5}`;
                const accent = isBus ? '#22c55e' : '#38bdf8';
                return (
                  <div
                    key={idx}
                    className="w-[92px] shrink-0 console-panel rounded-xl p-2 flex flex-col gap-2"
                  >
                    <div className="text-center">
                      <div className="text-[9px] font-mono-num text-slate-400">
                        {isBus ? `BUS ${idx + 1}` : `FX ${idx - 5}`}
                      </div>
                      <div className="text-[11px] font-bold text-white truncate">{targetName}</div>
                    </div>
                    <select
                      value={s.tap}
                      onChange={(e) => set(`sends.${idx}.tap`, Number(e.target.value), tr("Send Tap"))}
                      className="bg-[#070a10] border border-white/10 rounded px-1 py-0.5 text-[9px] font-mono-num text-slate-300"
                    >
                      {SEND_TAP_LABELS.map((lbl, tIdx) => (
                        <option key={lbl} value={tIdx}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => set(`sends.${idx}.on`, !s.on, tr("Send On/Off"))}
                      className={`h-6 rounded text-[9px] font-bold border cursor-pointer ${
                        s.on
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                          : 'bg-red-950/60 text-red-300 border-red-500/40'
                      }`}
                    >
                      {s.on ? 'ON' : 'OFF'}
                    </button>
                    <div className="flex-1 min-h-[160px]">
                      <Fader
                        value={s.level}
                        onChange={(v) => set(`sends.${idx}.level`, v, tr("Send {targetName}", { targetName }))}
                        accentHex={accent}
                      />
                    </div>
                    <div className="text-center font-mono-num text-[10px] text-slate-300 bg-[#070a10] rounded py-0.5">
                      {formatDb(s.level)} dB
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {((tab === 'eq' && !strip.eq) || (tab === 'dyn' && !strip.dyn && !strip.gate) || (tab === 'sends' && !strip.sends)) && (
            <div className="h-48 flex items-center justify-center text-sm text-slate-500">
              {tr("Questa sezione non è presente sul tipo di canale selezionato (")}{strip.kind.toUpperCase()}).
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
