import React, { useEffect, useState } from 'react';
import { Plus, Pencil, Zap, Crosshair, Layers, Palette, RotateCcw } from 'lucide-react';
import { stripDisplayName, type ChannelStripState, type MeterFrame, type MixerState, type Xr18ColorIndex, tr } from '@aura18/shared';
import { ChannelStripCard, type StripSubSection } from './ChannelStripCard';
import { LayerEditorModal, type CustomLayer } from './LayerEditorModal';

const RAINBOW_HEX = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308',
  '#84cc16', '#22c55e', '#10b981', '#14b8a6',
  '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
  '#8b5cf6', '#a855f7', '#d946ef', '#ec4899',
];

const RAINBOW_XR18: Xr18ColorIndex[] = [1, 1, 3, 3, 2, 2, 2, 6, 6, 4, 4, 4, 5, 5, 5, 1];

function classifyChannelColor(strip: ChannelStripState): { xr: Xr18ColorIndex; hex?: string } {
  const name = strip.name?.trim().toLowerCase() ?? '';
  const icon = strip.icon ?? 'none';
  if (!name && icon === 'none') return { xr: 0, hex: undefined };

  // Drums & Percussion -> Blue
  if (
    ['kick', 'snare', 'toms', 'floortom', 'hihat', 'cymbals', 'ohl', 'ohr', 'drums', 'perc'].includes(icon) ||
    /(kick|cassa|bd|snare|rull|sd|tom|timp|floor|hat|hh|charl|oh|over|piatt|cymb|crash|ride|batt|drum|perc|conga|cajon)/i.test(name)
  ) {
    return { xr: 4, hex: undefined };
  }
  // Bass -> Yellow / Amber
  if (icon === 'bass' || /(bass|basso)/i.test(name)) {
    return { xr: 3, hex: undefined };
  }
  // Guitars -> Green
  if (icon === 'egtr' || icon === 'agtr' || /(chit|gtr|guit)/i.test(name)) {
    return { xr: 2, hex: undefined };
  }
  // Keys / Synth / Organ -> Magenta
  if (['keys', 'synth', 'organ'].includes(icon) || /(key|tast|synth|pad|organ|piano|hammond)/i.test(name)) {
    return { xr: 5, hex: undefined };
  }
  // Vocals / Backing / Wireless -> Cyan
  if (['vox', 'bvox', 'wireless'].includes(icon) || /(voce|vox|vocal|cori|coro|back|bakin|mic|cant|radio)/i.test(name)) {
    return { xr: 6, hex: undefined };
  }
  // Playback / Aux / DJ / USB -> Red
  if (['playback', 'dj', 'usb'].includes(icon) || /(base|basi|music|play|track|aux|dj|usb)/i.test(name)) {
    return { xr: 1, hex: undefined };
  }
  // Click / RTA -> White
  if (icon === 'click' || icon === 'rta' || /(click|metro|cue|rta|meas)/i.test(name)) {
    return { xr: 7, hex: undefined };
  }
  return { xr: 6, hex: undefined };
}

type BuiltinLayerId = 'all' | 'inputs' | 'drums' | 'band' | 'vocals' | 'buses' | 'dcas';

const BUILTIN_LAYERS: Array<{ id: BuiltinLayerId; label: string }> = [
  { id: 'all', label: tr("Tutti") },
  { id: 'inputs', label: tr("Ingressi 1–16 + Aux") },
  { id: 'drums', label: tr("Batteria") },
  { id: 'band', label: tr("Strumenti") },
  { id: 'vocals', label: tr("Voci & FX") },
  { id: 'buses', label: tr("Bus 1–6 & FX Ret") },
  { id: 'dcas', label: tr("DCA 1–4") },
];

const STORAGE_KEY = 'aura18.customLayers.v1';
const ORDER_STORAGE_KEY = 'aura18.layerOrders.v1';

function loadCustomLayers(): CustomLayer[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CustomLayer[]) : [];
  } catch {
    return [];
  }
}

function loadLayerOrders(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(ORDER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

interface MixerViewProps {
  state: MixerState;
  selectedStripId: string;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onSelectStrip: (stripId: string, openChannelView?: boolean, subTab?: StripSubSection) => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

/**
 * sofSendIndex:
 * - null = Normal Main Mix (FOH)
 * - 0..5 = Sends on Fader for Bus 1..6
 * - 6..9 = Sends on Fader for FX 1..4
 */
export const MixerView: React.FC<MixerViewProps> = ({
  state,
  selectedStripId,
  subscribeMeters,
  onSelectStrip,
  onChangeParam,
}) => {
  const [layerId, setLayerId] = useState<string>('inputs');
  const [sofSendIndex, setSofSendIndex] = useState<number | null>(null);
  const [spillDcaIndex, setSpillDcaIndex] = useState<number | null>(null);
  const [fineMode, setFineMode] = useState<boolean>(false);
  const [autoColorOpen, setAutoColorOpen] = useState<boolean>(false);
  const [customLayers, setCustomLayers] = useState<CustomLayer[]>(loadCustomLayers);
  const [layerOrders, setLayerOrders] = useState<Record<string, string[]>>(loadLayerOrders);
  const [dragStripId, setDragStripId] = useState<string | null>(null);
  const [dragOverStripId, setDragOverStripId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingLayer, setEditingLayer] = useState<CustomLayer | null>(null);
  const [meters, setMeters] = useState<MeterFrame | null>(null);

  useEffect(() => subscribeMeters(setMeters), [subscribeMeters]);

  // Esc exits Sends on Fader or DCA Spill immediately
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (sofSendIndex !== null) setSofSendIndex(null);
        else if (spillDcaIndex !== null) setSpillDcaIndex(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sofSendIndex, spillDcaIndex]);

  const saveCustomLayers = (next: CustomLayer[]) => {
    setCustomLayers(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleSaveLayer = (saved: CustomLayer) => {
    const exists = customLayers.some((l) => l.id === saved.id);
    const next = exists
      ? customLayers.map((l) => (l.id === saved.id ? saved : l))
      : [...customLayers, saved];
    saveCustomLayers(next);
    setLayerId(saved.id);
  };

  const handleDeleteLayer = (id: string) => {
    const next = customLayers.filter((l) => l.id !== id);
    saveCustomLayers(next);
    if (layerId === id) setLayerId('inputs');
  };

  const allStrips = [...state.channels, state.aux, ...state.fxReturns, ...state.buses, ...state.dcas];
  const activeCustom = customLayers.find((l) => l.id === layerId);

  const visibleStrips: ChannelStripState[] = (() => {
    // DCA Spill overrides visible bank to show DCA master + its member strips!
    if (spillDcaIndex !== null) {
      const dcaMaster = state.dcas[spillDcaIndex];
      const bit = 1 << spillDcaIndex;
      const members = [...state.channels, state.aux, ...state.fxReturns].filter(
        (s) => (s.dcaGroups & bit) !== 0,
      );
      return dcaMaster ? [dcaMaster, ...members] : members;
    }

    // When Sends on Fader is active, filter out buses/dcas that don't send into that bus/FX
    let list: ChannelStripState[];
    if (activeCustom) {
      list = activeCustom.stripIds
        .map((id) => allStrips.find((s) => s.id === id))
        .filter((s): s is ChannelStripState => Boolean(s));
    } else {
      switch (layerId as BuiltinLayerId) {
        case 'inputs':
          list = [...state.channels, state.aux];
          break;
        case 'drums':
          list = state.channels.slice(0, 5);
          break;
        case 'band':
          list = [...state.channels.slice(5, 11), state.channels[14], state.aux];
          break;
        case 'vocals':
          list = [...state.channels.slice(11, 14), ...state.fxReturns];
          break;
        case 'buses':
          list = [...state.buses, ...state.fxReturns];
          break;
        case 'dcas':
          list = state.dcas;
          break;
        case 'all':
        default:
          list = allStrips;
      }
    }

    if (!activeCustom && layerOrders[layerId]?.length) {
      const orderMap = new Map(layerOrders[layerId].map((id, i) => [id, i]));
      list = [...list].sort((a, b) => {
        const ia = orderMap.get(a.id) ?? 9999;
        const ib = orderMap.get(b.id) ?? 9999;
        return ia - ib;
      });
    }

    if (sofSendIndex !== null) {
      const sendable = list.filter((s) => s.sends && s.sends[sofSendIndex] !== undefined);
      return sendable.length > 0
        ? sendable
        : [...state.channels, state.aux].filter((s) => s.sends?.[sofSendIndex] !== undefined);
    }
    return list;
  })();

  const saveLayerOrders = (next: Record<string, string[]>) => {
    setLayerOrders(next);
    try {
      localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleReorderStrip = (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId || spillDcaIndex !== null) return;
    const ids = visibleStrips.map((s) => s.id);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextIds = [...ids];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);

    if (activeCustom) {
      const nextCustom = customLayers.map((l) =>
        l.id === activeCustom.id ? { ...l, stripIds: nextIds } : l,
      );
      saveCustomLayers(nextCustom);
    } else {
      saveLayerOrders({ ...layerOrders, [layerId]: nextIds });
    }
  };

  const hasCustomOrder = !activeCustom && spillDcaIndex === null && Boolean(layerOrders[layerId]?.length);

  const getMeterFor = (strip: ChannelStripState): { l: number; r?: number; gr?: number } => {
    if (!meters) return { l: 0 };
    if (strip.kind === 'ch') {
      const idx = strip.index - 1;
      return { l: meters.ch[idx] ?? 0, gr: meters.gr[idx] ?? 0 };
    }
    if (strip.kind === 'aux') return { l: meters.aux[0], r: meters.aux[1] };
    if (strip.kind === 'fxrtn') return { l: meters.fxrtn[strip.index - 1] ?? 0 };
    if (strip.kind === 'bus') {
      const idx = strip.index - 1;
      return { l: meters.bus[idx] ?? 0, gr: meters.busGr?.[idx] ?? 0 };
    }
    if (strip.kind === 'lr') return { l: meters.lr[0], r: meters.lr[1], gr: meters.lrGr ?? 0 };
    return { l: 0 };
  };

  const isMutedByGroup = (strip: ChannelStripState) =>
    state.muteGroups.some((active, idx) => active && (strip.muteGroups & (1 << idx)) !== 0);

  // Determine active SOF target info + Master strip on the right
  const sofIsBus = sofSendIndex !== null && sofSendIndex < 6;
  const sofTargetStrip =
    sofSendIndex === null
      ? state.lr
      : sofIsBus
        ? state.buses[sofSendIndex] ?? state.lr
        : state.fxReturns[sofSendIndex - 6] ?? state.lr;
  const sofAccent = sofSendIndex === null ? '#ef4444' : sofIsBus ? '#10b981' : '#a855f7';
  const masterMeter = getMeterFor(sofTargetStrip);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10]">
      {/* Active Sends-on-Fader Warning Banner (impossible to confuse with FOH!) */}
      {sofSendIndex !== null && (
        <div
          className="h-8 shrink-0 px-4 flex items-center justify-between text-xs font-bold border-b"
          style={{
            backgroundColor: `${sofAccent}24`,
            borderColor: `${sofAccent}66`,
            color: '#f8fafc',
          }}
        >
          <span className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5" style={{ color: sofAccent }} />
            {tr("SENDS ON FADER ATTIVO →")}{' '}
            <strong style={{ color: sofAccent }}>
              {sofIsBus
                ? `BUS ${sofSendIndex + 1}${sofTargetStrip.name?.trim() ? ` (${sofTargetStrip.name.trim()})` : ''}`
                : `FX ${sofSendIndex - 5}${sofTargetStrip.name?.trim() ? ` (${sofTargetStrip.name.trim()})` : ''}`}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setSofSendIndex(null)}
            className="px-2.5 py-0.5 rounded bg-black/50 hover:bg-black/80 border border-white/20 text-[11px] cursor-pointer"
          >
            {tr("Torna a MAIN LR (Esc)")}
          </button>
        </div>
      )}

      {/* Active DCA Spill Banner */}
      {spillDcaIndex !== null && (
        <div className="h-8 shrink-0 px-4 flex items-center justify-between text-xs font-bold border-b bg-cyan-500/15 border-cyan-400/50 text-cyan-100">
          <span className="flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            {tr("DCA SPILL ATTIVO →")}{' '}
            <strong className="text-cyan-300">
              {state.dcas[spillDcaIndex]?.name?.trim()
                ? `DCA ${spillDcaIndex + 1}: ${state.dcas[spillDcaIndex].name.trim()}`
                : `DCA ${spillDcaIndex + 1}`}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setSpillDcaIndex(null)}
            className="px-2.5 py-0.5 rounded bg-black/50 hover:bg-black/80 border border-white/20 text-[11px] cursor-pointer"
          >
            {tr("Chiudi Spill (Esc)")}
          </button>
        </div>
      )}

      {/* Layer selector bar */}
      <div className="h-8 sm:h-10 shrink-0 px-1.5 sm:px-3 bg-[#0d111a] border-b border-white/[0.06] flex items-center justify-between gap-1.5 sm:gap-2 relative z-30">
        <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto min-w-0">
          {BUILTIN_LAYERS.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => {
                setSpillDcaIndex(null);
                setLayerId(l.id);
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer border ${
                spillDcaIndex === null && layerId === l.id
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                  : 'bg-[#121724] text-slate-400 border-white/[0.06] hover:text-slate-200'
              }`}
            >
              {l.label}
            </button>
          ))}

          {customLayers.length > 0 && <div className="w-px h-5 bg-white/10 mx-1" />}

          {customLayers.map((cl) => {
            const active = layerId === cl.id;
            return (
              <div key={cl.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => setLayerId(cl.id)}
                  className={`px-3 py-1 text-[11px] font-semibold whitespace-nowrap transition-all cursor-pointer border ${
                    active ? 'rounded-l-md text-white' : 'rounded-md text-slate-300 hover:text-white'
                  }`}
                  style={{
                    backgroundColor: active ? `${cl.color}30` : '#121724',
                    borderColor: active ? cl.color : `${cl.color}44`,
                  }}
                >
                  {cl.label}
                </button>
                {active && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLayer(cl);
                      setEditorOpen(true);
                    }}
                    className="px-1.5 py-1 rounded-r-md border border-l-0 text-white/80 hover:text-white cursor-pointer"
                    style={{ backgroundColor: `${cl.color}22`, borderColor: cl.color }}
                    title={tr("Modifica questa vista")}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setEditingLayer(null);
              setEditorOpen(true);
            }}
            className="px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap bg-cyan-600/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/40 flex items-center gap-1 cursor-pointer transition-all"
            title={tr("Crea una vista personalizzata scegliendo i tuoi canali")}
          >
            <Plus className="w-3.5 h-3.5" />
            {tr("Vista")}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Quick DCA Spill Pills */}
          <div className="hidden lg:flex items-center gap-1 pr-2 border-r border-white/10">
            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{tr("Spill:")}</span>
            {state.dcas.map((dca, idx) => {
              const active = spillDcaIndex === idx;
              return (
                <button
                  key={dca.id}
                  type="button"
                  onClick={() => setSpillDcaIndex(active ? null : idx)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-all ${
                    active
                      ? 'bg-cyan-500 text-slate-950 border-cyan-200'
                      : 'bg-[#121724] text-slate-400 border-white/10 hover:text-cyan-300'
                  }`}
                  title={tr("DCA Spill {v0}: mostra solo i canali di {v1}", { v0: idx + 1, v1: stripDisplayName(dca) })}
                >
                  {stripDisplayName(dca)}
                </button>
              );
            })}
          </div>

          {hasCustomOrder && (
            <button
              type="button"
              onClick={() => {
                const next = { ...layerOrders };
                delete next[layerId];
                saveLayerOrders(next);
              }}
              className="px-2 py-1 rounded-md text-[10px] font-bold border bg-[#121724] text-cyan-300 border-cyan-400/35 hover:bg-cyan-500/15 flex items-center gap-1 cursor-pointer transition-all"
              title={tr("Ripristina l'ordine originale dei canali in questo layer")}
            >
              <RotateCcw className="w-3 h-3" />
              {tr("Ordine")}
            </button>
          )}

          {/* Auto-Color All Channels */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setAutoColorOpen((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-[10px] font-extrabold border flex items-center gap-1 cursor-pointer transition-all ${
                autoColorOpen
                  ? 'bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/60 shadow-[0_0_10px_rgba(217,70,239,0.3)]'
                  : 'bg-[#121724] text-slate-300 border-white/10 hover:text-white hover:border-fuchsia-400/40'
              }`}
              title={tr("Colora automaticamente tutti i canali (sincronizzato anche sull'XR18)")}
            >
              <Palette className="w-3 h-3 text-fuchsia-400" />
              {tr("Auto-Colora")}
            </button>
            {autoColorOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setAutoColorOpen(false)} />
                <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl bg-[#0e1320] border border-white/15 shadow-2xl p-2 z-50 flex flex-col gap-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1">
                  {tr("Colora Tutti i Canali (+ XR18)")}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    state.channels.forEach((ch) => {
                      const c = classifyChannelColor(ch);
                      onChangeParam(ch.id, 'color', c.xr, tr("Auto-Colora FOH"));
                      if (ch.customColor) onChangeParam(ch.id, 'customColor', undefined, tr("Auto-Colora FOH"));
                    });
                    onChangeParam(state.aux.id, 'color', state.aux.name?.trim() ? 1 : 0, tr("Auto-Colora Aux"));
                    if (state.aux.customColor) onChangeParam(state.aux.id, 'customColor', undefined);
                    state.buses.forEach((b) => {
                      onChangeParam(b.id, 'color', 2, tr("Auto-Colora Bus"));
                      if (b.customColor) onChangeParam(b.id, 'customColor', undefined);
                    });
                    state.fxReturns.forEach((fx) => {
                      onChangeParam(fx.id, 'color', 5, tr("Auto-Colora FX"));
                      if (fx.customColor) onChangeParam(fx.id, 'customColor', undefined);
                    });
                    state.dcas.forEach((d) => {
                      onChangeParam(d.id, 'color', 6, tr("Auto-Colora DCA"));
                      if (d.customColor) onChangeParam(d.id, 'customColor', undefined);
                    });
                    onChangeParam(state.lr.id, 'color', 1, tr("Auto-Colora Main"));
                    setAutoColorOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-white/[0.07] transition-colors cursor-pointer"
                >
                  <div className="text-xs font-bold text-white flex items-center gap-1.5">
                    <span className="inline-flex gap-0.5">
                      <span className="w-2 h-2 rounded-full bg-blue-500" />
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span className="w-2 h-2 rounded-full bg-purple-500" />
                      <span className="w-2 h-2 rounded-full bg-cyan-400" />
                    </span>
                    {tr("Per Famiglia Strumenti")}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {tr("Batteria Blu · Basso Giallo · Chit. Verde · Synth Viola · Voci Ciano · Vuoti Spenti")}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const named = state.channels.filter((c) => c.name?.trim());
                    let idx = 0;
                    state.channels.forEach((ch) => {
                      if (!ch.name?.trim()) {
                        onChangeParam(ch.id, 'color', 0, tr("Auto-Colora Arcobaleno"));
                        if (ch.customColor) onChangeParam(ch.id, 'customColor', undefined);
                        return;
                      }
                      const slot = Math.min(
                        RAINBOW_HEX.length - 1,
                        Math.round((idx / Math.max(1, named.length - 1)) * (RAINBOW_HEX.length - 1)),
                      );
                      onChangeParam(ch.id, 'color', RAINBOW_XR18[slot], tr("Auto-Colora Arcobaleno"));
                      onChangeParam(ch.id, 'customColor', RAINBOW_HEX[slot], tr("Auto-Colora Arcobaleno"));
                      idx++;
                    });
                    setAutoColorOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-white/[0.07] transition-colors cursor-pointer"
                >
                  <div className="text-xs font-bold text-white">{tr("🌈 Sfumatura Arcobaleno")}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    {tr("Gradiente 16 colori sui canali attivi (vuoti spenti)")}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    [...state.channels, state.aux, ...state.buses, ...state.fxReturns, ...state.dcas, state.lr].forEach((s) => {
                      if (s.customColor) onChangeParam(s.id, 'customColor', undefined, tr("Reset Colori Custom"));
                    });
                    setAutoColorOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/[0.07] text-[11px] text-slate-300 transition-colors cursor-pointer border-t border-white/[0.07] mt-0.5 pt-2"
                >
                  {tr("Ripristina solo colori nativi XR18")}
                </button>
                </div>
              </>
            )}
          </div>

          {/* Surgical Fine-Fader Toggle (0.1 dB precision!) */}
          <button
            type="button"
            onClick={() => setFineMode((v) => !v)}
            className={`px-2.5 py-1 rounded-md text-[10px] font-extrabold border flex items-center gap-1 cursor-pointer transition-all ${
              fineMode
                ? 'bg-amber-500/25 text-amber-200 border-amber-400/60 shadow-[0_0_10px_rgba(245,158,11,0.3)]'
                : 'bg-[#121724] text-slate-400 border-white/10 hover:text-white'
            }`}
            title={tr("Modalità Fine-Fader: trascinamento relativo ad altissima precisione (0.1 dB)")}
          >
            <Crosshair className="w-3 h-3" />
            {tr("FINE 0.1dB")}
          </button>
        </div>
      </div>

      {/* Main Mixer Bank + Mixing-Station-style SOF Dock + Pinned Master Strip */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div
          className="flex-1 flex items-stretch gap-1 sm:gap-1.5 p-1 sm:p-2.5 overflow-x-auto overflow-y-hidden"
          style={
            sofSendIndex !== null
              ? { boxShadow: `inset 0 0 24px ${sofAccent}1f` }
              : undefined
          }
        >
          {visibleStrips.map((strip) => {
            const m = getMeterFor(strip);
            const sendObj = sofSendIndex !== null ? strip.sends?.[sofSendIndex] : undefined;
            return (
              <ChannelStripCard
                key={strip.id}
                strip={strip}
                meter={m.l}
                meterRight={m.r}
                gr={m.gr}
                selected={selectedStripId === strip.id}
                mutedByGroup={isMutedByGroup(strip)}
                flexible
                fineMode={fineMode}
                draggableStrip={spillDcaIndex === null}
                isDragging={dragStripId === strip.id}
                isDragOver={dragOverStripId === strip.id && dragStripId !== strip.id}
                onStripDragStart={() => setDragStripId(strip.id)}
                onStripDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverStripId !== strip.id) setDragOverStripId(strip.id);
                }}
                onStripDrop={() => {
                  if (dragStripId) handleReorderStrip(dragStripId, strip.id);
                  setDragStripId(null);
                  setDragOverStripId(null);
                }}
                onStripDragEnd={() => {
                  setDragStripId(null);
                  setDragOverStripId(null);
                }}
                spillActive={strip.kind === 'dca' && spillDcaIndex === strip.index - 1}
                onSpillDca={
                  strip.kind === 'dca'
                    ? () => setSpillDcaIndex((cur) => (cur === strip.index - 1 ? null : strip.index - 1))
                    : undefined
                }
                sofOverride={
                  sofSendIndex !== null && sendObj
                    ? {
                        level: sendObj.level,
                        on: sendObj.on,
                        accentHex: sofAccent,
                        onChangeLevel: (val) =>
                          onChangeParam(
                            strip.id,
                            `sends.${sofSendIndex}.level`,
                            val,
                            `${strip.name} → ${sofTargetStrip.name}`,
                          ),
                        onToggleOn: () =>
                          onChangeParam(
                            strip.id,
                            `sends.${sofSendIndex}.on`,
                            !sendObj.on,
                            tr("{name} Mute Send", { name: strip.name }),
                          ),
                      }
                    : undefined
                }
                onSelect={(subTab) => onSelectStrip(strip.id, true, subTab)}
                onChange={(path, value, label) => onChangeParam(strip.id, path, value, label)}
              />
            );
          })}
        </div>

        {/* Mixing Station style Right Dock: Sends on Fader (MAIN / BUS 1..6 / FX 1..4) */}
        <div className="w-[48px] sm:w-[68px] shrink-0 py-1 sm:py-2.5 px-1 sm:px-1.5 bg-[#0b0e16] border-l border-white/[0.08] flex flex-col gap-1 overflow-y-auto select-none">
          <div className="text-[8px] font-bold uppercase tracking-widest text-slate-500 text-center mb-0.5">
            {tr("SOF Mix")}
          </div>
          <button
            type="button"
            onClick={() => setSofSendIndex(null)}
            className={`py-1.5 px-1 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${
              sofSendIndex === null
                ? 'bg-red-600/25 text-red-200 border-red-500/60 shadow-[0_0_10px_rgba(239,68,68,0.25)]'
                : 'bg-[#121724] text-slate-400 border-white/[0.07] hover:text-white'
            }`}
          >
            MAIN LR
          </button>

          <div className="text-[8px] font-bold uppercase tracking-widest text-emerald-500/80 text-center mt-1">
            {tr("Monitor")}
          </div>
          {state.buses.map((b, i) => {
            const active = sofSendIndex === i;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setSofSendIndex(active ? null : i)}
                className={`py-1 px-1 rounded-lg text-[9px] font-bold border truncate transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-500 text-slate-950 border-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                    : 'bg-[#121724] text-slate-300 border-white/[0.07] hover:border-emerald-400/40'
                }`}
                title={tr("Sends on Fader → Bus {v0}: {v1}", { v0: i + 1, v1: stripDisplayName(b) })}
              >
                {stripDisplayName(b)}
              </button>
            );
          })}

          <div className="text-[8px] font-bold uppercase tracking-widest text-purple-400/80 text-center mt-1">
            {tr("Effetti")}
          </div>
          {state.fxReturns.map((fx, i) => {
            const sendIdx = 6 + i;
            const active = sofSendIndex === sendIdx;
            return (
              <button
                key={fx.id}
                type="button"
                onClick={() => setSofSendIndex(active ? null : sendIdx)}
                className={`py-1 px-1 rounded-lg text-[9px] font-bold border truncate transition-all cursor-pointer ${
                  active
                    ? 'bg-purple-500 text-white border-purple-200 shadow-[0_0_12px_rgba(168,85,247,0.5)]'
                    : 'bg-[#121724] text-slate-300 border-white/[0.07] hover:border-purple-400/40'
                }`}
                title={tr("Sends on Fader → FX {v0}: {name}", { v0: i + 1, name: fx.name })}
              >
                FX {i + 1}
              </button>
            );
          })}
        </div>

        {/* Pinned Master Strip (Main LR normally, or Bus/FX Master when SOF is active!) */}
        <div className="shrink-0 p-1 sm:p-2.5 sm:pl-2 bg-[#0c0e15] border-l border-white/10 shadow-[-10px_0_20px_rgba(0,0,0,0.45)]">
          <ChannelStripCard
            strip={sofTargetStrip}
            meter={masterMeter.l}
            meterRight={masterMeter.r}
            fineMode={fineMode}
            selected={selectedStripId === sofTargetStrip.id}
            onSelect={(subTab) => onSelectStrip(sofTargetStrip.id, true, subTab)}
            onChange={(path, value, label) => onChangeParam(sofTargetStrip.id, path, value, label)}
          />
        </div>
      </div>

      {editorOpen && (
        <LayerEditorModal
          open={editorOpen}
          state={state}
          editingLayer={editingLayer}
          onClose={() => setEditorOpen(false)}
          onSave={handleSaveLayer}
          onDelete={handleDeleteLayer}
        />
      )}
    </div>
  );
};
