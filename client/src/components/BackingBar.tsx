import React, { useEffect, useRef, useState } from 'react';
import { LANGUAGES, type BackingState, type Lang, type Song } from '@aura18/shared';
import { AlertTriangle, FolderOpen, Megaphone, Play, RefreshCw, Square } from 'lucide-react';
import { formatDuration } from './SetlistPanel';

import { tr } from '@aura18/shared';
export type BackingView = BackingState & { receivedAt: number };

/** Playback position now, interpolated locally between server updates */
export function backingPosition(b: BackingView | null, now = Date.now()): number {
  if (!b) return 0;
  if (b.status !== 'playing') return b.positionSec;
  return Math.min(b.durationSec, b.positionSec + (now - b.receivedAt) / 1000);
}

const HOLD_MS = 1000;

interface BackingBarProps {
  backing: BackingView | null;
  activeSong: Song | null;
  /** Title of any song (the one playing may differ from the active one for a moment) */
  titleOf: (songId: string) => string;
  /** This device may start/stop (PC, engineer, or a device allowed by the admin) */
  canControl: boolean;
  onPlay: (songId?: string, force?: boolean) => void;
  onStop: () => void;
  onRescan: () => void;
  /** Say the last in-ear announcement again */
  onRepeat?: () => void;
  onSettings?: (s: { announceNext?: boolean; announceLang?: Lang }) => void;
}

/**
 * Backing tracks transport for the stage: hold Play for a second to start (no accidental
 * starts), Stop is immediate. Shows progress, missing files and the safety warnings.
 */
export const BackingBar: React.FC<BackingBarProps> = ({ backing, activeSong, titleOf, canControl, onPlay, onStop, onRescan, onRepeat, onSettings }) => {
  const [now, setNow] = useState(() => Date.now());
  const [hold, setHold] = useState(0); // 0..1 while holding Play
  const holdStart = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const [showFolder, setShowFolder] = useState(false);

  const playing = backing?.status === 'playing';
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [playing]);

  const cancelHold = () => {
    holdStart.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setHold(0);
  };
  const startHold = () => {
    holdStart.current = performance.now();
    const step = () => {
      if (holdStart.current === null) return;
      const p = Math.min(1, (performance.now() - holdStart.current) / HOLD_MS);
      setHold(p);
      if (p >= 1) {
        cancelHold();
        onPlay(activeSong?.id);
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => cancelHold, []);

  if (!backing) return null;
  const songId = playing ? backing.songId : activeSong?.id;
  const stems = songId ? backing.library[songId] : undefined;
  const hasStems = Boolean(stems && (stems.base || stems.click || stems.cue));
  const pos = backingPosition(backing, now);
  const dur = playing ? backing.durationSec : 0;
  const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const blocking = backing.warnings.length > 0 && !playing;

  const missing = stems ? (['base', 'click', 'cue'] as const).filter((r) => !stems[r]) : [];

  return (
    <div className="shrink-0 px-2 sm:px-4 py-2 bg-[#0b0f17] border-b border-white/[0.07] flex flex-col gap-1.5">
      <div className="flex items-center gap-2 sm:gap-3">
        {canControl &&
          (playing ? (
            <button
              type="button"
              onClick={onStop}
              aria-label={tr("Ferma le basi")}
              className="h-12 px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-sm flex items-center gap-2 cursor-pointer shrink-0"
            >
              <Square className="w-5 h-5" fill="currentColor" /> {tr("Stop")}
            </button>
          ) : (
            <button
              type="button"
              disabled={!hasStems || !backing.supported}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                startHold();
              }}
              onPointerUp={cancelHold}
              onPointerCancel={cancelHold}
              onPointerLeave={cancelHold}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && holdStart.current === null) startHold();
              }}
              onKeyUp={cancelHold}
              aria-label={tr("Avvia le basi: tieni premuto un secondo")}
              title={tr("Tieni premuto un secondo per partire")}
              className="relative h-12 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm flex items-center gap-2 cursor-pointer shrink-0 overflow-hidden touch-none select-none disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <span className="absolute inset-y-0 left-0 bg-emerald-300/40 pointer-events-none" style={{ width: `${hold * 100}%` }} />
              <Play className="w-5 h-5 relative" fill="currentColor" />
              <span className="relative">{hold > 0 ? tr("Tieni…") : tr("Play")}</span>
            </button>
          ))}

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <span className="text-sm font-semibold text-white truncate">
              {playing ? tr("In riproduzione") : tr("Basi")}
              {songId && (
                <span className="text-slate-400 font-normal">
                  {' '}
                  · {titleOf(songId)}
                </span>
              )}
            </span>
            <span className="text-xs tabular-nums text-slate-300">
              {playing ? `${formatDuration(pos)} / ${formatDuration(dur)}` : hasStems ? `${missing.length ? `manca ${missing.join(', ')}` : tr("base, click e cue pronti")}` : tr("nessuna base per questo brano")}
            </span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-[#1c2230] overflow-hidden" aria-hidden>
            <div className={`h-full rounded-full ${playing ? 'bg-emerald-400' : 'bg-transparent'}`} style={{ width: `${pct}%` }} />
          </div>
        </div>

        {canControl && onRepeat && backing.lastAnnouncement && (
          <button
            type="button"
            onClick={onRepeat}
            aria-label={tr("Ripeti in cuffia: {lastAnnouncement}", { lastAnnouncement: backing.lastAnnouncement })}
            title={tr("Ripeti in cuffia: “{lastAnnouncement}”", { lastAnnouncement: backing.lastAnnouncement })}
            className="h-10 px-3 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Megaphone className="w-4 h-4" /> <span className="hidden sm:inline">{tr("Ripeti")}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowFolder((v) => !v)}
          aria-expanded={showFolder}
          aria-label={tr("Cartella delle basi")}
          title={tr("Cartella delle basi")}
          className="w-10 h-10 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer shrink-0"
        >
          <FolderOpen className="w-5 h-5" />
        </button>
      </div>

      {backing.supported && !backing.outputAvailable && (
        <p className="text-xs text-amber-200 flex flex-wrap items-center gap-1.5" role="status">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {tr('Scheda audio del mixer non trovata: collega l’XR18 al PC con il cavo USB e installa il driver Behringer “X-AIR USB Audio Driver”.')}
          <a href="https://www.behringer.com/products/0605-AAD" target="_blank" rel="noreferrer" className="underline text-amber-100 hover:text-white">
            {tr('Pagina del driver')}
          </a>
        </p>
      )}

      {backing.status === 'error' && backing.message && (
        <p className="text-xs text-red-300 flex items-center gap-1.5" role="alert">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {tr(backing.message)}
        </p>
      )}

      {blocking && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-[200px]">{backing.warnings.map((w) => tr(w)).join(' ')}</span>
          {canControl && backing.outputAvailable && hasStems && (
            <button type="button" onClick={() => onPlay(activeSong?.id, true)} className="h-8 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 font-bold cursor-pointer">
              {tr("Suona comunque")}
            </button>
          )}
        </div>
      )}

      {showFolder && (
        <div className="text-xs text-slate-300 bg-[#080b12] border border-white/10 rounded-lg p-2.5 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {tr("Cartella:")} <span className="font-mono-num text-slate-200 break-all">{backing.folder}</span>
            </span>
            <button type="button" onClick={onRescan} className="h-8 px-2.5 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 flex items-center gap-1 cursor-pointer">
              <RefreshCw className="w-3.5 h-3.5" /> {tr("Aggiorna")}
            </button>
          </div>
          <span className="text-slate-400">
            {tr("Nomi dei file: “Titolo - base”, “Titolo - click”, “Titolo - cue”, in WAV o MP3. Brani con basi:")} {Object.keys(backing.library).length}.
          </span>
          {canControl && onSettings && (
            <label className="flex items-center gap-2 cursor-pointer text-slate-200">
              <input
                type="checkbox"
                checked={backing.announceNext}
                onChange={(e) => onSettings({ announceNext: e.target.checked })}
                className="w-4 h-4 accent-amber-400"
              />
              {tr("A fine brano annuncia in cuffia il prossimo (titolo, tonalità, chi attacca)")}
            </label>
          )}
          {canControl && onSettings && (
            <label className="flex items-center gap-2 text-slate-200">
              {tr('Lingua della voce in cuffia')}
              <select
                value={backing.announceLang}
                onChange={(e) => onSettings({ announceLang: e.target.value as Lang })}
                className="h-8 px-2 rounded-lg bg-[#0b0f17] border border-white/15 text-xs text-white cursor-pointer"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {backing.lastAnnouncement && <span className="text-slate-400">{tr("Ultimo annuncio: “")}{backing.lastAnnouncement}”</span>}
          {backing.unmatched.length > 0 && (
            <span className="text-amber-200">
              {tr("File che non corrispondono a nessun brano (controlla il titolo):")} {backing.unmatched.join(', ')}
            </span>
          )}
          {!backing.outputAvailable && backing.supported && (
            <span className="text-red-300">{tr("La scheda audio del mixer non è collegata: controlla il cavo USB e il driver Behringer.")}</span>
          )}
        </div>
      )}
    </div>
  );
};
