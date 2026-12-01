import React, { useEffect, useState } from 'react';
import {
  type FxCategory,
  type MeterFrame,
  type MixerState,
  XR18_FX_CATALOG,
  getFxAlgorithm,
  formatDb,
  eqGainNormToDb,
  XR18_COLORS, tr } from '@aura18/shared';
import { ChevronDown, ChevronUp, Sparkles, AlertTriangle, Activity } from 'lucide-react';
import { RotaryKnob } from './RotaryKnob';
import { Fader } from './Fader';
import { Geq31Canvas } from './Geq31Canvas';

interface FxRackViewProps {
  state: MixerState;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onSetRtaSource: (stripId: string) => void;
  onSetRtaPos: (pos: 'pre' | 'post') => void;
  onSetFxParam: (slotIndex: number, paramIndex: number, value: number) => void;
  onSetFxType: (slotIndex: number, typeId: number) => void;
  onSetFxInsert: (slotIndex: number, insert: boolean) => void;
  onSetFxInsertRoute: (slotIndex: number, side: 'L' | 'R' | 'stereo', stripId: string | null) => void;
  onPlanFx: () => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

const SLOT_ACCENTS = ['#38bdf8', '#a855f7', '#f59e0b', '#10b981'];

const FX_CATEGORIES: FxCategory[] = [
  'Reverb',
  'Delay',
  'Combo',
  'Modulation',
  'EQ / DeEsser',
  'Dynamics',
  'Enhancer / Amp',
];

export const FxRackView: React.FC<FxRackViewProps> = ({
  state,
  subscribeMeters,
  onSetRtaSource,
  onSetRtaPos,
  onSetFxParam,
  onSetFxType,
  onSetFxInsert,
  onSetFxInsertRoute,
  onPlanFx,
  onChangeParam,
}) => {
  const [openDrawer, setOpenDrawer] = useState<number | null>(null);
  const [expandedGeqSlot, setExpandedGeqSlot] = useState<number | null>(null);
  const [expandedParamsSlot, setExpandedParamsSlot] = useState<number | null>(null);
  const [geqSideBySlot, setGeqSideBySlot] = useState<Record<number, 'A' | 'B'>>({});
  const [rtaFollowSlot, setRtaFollowSlot] = useState<boolean>(true);
  const [catFilter, setCatFilter] = useState<'ALL' | FxCategory>('ALL');
  const [rta, setRta] = useState<number[]>([]);

  useEffect(() => subscribeMeters((frame) => setRta(frame.rta)), [subscribeMeters]);

  return (
    <div className="flex-1 overflow-y-auto p-4 bg-[#090b10]">
      <div className="max-w-6xl mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-cyan-400" />
              {tr("Rack Effetti XR18 Completo (4 Slot ·")} {XR18_FX_CATALOG.length} {tr("Algoritmi DSP Ufficiali)")}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {tr("Tutti i processori interni Behringer/Midas: Lexicon 480L, EMT 250, Delay, Combinator Multiband, DeEsser, Pultec, LA-2A, 1176 e Amp.")}
            </p>
          </div>
          <button
            type="button"
            onClick={onPlanFx}
            className="px-4 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/50 text-cyan-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {tr("Pianifica FX per la mia Band")}
          </button>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCatFilter('ALL')}
            className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
              catFilter === 'ALL'
                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                : 'bg-[#121725] text-slate-400 border-white/10 hover:text-white'
            }`}
          >
            {tr("Tutti (")}{XR18_FX_CATALOG.length})
          </button>
          {FX_CATEGORIES.map((cat) => {
            const count = XR18_FX_CATALOG.filter((a) => a.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCatFilter(cat)}
                className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                  catFilter === cat
                    ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                    : 'bg-[#121725] text-slate-400 border-white/10 hover:text-white'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3.5">
          {state.fxSlots.map((slot, slotIdx) => {
            const alg = getFxAlgorithm(slot.type);
            const accent = SLOT_ACCENTS[slotIdx % SLOT_ACCENTS.length];
            const fxReturn = state.fxReturns[slotIdx];
            const isDrawerOpen = openDrawer === slotIdx;
            const sendIndex = 6 + slotIdx;
            const activeSenders = state.channels.filter((ch) => (ch.sends?.[sendIndex]?.level ?? 0) > 0.15).length;

            // Find exact hardware Insert owners for Side L (2*slotIdx+1), Side R (2*slotIdx+2), or Stereo MAIN LR (slotIdx+1)
            const monoStrips = [...state.channels, ...state.buses];
            const monoSelL = slotIdx * 2 + 1;
            const monoSelR = slotIdx * 2 + 2;
            const isLrInserted = state.lr.insertSlot === slot.index;
            const ownerL = isLrInserted ? state.lr : monoStrips.find((s) => s.insertSlot === monoSelL) ?? null;
            const ownerR = isLrInserted ? state.lr : monoStrips.find((s) => s.insertSlot === monoSelR) ?? null;

            const categoriesToShow = catFilter === 'ALL' ? FX_CATEGORIES : [catFilter];

            return (
              <div
                key={slot.index}
                className="rounded-2xl bg-[#101521] border border-white/10 overflow-hidden shadow-xl"
                style={{ boxShadow: `inset 3px 0 0 ${accent}` }}
              >
                <div className="p-4 flex flex-col lg:flex-row lg:items-center gap-4">
                  {/* Left: Slot ID, Grouped 61-Algorithm selector & Insert toggle */}
                  <div className="lg:w-72 shrink-0 flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span
                        className="text-xs font-mono-num font-bold px-2 py-0.5 rounded"
                        style={{ backgroundColor: `${accent}22`, color: accent }}
                      >
                        FX {slot.index} · [{alg.code}] {alg.category.toUpperCase()}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetFxInsert(slotIdx, !slot.insert)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                          slot.insert
                            ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                            : 'bg-[#0a0e16] text-slate-400 border-white/10'
                        }`}
                        title={tr("Commuta tra Send/Return (Bus FX) e Insert su Canale/Master")}
                      >
                        {slot.insert ? 'INSERT' : 'SEND/RTN'}
                      </button>
                    </div>

                    <select
                      value={slot.type}
                      onChange={(e) => onSetFxType(slotIdx, Number(e.target.value))}
                      className="h-9 px-2.5 rounded-lg bg-[#070a10] border border-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      {/* Ensure currently active algorithm is always visible even when another category filter is selected */}
                      {catFilter !== 'ALL' && alg.category !== catFilter && (
                        <option value={alg.id}>
                          ★ [{alg.code}] {alg.name} {tr("(Attivo)")}
                        </option>
                      )}
                      {categoriesToShow.map((cat) => (
                        <optgroup key={cat} label={`── ${cat} ──`}>
                          {XR18_FX_CATALOG.filter((x) => x.category === cat).map((item) => (
                            <option key={item.id} value={item.id}>
                              #{String(item.id).padStart(2, '0')} [{item.code}] {item.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>

                    {alg.insertRecommended && !slot.insert && (
                      <button
                        type="button"
                        onClick={() => onSetFxInsert(slotIdx, true)}
                        className="text-[10px] text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/35 rounded-lg px-2 py-1 text-left cursor-pointer"
                      >
                        {tr("💡 Questo processore (")}{alg.code}{tr(") rende al meglio in")} <strong>INSERT</strong> {tr("— clicca per attivarlo")}
                      </button>
                    )}

                    {/* Independent Left (A) & Right (B) Dual-Insert Matrix (Mixing Station style!) */}
                    {slot.insert ? (
                      <div className="bg-[#080b12] p-2 rounded-xl border border-amber-400/25 flex flex-col gap-1.5">
                        <div className="text-[9px] font-bold uppercase tracking-wider text-amber-300/90 flex items-center justify-between">
                          <span>{tr("Insert Indipendenti L / R")}</span>
                          {isLrInserted && <span className="text-red-400">STEREO LR</span>}
                        </div>

                        {(
                          [
                            ['L', ownerL],
                            ['R', ownerR],
                          ] as const
                        ).map(([side, owner]) => {
                          const ownerColor = owner
                            ? owner.customColor || XR18_COLORS[owner.color]?.hex || '#22d3ee'
                            : '#475569';
                          return (
                            <div key={side} className="flex items-center gap-1.5">
                              <span
                                className="w-5 h-6 rounded flex items-center justify-center text-[10px] font-mono-num font-black shrink-0 border"
                                style={{
                                  backgroundColor: owner ? `${ownerColor}28` : '#111726',
                                  borderColor: owner ? ownerColor : 'rgba(255,255,255,0.1)',
                                  color: owner ? '#fff' : '#64748b',
                                }}
                              >
                                {side}
                              </span>
                              <select
                                value={isLrInserted ? 'lr' : owner?.id ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === 'lr') onSetFxInsertRoute(slotIdx, 'stereo', 'lr');
                                  else onSetFxInsertRoute(slotIdx, side, val || null);
                                }}
                                className="flex-1 h-6 px-1.5 rounded bg-[#0e1422] border border-white/10 text-[11px] font-semibold text-white truncate cursor-pointer"
                                title={tr("Assegna Lato {side} di FX {index} a un canale, bus o MAIN LR", { side, index: slot.index })}
                              >
                                <option value="">{tr("— Nessuno (None) —")}</option>
                                <optgroup label={tr("── Master Stereo ──")}>
                                  <option value="lr">{tr("MAIN LR (Stereo L+R)")}</option>
                                </optgroup>
                                <optgroup label={tr("── Canali Ingressi 1–16 ──")}>
                                  {state.channels.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      CH {String(c.index).padStart(2, '0')} · {c.name || `CH ${c.index}`}
                                    </option>
                                  ))}
                                </optgroup>
                                <optgroup label={tr("── Monitor Bus 1–6 ──")}>
                                  {state.buses.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {tr("Bus")} {b.index} · {b.name}
                                    </option>
                                  ))}
                                </optgroup>
                              </select>
                              {owner && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onChangeParam(
                                      owner.id,
                                      'insertOn',
                                      !owner.insertOn,
                                      tr("Insert {name}", { name: owner.name }),
                                    )
                                  }
                                  className={`px-1.5 h-6 rounded text-[9px] font-extrabold border cursor-pointer shrink-0 ${
                                    owner.insertOn
                                      ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50'
                                      : 'bg-[#141a27] text-slate-500 border-white/10'
                                  }`}
                                  title={tr("Attiva / Bypass Insert su questo canale")}
                                >
                                  {owner.insertOn ? 'ON' : 'BYP'}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      /* Return Level & Mute quick strip when in Send/Return mode */
                      fxReturn && (
                        <div className="flex items-center gap-2 bg-[#080b12] px-2.5 py-1.5 rounded-lg border border-white/[0.07]">
                          <button
                            type="button"
                            onClick={() =>
                              onChangeParam(fxReturn.id, 'on', !fxReturn.on, `${fxReturn.name} Mute`)
                            }
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer ${
                              !fxReturn.on
                                ? 'bg-red-600 text-white border-red-400'
                                : 'bg-[#141a27] text-slate-300 border-white/10'
                            }`}
                          >
                            {fxReturn.on ? 'RTN ON' : 'MUTED'}
                          </button>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={fxReturn.fader}
                            onChange={(e) =>
                              onChangeParam(
                                fxReturn.id,
                                'fader',
                                parseFloat(e.target.value),
                                tr("{name} Return", { name: fxReturn.name }),
                              )
                            }
                            className="flex-1 h-1.5 accent-cyan-400"
                          />
                          <span className="text-[10px] font-mono-num text-slate-300 w-11 text-right">
                            {formatDb(fxReturn.fader)}
                          </span>
                        </div>
                      )
                    )}
                  </div>

                  {/* Center: 31-Band Graphic EQ Preview/Opener for GEQ/TruEQ (#27..#30), OR 6 Knobs for standard FX */}
                  {alg.id === 27 || alg.id === 28 || alg.id === 29 || alg.id === 30 ? (
                    (() => {
                      const isDual = alg.id === 27 || alg.id === 29;
                      const side = geqSideBySlot[slotIdx] ?? 'A';
                      const baseOffset = isDual && side === 'B' ? 32 : 0;
                      const isOpen = expandedGeqSlot === slotIdx;
                      const outGainNorm = slot.params[baseOffset + 31] ?? 0.5;
                      const outGainDb = eqGainNormToDb(outGainNorm);
                      const followOwner = side === 'A' ? ownerL : ownerR;

                      return (
                        <div className="flex-1 bg-[#090d16] p-3 rounded-xl border border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-col gap-1.5">
                            <div className="text-xs font-extrabold text-white flex items-center gap-2">
                              <span>
                                {isDual ? tr("Dual 31-Bande (Lato A + Lato B indipendenti)") : tr("Stereo 31-Bande ISO (20 Hz – 20 kHz)")}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isDual && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGeqSideBySlot((p) => ({ ...p, [slotIdx]: 'A' }));
                                      setExpandedGeqSlot(slotIdx);
                                      if (rtaFollowSlot && ownerL) onSetRtaSource(ownerL.id);
                                    }}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                      side === 'A'
                                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                                        : 'bg-[#121827] text-slate-400 border-white/10'
                                    }`}
                                  >
                                    {tr("Lato A (L)")}{ownerL ? `: ${ownerL.name}` : ''}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGeqSideBySlot((p) => ({ ...p, [slotIdx]: 'B' }));
                                      setExpandedGeqSlot(slotIdx);
                                      if (rtaFollowSlot && ownerR) onSetRtaSource(ownerR.id);
                                    }}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                      side === 'B'
                                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                                        : 'bg-[#121827] text-slate-400 border-white/10'
                                    }`}
                                  >
                                    {tr("Lato B (R)")}{ownerR ? `: ${ownerR.name}` : ''}
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  const nextOpen = isOpen ? null : slotIdx;
                                  setExpandedGeqSlot(nextOpen);
                                  if (nextOpen !== null && rtaFollowSlot && followOwner) {
                                    onSetRtaSource(followOwner.id);
                                  }
                                }}
                                className={`px-3 py-1 rounded-lg text-xs font-extrabold border cursor-pointer ${
                                  isOpen
                                    ? 'bg-emerald-500 text-slate-950 border-emerald-200'
                                    : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-400/50'
                                }`}
                              >
                                {isOpen ? tr("Chiudi 31 Bande ▲") : tr("Apri 31 Bande + RTA ▼")}
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                const next = !rtaFollowSlot;
                                setRtaFollowSlot(next);
                                if (next && followOwner) onSetRtaSource(followOwner.id);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 cursor-pointer ${
                                rtaFollowSlot
                                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                                  : 'bg-[#121827] text-slate-400 border-white/10'
                              }`}
                              title={tr("Segui automaticamente con l'RTA il canale/bus inserito su questo GEQ")}
                            >
                              <Activity className="w-3.5 h-3.5" />
                              {tr("RTA Follow")}
                            </button>
                            <RotaryKnob
                              label={tr("Out Gain {v0}", { v0: isDual ? side : '' })}
                              value={outGainNorm}
                              onChange={(v) => onSetFxParam(slotIdx, baseOffset + 31, v)}
                              valueText={`${outGainDb >= 0 ? '+' : ''}${outGainDb.toFixed(1)} dB`}
                              size={46}
                              accent={accent}
                              defaultValue={0.5}
                            />
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="flex-1 flex flex-col gap-2 bg-[#090d16] p-3 rounded-xl border border-white/[0.06]">
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                        {alg.params.slice(0, 6).map((pDef, pIdx) => {
                          const val = slot.params[pIdx] ?? pDef.defaultVal;
                          const scaled = pDef.min + val * (pDef.max - pDef.min);
                          const formatted =
                            pDef.max <= 10 ? scaled.toFixed(2) : Math.round(scaled).toString();
                          return (
                            <RotaryKnob
                              key={`${alg.id}-${pIdx}`}
                              label={pDef.label}
                              value={val}
                              onChange={(v) => onSetFxParam(slotIdx, pIdx, v)}
                              valueText={`${formatted}${pDef.unit ? ` ${pDef.unit}` : ''}`}
                              size={46}
                              accent={accent}
                              defaultValue={pDef.defaultVal}
                            />
                          );
                        })}
                      </div>
                      {alg.params.length > 6 && (
                        <div className="flex justify-end pt-1 border-t border-white/[0.05]">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedParamsSlot((cur) => (cur === slotIdx ? null : slotIdx))
                            }
                            className="text-[11px] font-bold text-cyan-300 hover:text-cyan-200 flex items-center gap-1 cursor-pointer"
                          >
                            {expandedParamsSlot === slotIdx
                              ? tr("Nascondi parametri avanzati ▲")
                              : tr("Tutti i parametri ({length}) · Lato B / Avanzati ▼", { length: alg.params.length })}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Right: Eject Sends Drawer Button */}
                  <div className="lg:w-36 shrink-0 flex lg:flex-col items-center justify-between gap-2">
                    <div className="text-[10px] text-slate-400 text-center">
                      <span className="font-mono-num text-white font-semibold">{activeSenders}</span> {tr("canali inviati")}
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpenDrawer(isDrawerOpen ? null : slotIdx)}
                      className={`w-full px-3 py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        isDrawerOpen
                          ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                          : 'bg-[#151c2c] text-slate-300 border-white/10 hover:text-white'
                      }`}
                    >
                      {tr("Mandate")}
                      {isDrawerOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                    {slot.insert && activeSenders > 0 && (
                      <div className="flex items-center gap-1 text-[9px] text-amber-300">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {tr("Slot in Insert")}
                      </div>
                    )}
                  </div>
                </div>

                {/* Expandable Full Advanced Parameters Drawer (par 7..16+ & Side B) */}
                {!(alg.id === 27 || alg.id === 28 || alg.id === 29 || alg.id === 30) &&
                  alg.params.length > 6 &&
                  expandedParamsSlot === slotIdx && (
                    <div className="border-t border-white/10 bg-[#080b12] p-3.5">
                      <div className="text-[10px] uppercase tracking-wider text-cyan-300/90 font-bold mb-2.5">
                        {tr("Parametri Avanzati / Lato B — FX")} {slot.index} ({alg.name})
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-3">
                        {alg.params.slice(6).map((pDef, relIdx) => {
                          const pIdx = 6 + relIdx;
                          const val = slot.params[pIdx] ?? pDef.defaultVal;
                          const scaled = pDef.min + val * (pDef.max - pDef.min);
                          const formatted =
                            pDef.max <= 10 ? scaled.toFixed(2) : Math.round(scaled).toString();
                          return (
                            <RotaryKnob
                              key={`${alg.id}-adv-${pIdx}`}
                              label={pDef.label}
                              value={val}
                              onChange={(v) => onSetFxParam(slotIdx, pIdx, v)}
                              valueText={`${formatted}${pDef.unit ? ` ${pDef.unit}` : ''}`}
                              size={46}
                              accent={accent}
                              defaultValue={pDef.defaultVal}
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* Expandable Full 31-Band Graphic EQ + Live RTA for Dual/Stereo GEQ & TruEQ */}
                {(alg.id === 27 || alg.id === 28 || alg.id === 29 || alg.id === 30) &&
                  expandedGeqSlot === slotIdx && (
                    <div className="border-t border-white/10 bg-[#080b12] p-3">
                      {(() => {
                        const isDual = alg.id === 27 || alg.id === 29;
                        const side = geqSideBySlot[slotIdx] ?? 'A';
                        const baseOffset = isDual && side === 'B' ? 32 : 0;
                        const bands31 = Array.from(
                          { length: 31 },
                          (_, i) => slot.params[baseOffset + i] ?? 0.5,
                        );
                        const owner = side === 'A' ? ownerL : ownerR;
                        return (
                          <Geq31Canvas
                            eqOn={owner ? Boolean(owner.insertOn) : true}
                            geq={bands31}
                            rta={rta}
                            state={state}
                            rtaFollow={rtaFollowSlot}
                            onToggleRtaFollow={() => {
                              const next = !rtaFollowSlot;
                              setRtaFollowSlot(next);
                              if (next && owner) onSetRtaSource(owner.id);
                            }}
                            onSetRtaSource={onSetRtaSource}
                            onSetRtaPos={onSetRtaPos}
                            onToggleEq={() => {
                              if (owner) {
                                onChangeParam(owner.id, 'insertOn', !owner.insertOn, tr("Bypass {name}", { name: alg.name }));
                              }
                            }}
                            onChangeBand={(bandIdx, normVal) =>
                              onSetFxParam(slotIdx, baseOffset + bandIdx, normVal)
                            }
                            onResetFlat={() => {
                              for (let i = 0; i < 31; i++) {
                                onSetFxParam(slotIdx, baseOffset + i, 0.5);
                              }
                            }}
                          />
                        );
                      })()}
                    </div>
                  )}

                {isDrawerOpen && (
                  <div className="border-t border-white/10 bg-[#080b12] p-3">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mb-2">
                      {tr("Cassetto Mandate verso FX")} {slot.index} ({alg.name})
                    </div>
                    <div className="flex items-stretch gap-2 overflow-x-auto pb-1 h-[220px]">
                      {state.channels.map((ch) => {
                        const send = ch.sends?.[sendIndex];
                        if (!send) return null;
                        const chHex = ch.customColor || XR18_COLORS[ch.color]?.hex || '#06b6d4';
                        return (
                          <div
                            key={ch.id}
                            className="w-[72px] shrink-0 rounded-xl bg-[#101521] border border-white/[0.07] p-1.5 flex flex-col gap-1"
                          >
                            <div
                              className="text-[10px] font-bold text-white truncate text-center pb-0.5 border-b"
                              style={{ borderColor: `${chHex}66` }}
                            >
                              {ch.name?.trim() || `CH ${String(ch.index).padStart(2, '0')}`}
                            </div>
                            <div className="flex-1 min-h-[120px]">
                              <Fader
                                value={send.level}
                                onChange={(v) =>
                                  onChangeParam(
                                    ch.id,
                                    `sends.${sendIndex}.level`,
                                    v,
                                    tr("{name} → FX {index}", { name: ch.name, index: slot.index }),
                                  )
                                }
                                accentHex={accent}
                              />
                            </div>
                            <div className="text-[9px] font-mono-num text-center text-slate-400">
                              {formatDb(send.level)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
