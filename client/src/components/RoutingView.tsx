import React, { useState } from 'react';
import { type MixerState, XR18_COLORS, tr } from '@aura18/shared';
import { Cable, Usb, Mic, Radio, ArrowRight, Sparkles } from 'lucide-react';
import { ChannelIcon } from './ChannelIcon';

interface RoutingViewProps {
  state: MixerState;
  onSetUsbMode: (usbMode: boolean) => void;
  onSetRoutingPatch: (
    target: 'aux' | 'usb' | 'p16' | 'main',
    index: number,
    src?: number,
    pos?: number,
  ) => void;
  onApplyRoutingPreset: (preset: 'live_default' | 'rec_post_eq' | 'iem_prefader') => void;
  onOpenRecorder?: () => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

type RoutingSubTab = 'inputs' | 'outputs' | 'usb_sends' | 'p16';

const TAP_POS_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: tr("Analog / In Diretto") },
  { value: 2, label: tr("Pre-EQ") },
  { value: 4, label: tr("Post-EQ") },
  { value: 6, label: tr("Pre-Fader") },
  { value: 8, label: tr("Post-Fader") },
];

export const RoutingView: React.FC<RoutingViewProps> = ({
  state,
  onSetUsbMode,
  onSetRoutingPatch,
  onApplyRoutingPreset,
  onOpenRecorder,
  onChangeParam,
}) => {
  const [subTab, setSubTab] = useState<RoutingSubTab>('inputs');

  const usbCount = state.channels.filter((c) => c.preamp?.usbReturn).length;
  const isAllUsb = usbCount === state.channels.length;
  const isAllAnalog = usbCount === 0;

  const sourceOptions = [
    ...state.channels.map((ch, idx) => ({
      value: idx,
      label: ch.name?.trim() ? `CH ${String(idx + 1).padStart(2, '0')} · ${ch.name.trim()}` : `CH ${String(idx + 1).padStart(2, '0')}`,
    })),
    { value: 16, label: tr("Aux L (17)") },
    { value: 17, label: tr("Aux R (18)") },
    ...state.fxReturns.flatMap((fx, i) => [
      { value: 18 + i * 2, label: fx.name?.trim() ? `FX ${i + 1} L (${fx.name.trim()})` : `FX ${i + 1} L` },
      { value: 19 + i * 2, label: fx.name?.trim() ? `FX ${i + 1} R (${fx.name.trim()})` : `FX ${i + 1} R` },
    ]),
    ...state.buses.map((b, i) => ({ value: 26 + i, label: b.name?.trim() ? tr("Bus {v0} ({v1})", { v0: i + 1, v1: b.name.trim() }) : tr("Bus {v0}", { v0: i + 1 }) })),
    { value: 36, label: tr("Main L") },
    { value: 37, label: tr("Main R") },
  ];

  const routing = state.routing ?? {
    auxOut: Array.from({ length: 6 }, (_, i) => ({ src: 26 + i, pos: 8 })),
    usbOut: Array.from({ length: 18 }, (_, i) => (i < 16 ? { src: i, pos: 0 } : { src: 36 + (i - 16), pos: 8 })),
    p16Out: Array.from({ length: 16 }, (_, i) => ({ src: i, pos: 4 })),
    mainOut: [
      { src: 36, pos: 8 },
      { src: 37, pos: 8 },
    ],
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 bg-[#090b10]">
      <div className="max-w-6xl mx-auto flex flex-col gap-4">
        {/* Top Quick Actions */}
        <div className="console-panel rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Cable className="w-4 h-4 text-cyan-400" />
              {tr("Patchbay Completa XR18 (Ingressi, Uscite XLR, USB 1–18 & Ultranet P16)")}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {tr("Configura sorgenti analogiche/USB, tap point delle 6 uscite Aux XLR, mandate di registrazione USB e Ultranet P16.")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSetUsbMode(false)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                isAllAnalog
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/60'
                  : 'bg-[#131926] text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              <Mic className="w-4 h-4" />
              {tr("Live / Rec (Analog)")}
            </button>
            <button
              type="button"
              onClick={() => onSetUsbMode(true)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                isAllUsb
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/60'
                  : 'bg-[#131926] text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              <Usb className="w-4 h-4" />
              {tr("Soundcheck Virtuale")}
            </button>
            {onOpenRecorder && (
              <button
                type="button"
                onClick={onOpenRecorder}
                className="px-3.5 py-2 rounded-xl text-xs font-extrabold bg-red-600/20 hover:bg-red-600/30 border border-red-400/50 text-red-200 cursor-pointer transition-all"
              >
                {tr("● Registratore 18×18 →")}
              </button>
            )}
          </div>
        </div>

        {/* Sub-Tabs + Hardware Presets */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['inputs', tr("Ingressi CH 1–16")],
                ['outputs', tr("Uscite XLR (Aux 1–6 & Main)")],
                ['usb_sends', tr("Mandate USB 1–18 (Tap Point)")],
                ['p16', tr("Ultranet P16 (1–16)")],
              ] as Array<[RoutingSubTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer transition-all ${
                  subTab === id
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                    : 'bg-[#121725] text-slate-400 border-white/10 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-amber-400" /> {tr("Preset:")}
            </span>
            <button
              type="button"
              onClick={() => onApplyRoutingPreset('live_default')}
              className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] border border-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer"
              title={tr("USB 1-16 = Analog Pre-EQ, USB 17-18 = Main LR, Aux 1-6 = Bus 1-6 Post-Fader")}
            >
              {tr("Standard Live")}
            </button>
            <button
              type="button"
              onClick={() => onApplyRoutingPreset('rec_post_eq')}
              className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] border border-white/10 text-[11px] font-semibold text-cyan-300 cursor-pointer"
              title={tr(" Imposta le 16 uscite USB su Post-EQ per registrare i canali già equalizzati")}
            >
              {tr("USB Rec Post-EQ")}
            </button>
            <button
              type="button"
              onClick={() => onApplyRoutingPreset('iem_prefader')}
              className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] border border-white/10 text-[11px] font-semibold text-emerald-300 cursor-pointer"
              title={tr("Imposta le 6 uscite fisiche Aux 1-6 su Bus 1-6 Pre-Fader")}
            >
              {tr("Aux IEM Pre-Fader")}
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: 16 Input Channels Analog vs USB */}
        {subTab === 'inputs' && (
          <div className="console-panel rounded-2xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {tr("Patch Ingressi CH 01 – CH 16 (")}{16 - usbCount} {tr("Analog ·")} {usbCount} USB)
              </h3>
              <span className="text-[11px] text-slate-500">{tr("Clicca su un canale per commutare la sorgente")}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {state.channels.map((ch) => {
                const isUsb = Boolean(ch.preamp?.usbReturn);
                const hex = ch.customColor || XR18_COLORS[ch.color]?.hex || '#06b6d4';
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() =>
                      onChangeParam(ch.id, 'preamp.usbReturn', !isUsb, tr("{name} Sorgente", { name: ch.name }))
                    }
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      isUsb
                        ? 'bg-cyan-950/35 border-cyan-400/50 hover:border-cyan-300'
                        : 'bg-[#0b0f18] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${hex}28`, color: hex }}
                      >
                        {ch.icon && ch.icon !== 'none' ? (
                          <ChannelIcon icon={ch.icon} className="w-4 h-4" />
                        ) : (
                          <span className="text-[10px] font-mono-num font-bold">{ch.index}</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          {String(ch.index).padStart(2, '0')} · {ch.name}
                        </div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                          <span>{isUsb ? `USB ${ch.index}` : `XLR ${ch.index}`}</span>
                          <ArrowRight className="w-2.5 h-2.5" />
                          <span>CH {String(ch.index).padStart(2, '0')}</span>
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        isUsb
                          ? 'bg-cyan-500/25 text-cyan-300 border border-cyan-400/40'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      }`}
                    >
                      {isUsb ? 'USB' : 'MIC'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: Physical XLR Outputs (Aux 1..6 + Main L/R) */}
        {subTab === 'outputs' && (
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-emerald-400" />
              {tr("Connettori Fisici XLR sull'XR18 (`/routing/aux/01..06` e `/routing/main/01..02`)")}
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {routing.auxOut.map((patch, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-bold text-emerald-400">
                      AUX OUT {idx + 1} (XLR)
                    </span>
                    <span className="text-[10px] text-slate-400 truncate">
                      {state.buses[idx]?.name}
                    </span>
                  </div>
                  <select
                    value={patch.src}
                    onChange={(e) => onSetRoutingPatch('aux', idx, Number(e.target.value), undefined)}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                  >
                    {sourceOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {tr("Sorgente:")} {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={patch.pos}
                    onChange={(e) => onSetRoutingPatch('aux', idx, undefined, Number(e.target.value))}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/10 text-xs text-cyan-300"
                  >
                    {TAP_POS_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {tr("Tap:")} {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              {routing.mainOut.map((patch, idx) => (
                <div
                  key={`main-${idx}`}
                  className="p-3 rounded-xl bg-red-950/25 border border-red-500/35 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono-num font-bold text-red-400">
                      MAIN OUT {idx === 0 ? 'L' : 'R'} (XLR)
                    </span>
                    <span className="text-[10px] text-slate-300">{tr("Master PA")}</span>
                  </div>
                  <select
                    value={patch.src}
                    onChange={(e) => onSetRoutingPatch('main', idx, Number(e.target.value), undefined)}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                  >
                    {sourceOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {tr("Sorgente:")} {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={patch.pos}
                    onChange={(e) => onSetRoutingPatch('main', idx, undefined, Number(e.target.value))}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/10 text-xs text-red-300"
                  >
                    {TAP_POS_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {tr("Tap:")} {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUB-TAB 3: 18 USB Send Channels + Tap Points */}
        {subTab === 'usb_sends' && (
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {tr("Mandate Registrazione USB 1 – 18 (`/routing/usb/01..18`)")}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {tr("Scegli cosa inviare al PC su ciascuno dei 18 canali USB e se registrare pulito (")}<strong>{tr("Analog Diretto")}</strong>{tr(") o processato (")}<strong>{tr("Post-EQ / Post-Fader")}</strong>).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {routing.usbOut.map((patch, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-col gap-1.5"
                >
                  <span className="text-[11px] font-mono-num font-bold text-cyan-300">
                    USB SEND {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={patch.src}
                      onChange={(e) => onSetRoutingPatch('usb', idx, Number(e.target.value), undefined)}
                      className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-[11px] text-white"
                    >
                      {sourceOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={patch.pos}
                      onChange={(e) => onSetRoutingPatch('usb', idx, undefined, Number(e.target.value))}
                      className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/10 text-[11px] text-amber-300"
                    >
                      {TAP_POS_OPTIONS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* SUB-TAB 4: Ultranet P16 Personal Monitoring */}
        {subTab === 'p16' && (
          <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                {tr("Ultranet P16 Personal Monitor 1 – 16 (`/routing/p16/01..16`)")}
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {tr("Configura i 16 canali digitali sulla porta Ultranet RJ45 per mixer personali Powerplay P16-M o diffusori Turbosound iQ.")}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {routing.p16Out.map((patch, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-col gap-1.5"
                >
                  <span className="text-[11px] font-mono-num font-bold text-purple-300">
                    ULTRANET P16 · CH {String(idx + 1).padStart(2, '0')}
                  </span>
                  <select
                    value={patch.src}
                    onChange={(e) => onSetRoutingPatch('p16', idx, Number(e.target.value), undefined)}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-[11px] text-white"
                  >
                    {sourceOptions.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={patch.pos}
                    onChange={(e) => onSetRoutingPatch('p16', idx, undefined, Number(e.target.value))}
                    className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/10 text-[11px] text-cyan-300"
                  >
                    {TAP_POS_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
