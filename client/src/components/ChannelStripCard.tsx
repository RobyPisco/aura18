import React, { useState } from 'react';
import { type ChannelStripState, XR18_COLORS, dbToFader, formatDb, gainNormToDb, tr } from '@aura18/shared';
import { Fader } from './Fader';
import { MiniEqCurve } from './MiniEqCurve';
import { ChannelIcon } from './ChannelIcon';

export type StripSubSection = 'general' | 'eq' | 'dyn' | 'sends';

interface ChannelStripCardProps {
  strip: ChannelStripState;
  meter: number;
  meterRight?: number;
  gr?: number;
  selected?: boolean;
  mutedByGroup?: boolean;
  flexible?: boolean;
  fineMode?: boolean;
  spillActive?: boolean;
  onSpillDca?: () => void;
  /** Optional visual drag-and-drop strip reordering in MixerView */
  draggableStrip?: boolean;
  isDragging?: boolean;
  isDragOver?: boolean;
  onStripDragStart?: () => void;
  onStripDragOver?: (e: React.DragEvent) => void;
  onStripDrop?: () => void;
  onStripDragEnd?: () => void;
  /** Optional Sends-on-Fader override (Mixing Station style) */
  sofOverride?: {
    level: number;
    on: boolean;
    accentHex: string;
    onChangeLevel: (val: number) => void;
    onToggleOn: () => void;
  };
  onSelect: (subTab?: StripSubSection) => void;
  onChange: (path: string, value: unknown, label?: string) => void;
}

export const ChannelStripCard: React.FC<ChannelStripCardProps> = ({
  strip,
  meter,
  meterRight,
  gr = 0,
  selected = false,
  mutedByGroup = false,
  flexible = false,
  fineMode = false,
  spillActive = false,
  onSpillDca,
  draggableStrip = false,
  isDragging = false,
  isDragOver = false,
  onStripDragStart,
  onStripDragOver,
  onStripDrop,
  onStripDragEnd,
  sofOverride,
  onSelect,
  onChange,
}) => {
  const baseCol = XR18_COLORS[strip.color] ?? XR18_COLORS[6];
  const hex = strip.customColor || baseCol.hex;
  const col = { hex, glow: `${hex}66` };
  const [editingDb, setEditingDb] = useState<string | null>(null);
  const isMaster = strip.kind === 'lr';
  const effectiveFader = sofOverride ? sofOverride.level : strip.fader;
  const effectiveOn = sofOverride ? sofOverride.on : strip.on;
  const isMuted = !effectiveOn || (!sofOverride && mutedByGroup);
  const faderAccent = sofOverride ? sofOverride.accentHex : col.hex;

  const badgeLabel =
    strip.kind === 'ch'
      ? `CH ${String(strip.index).padStart(2, '0')}`
      : strip.kind === 'aux'
        ? 'AUX 17/18'
        : strip.kind === 'fxrtn'
          ? `FX ${strip.index}`
          : strip.kind === 'bus'
            ? `BUS ${strip.index}`
            : strip.kind === 'dca'
              ? `DCA ${strip.index}`
              : 'MAIN LR';

  const panText =
    Math.abs(strip.pan - 0.5) < 0.02
      ? 'C'
      : strip.pan < 0.5
        ? `L${Math.round((0.5 - strip.pan) * 200)}`
        : `R${Math.round((strip.pan - 0.5) * 200)}`;

  return (
    <div
      onDragOver={draggableStrip ? onStripDragOver : undefined}
      onDrop={draggableStrip ? onStripDrop : undefined}
      onDragEnd={draggableStrip ? onStripDragEnd : undefined}
      className={`flex flex-col h-full rounded-lg sm:rounded-xl transition-all duration-150 ${
        isMaster
          ? 'shrink-0 w-[68px] sm:w-[106px] bg-[#13141c]'
          : flexible
            ? 'mobile-strip flex-1 min-w-[58px] lg:min-w-[86px] max-w-[230px] bg-[#10141e]'
            : 'shrink-0 w-[62px] sm:w-[86px] bg-[#10141e]'
      } border ${
        isDragOver
          ? 'border-cyan-300 ring-2 ring-cyan-400/70 shadow-[0_0_24px_rgba(34,211,238,0.35)] scale-[1.01]'
          : selected
            ? 'border-cyan-400/70 shadow-[0_0_20px_rgba(6,182,212,0.18)]'
            : isMaster
              ? 'border-red-500/30'
              : 'border-white/[0.07] hover:border-white/[0.15]'
      } ${isDragging ? 'opacity-45' : ''} p-1 sm:p-1.5 gap-1 sm:gap-1.5`}
    >
      {/* Top channel ID + Deep-Tap Hardware Sections (Gain -> Preamp, DYN -> Comp, Curve -> EQ) */}
      <div className="w-full flex flex-col gap-1">
        <button
          type="button"
          draggable={draggableStrip}
          onDragStart={
            draggableStrip
              ? (e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', strip.id);
                  onStripDragStart?.();
                }
              : undefined
          }
          onClick={() => onSelect('general')}
          className={`flex items-center justify-between text-[9px] font-mono-num hover:text-cyan-300 ${
            draggableStrip ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
          }`}
          title={draggableStrip ? tr("Clicca per Preamp · Trascina per spostare il canale") : tr("Apri Preamp & Generico")}
        >
          <span className="text-slate-400 font-semibold tracking-tight">{badgeLabel}</span>
          {strip.preamp && (
            <span className="text-slate-500 hover:text-red-300">
              {gainNormToDb(strip.preamp.gain) >= 0 ? '+' : ''}
              {Math.round(gainNormToDb(strip.preamp.gain))}dB
            </span>
          )}
        </button>

        {/* Status pills: 48V, Phase, EQ, Gate, Comp (clickable to jump straight to tab!) */}
        <div className="flex items-center gap-[3px] h-3">
          {strip.preamp?.phantom48v && (
            <button
              type="button"
              onClick={() => onSelect('general')}
              className="px-1 rounded text-[7px] font-bold bg-red-500/25 text-red-400 border border-red-500/40 cursor-pointer"
            >
              48V
            </button>
          )}
          {strip.preamp?.invert && (
            <button
              type="button"
              onClick={() => onSelect('general')}
              className="px-1 rounded text-[7px] font-bold bg-amber-500/25 text-amber-300 cursor-pointer"
            >
              Ø
            </button>
          )}
          {strip.eq && (
            <button
              type="button"
              onClick={() => onSelect('eq')}
              className={`px-1 rounded text-[7px] font-bold cursor-pointer ${
                strip.eq.on ? 'bg-cyan-500/25 text-cyan-300' : 'bg-white/5 text-slate-600'
              }`}
              title={tr("Vai a EQ + RTA")}
            >
              EQ
            </button>
          )}
          {strip.dyn && (
            <button
              type="button"
              onClick={() => onSelect('dyn')}
              className={`px-1 rounded text-[7px] font-bold cursor-pointer ${
                strip.dyn.on ? 'bg-amber-500/25 text-amber-300' : 'bg-white/5 text-slate-600'
              }`}
              title={tr("Vai a Compressore & Gate")}
            >
              DYN
            </button>
          )}
          {strip.gate?.on && (
            <button
              type="button"
              onClick={() => onSelect('dyn')}
              className="px-1 rounded text-[7px] font-bold bg-emerald-500/25 text-emerald-300 cursor-pointer"
              title={tr("Vai a Gate")}
            >
              G
            </button>
          )}
        </div>

        {/* Mini EQ Display (Deep-Tap -> EQ + RTA, or DCA SPILL trigger on DCA strips!) */}
        {strip.kind === 'dca' && onSpillDca ? (
          <button
            type="button"
            onClick={onSpillDca}
            className={`w-full h-[28px] rounded border text-[9px] font-extrabold tracking-wider cursor-pointer transition-all ${
              spillActive
                ? 'bg-cyan-500 text-slate-950 border-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.6)]'
                : 'bg-[#090e18] hover:bg-cyan-500/20 text-cyan-300 border-cyan-400/35'
            }`}
            title={tr("DCA Spill: espandi solo i canali appartenenti a questo gruppo DCA")}
          >
            {spillActive ? tr("◀ CHIUDI SPILL") : tr("SPILL CANALI ▸")}
          </button>
        ) : (
          <button type="button" onClick={() => onSelect('eq')} className="w-full cursor-pointer hidden sm:block hide-short-screen" title={tr("Apri EQ + RTA")}>
            {strip.eq ? (
              <MiniEqCurve
                bands={strip.eq.bands}
                eqOn={strip.eq.on}
                hpfOn={strip.preamp?.hpfOn}
                hpfFreq={strip.preamp?.hpfFreq}
                accentHex={col.hex}
              />
            ) : (
              <div className="w-full h-[28px] rounded bg-[#070a10]/60 border border-white/[0.04] flex items-center justify-center text-[9px] text-slate-600 font-mono-num">
                {strip.kind === 'dca' ? 'DCA GRP' : '—'}
              </div>
            )}
          </button>
        )}
      </div>

      {/* Pan Slider */}
      {strip.kind !== 'dca' && (
        <div className="hidden sm:flex hide-short-screen flex-col gap-0.5 px-0.5">
          <div className="flex items-center justify-between text-[8px] font-mono-num text-slate-500">
            <span>L</span>
            <span className={Math.abs(strip.pan - 0.5) < 0.02 ? 'text-slate-400' : 'text-cyan-300'}>
              {panText}
            </span>
            <span>R</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={strip.pan}
            onChange={(e) => onChange('pan', parseFloat(e.target.value), `${strip.name} Pan`)}
            onDoubleClick={() => onChange('pan', 0.5, tr("{name} Pan Center", { name: strip.name }))}
            className="w-full h-1.5 accent-cyan-400 bg-slate-800 rounded-lg cursor-ew-resize"
            title={tr("Pan · Doppio clic per Centro")}
          />
        </div>
      )}

      {/* MUTE & SOLO hardware buttons */}
      <div className="grid grid-cols-2 gap-0.5 sm:gap-1">
        <button
          type="button"
          onClick={() =>
            sofOverride
              ? sofOverride.onToggleOn()
              : onChange('on', !strip.on, `${strip.name} ${strip.on ? 'Mute' : 'Unmute'}`)
          }
          className={`h-5 sm:h-6 rounded text-[8px] sm:text-[9px] font-bold tracking-wider transition-all cursor-pointer border ${
            isMuted
              ? 'bg-red-600 text-white border-red-400 shadow-[0_0_12px_rgba(239,68,68,0.55)]'
              : 'bg-[#171d2b] text-slate-400 border-white/10 hover:text-white hover:bg-[#1f2738]'
          }`}
          title={sofOverride ? tr("Mute Mandata Bus/FX") : mutedByGroup ? tr("Mutato da Mute Group") : tr("Mute / On")}
        >
          <span className="sm:hidden">{!sofOverride && mutedByGroup && strip.on ? 'MG' : 'M'}</span>
          <span className="hidden sm:inline">{!sofOverride && mutedByGroup && strip.on ? 'MG' : 'MUTE'}</span>
        </button>
        <button
          type="button"
          onClick={() => onChange('solo', !strip.solo, `${strip.name} Solo`)}
          className={`h-5 sm:h-6 rounded text-[8px] sm:text-[9px] font-bold tracking-wider transition-all cursor-pointer border ${
            strip.solo
              ? 'bg-amber-400 text-slate-950 border-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.55)]'
              : 'bg-[#171d2b] text-slate-400 border-white/10 hover:text-amber-300 hover:bg-[#1f2738]'
          }`}
        >
          <span className="sm:hidden">S</span>
          <span className="hidden sm:inline">SOLO</span>
        </button>
      </div>

      {/* Fader + Live LED Meter */}
      <div className="flex-1 min-h-[150px] w-full">
        <Fader
          value={effectiveFader}
          onChange={(v) =>
            sofOverride ? sofOverride.onChangeLevel(v) : onChange('fader', v, tr("{name} Fader", { name: strip.name }))
          }
          meter={meter}
          meterRight={meterRight}
          gr={gr}
          isMaster={isMaster}
          accentHex={faderAccent}
          fineMode={fineMode}
        />
      </div>

      {/* dB Digital Readout (Click to type exact dB value, Bandimo style!) */}
      {editingDb !== null ? (
        <input
          type="text"
          autoFocus
          value={editingDb}
          onChange={(e) => setEditingDb(e.target.value)}
          onBlur={() => setEditingDb(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditingDb(null);
            if (e.key === 'Enter') {
              const raw = editingDb.trim().replace(',', '.').toLowerCase();
              const nextFader = raw === '-inf' || raw === 'inf' ? 0 : dbToFader(parseFloat(raw));
              if (!Number.isNaN(nextFader)) {
                if (sofOverride) sofOverride.onChangeLevel(nextFader);
                else onChange('fader', nextFader, tr("{name} Fader", { name: strip.name }));
              }
              setEditingDb(null);
            }
          }}
          className="w-full text-center font-mono-num text-[10px] font-bold text-cyan-300 bg-[#04060b] rounded py-0.5 border border-cyan-400 focus:outline-none"
        />
      ) : (
        <button
          type="button"
          onClick={() => {
            const cur = formatDb(effectiveFader);
            setEditingDb(cur === '-∞' ? '-inf' : cur);
          }}
          className={`text-center font-mono-num text-[10px] font-semibold rounded py-0.5 border cursor-text ${
            sofOverride
              ? 'bg-emerald-950/40 text-emerald-200 border-emerald-500/30 hover:text-white'
              : 'bg-[#070a10] text-slate-300 hover:text-cyan-300 border-white/[0.06]'
          }`}
          title={tr("Clicca per digitare il valore esatto in dB (es. -3.5, 0, -inf)")}
        >
          {formatDb(effectiveFader)} <span className="text-[8px] text-slate-500">dB</span>
        </button>
      )}

      {/* Illuminated Scribble Strip with Mixing Station style Icon (also draggable to reorder!) */}
      <button
        type="button"
        draggable={draggableStrip}
        onDragStart={
          draggableStrip
            ? (e) => {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', strip.id);
                onStripDragStart?.();
              }
            : undefined
        }
        onClick={() => onSelect()}
        className={`w-full rounded-md sm:rounded-lg px-1 sm:px-1.5 py-1 sm:py-1.5 text-center transition-all relative overflow-hidden border border-white/15 flex flex-col items-center gap-0.5 ${
          draggableStrip ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
        }`}
        style={{
          background: `linear-gradient(180deg, ${col.hex}35 0%, ${col.hex}16 100%)`,
          boxShadow: selected ? `0 0 14px ${col.glow}` : `inset 0 2px 0 ${col.hex}`,
        }}
        title={
          draggableStrip
            ? tr("Clicca per aprire EQ/Dinamica/Icona · Trascina per spostare il canale nel Mixer")
            : tr("Clicca per aprire EQ, Dinamica, Icona e Colore")
        }
      >
        {strip.icon && strip.icon !== 'none' && (
          <div style={{ color: col.hex }} className="opacity-95 drop-shadow-[0_0_4px_rgba(0,0,0,0.8)]">
            <ChannelIcon icon={strip.icon} className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
        )}
        <div className="text-[10px] sm:text-[11px] font-bold text-white truncate w-full leading-tight">
          {strip.name || badgeLabel}
        </div>
        {strip.role && strip.name && (
          <div className="hidden sm:block hide-short-screen text-[8px] text-slate-300/75 truncate w-full leading-tight">{strip.role}</div>
        )}
      </button>
    </div>
  );
};
