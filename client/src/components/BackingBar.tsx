import React, { useEffect, useRef, useState } from 'react';
import { LANGUAGES, type BackingState, type Lang, type Song } from '@aura18/shared';
import { AlertTriangle, FolderOpen, Loader2, Megaphone, Play, RefreshCw, RotateCcw, Square, WifiOff, X } from 'lucide-react';
import { formatDuration } from './SetlistPanel';
import { HoldButton } from './HoldButton';
import type { ResumeAction } from './ResumeBanner';

import { tr } from '@aura18/shared';
export type BackingView = BackingState & { receivedAt: number };

/** Playback position now, interpolated locally between server updates */
export function backingPosition(b: BackingView | null, now = Date.now()): number {
  if (!b) return 0;
  if (b.status !== 'playing') return b.positionSec;
  return Math.min(b.durationSec, b.positionSec + Math.max(0, now - b.receivedAt) / 1000);
}

/** Hold time of "Da capo" (start the song again from 0): rarer and more destructive than Play */
const HOLD_RESTART_MS = 1500;

const HOLD_MS = 1000;
/** Stop is also held (shorter): a brushed screen never cuts the song in the middle of a gig */
const HOLD_STOP_MS = 600;

/** "23.2" (bar.beat) from the position, assuming the file starts on bar 1 (as Reaper renders the regions) */
export function barBeat(posSec: number, bpm: number | undefined, timeSig: string | undefined): { bar: number; beat: number } | null {
  if (!bpm || bpm < 20 || bpm > 400) return null;
  const perBar = Math.max(1, Math.min(16, Number(/^(\d+)/.exec(timeSig ?? '')?.[1]) || 4));
  const beats = Math.floor(Math.max(0, posSec) / (60 / bpm));
  return { bar: Math.floor(beats / perBar) + 1, beat: (beats % perBar) + 1 };
}

interface BackingBarProps {
  backing: BackingView | null;
  activeSong: Song | null;
  /** Title of any song (the one playing may differ from the active one for a moment) */
  titleOf: (songId: string) => string;
  /** The song with this id (bpm, metre, duration) */
  songOf?: (songId: string) => Song | undefined;
  /** The song after this one in the setlist */
  nextSongOf?: (songId: string) => Song | null;
  /** This device may start/stop (PC, engineer, or a device allowed by the admin) */
  canControl: boolean;
  onPlay: (songId?: string, force?: boolean, restart?: boolean) => void;
  /** Resume offer pending for this song: Play resumes from the saved point (works with any server) */
  onResume?: (action: ResumeAction) => void;
  /** No link to AURA: transport disabled, clock frozen at `staleSince` and marked stale */
  offline?: boolean;
  staleSince?: number | null;
  onStop: () => void;
  onRescan: () => void;
  /** Say the last in-ear announcement again */
  onRepeat?: () => void;
  onSettings?: (s: { announceNext?: boolean; announceLang?: Lang }) => void;
  /** Slimmer version over the music stand and the teleprompter (the lyrics need the room) */
  compact?: boolean;
  /** Cancel the song cued as next (back to the setlist order) */
  onCancelCue?: () => void;
}

/**
 * Backing tracks transport for the stage (StageTraxx style): big hold-to-start Play and
 * hold-to-stop Stop, the song playing, the next one, time left, bar/beat and progress.
 */
export const BackingBar: React.FC<BackingBarProps> = ({ backing, activeSong, titleOf, songOf, nextSongOf, canControl, onPlay, onResume, offline = false, staleSince = null, onStop, onRescan, onRepeat, onSettings, compact = false, onCancelCue }) => {
  const [now, setNow] = useState(() => Date.now());
  const [hold, setHold] = useState(0); // 0..1 while holding Play/Stop
  const holdStart = useRef<number | null>(null);
  const raf = useRef<number | null>(null);
  const [showFolder, setShowFolder] = useState(false);

  const playing = backing?.status === 'playing';
  const loading = backing?.status === 'loading';
  useEffect(() => {
    if (!playing || offline) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [playing, offline]);

  const cancelHold = () => {
    holdStart.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setHold(0);
  };
  const startHold = (ms: number, action: () => void) => {
    holdStart.current = performance.now();
    const step = () => {
      if (holdStart.current === null) return;
      const p = Math.min(1, (performance.now() - holdStart.current) / ms);
      setHold(p);
      if (p >= 1) {
        cancelHold();
        action();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => cancelHold, []);
  // Play turns into Stop under the finger: never carry a hold across
  useEffect(() => cancelHold(), [playing, offline]);

  if (!backing) return null;
  const songId = playing || loading ? (backing.songId ?? activeSong?.id) : activeSong?.id;
  const song = songId ? (songOf?.(songId) ?? (activeSong?.id === songId ? activeSong : undefined)) : undefined;
  // A song chosen (held) during this one comes next, whatever the setlist order
  const cued = backing.cuedNextSongId && backing.cuedNextSongId !== songId ? (songOf?.(backing.cuedNextSongId) ?? null) : null;
  const next = cued ?? (songId ? (nextSongOf?.(songId) ?? null) : null);
  const stems = songId ? backing.library[songId] : undefined;
  const hasStems = Boolean(stems && (stems.base || stems.click || stems.cue));
  // Offline: the last position we know, not a guess that keeps running
  const pos = backingPosition(backing, offline && staleSince ? Math.min(now, staleSince) : now);
  const dur = playing ? backing.durationSec : 0;
  /** Real audio length of the prepared song (the file), better than the song's metadata */
  const preparedLen = !playing && songId && backing.songId === songId && backing.durationSec > 0 ? backing.durationSec : 0;
  const idleLen = preparedLen || song?.durationSec || 0;
  const offer = backing.resume && backing.resume.songId === songId && !playing ? backing.resume : null;
  const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const blocking = backing.warnings.length > 0 && !playing;
  const bb = playing ? barBeat(pos, song?.bpm, song?.timeSig) : null;
  const missing = stems ? (['base', 'click', 'cue'] as const).filter((r) => !stems[r]) : [];
  const error = backing.status === 'error' || (backing.supported && !backing.outputAvailable) || !backing.supported;

  const chip = offline
    ? { text: tr("Offline"), cls: 'bg-red-500/20 text-red-200 border-red-400/60', dot: 'bg-red-400' }
    : playing
    ? { text: tr("In riproduzione"), cls: 'bg-stage-go/20 text-emerald-300 border-emerald-400/50', dot: 'bg-emerald-400 animate-pulse' }
    : loading
      ? { text: tr("Caricamento…"), cls: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/40', dot: 'bg-cyan-300 animate-pulse' }
      : error
        ? { text: tr("Errore"), cls: 'bg-red-500/15 text-red-300 border-red-400/50', dot: 'bg-red-400' }
        : !hasStems
          ? { text: tr("Nessuna base"), cls: 'bg-white/5 text-slate-400 border-white/15', dot: 'bg-slate-500' }
          : blocking || missing.length
            ? { text: tr("Da controllare"), cls: 'bg-amber-500/15 text-amber-200 border-amber-400/50', dot: 'bg-amber-400' }
            : { text: tr("Pronto"), cls: 'bg-stage-go/15 text-emerald-300 border-emerald-400/40', dot: 'bg-emerald-400' };

  const detail = playing || loading || error || offline
    ? null
    : hasStems
      ? missing.length
        ? tr("manca {list}", { list: missing.join(', ') })
        : tr("base, click e cue pronti")
      : tr("nessuna base per questo brano");

  const holdKeys = (ms: number, action: () => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      startHold(ms, action);
    },
    onPointerUp: cancelHold,
    onPointerCancel: cancelHold,
    onPointerLeave: cancelHold,
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && holdStart.current === null) startHold(ms, action);
    },
    onKeyUp: cancelHold,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  const transportBtn =
    `relative ${compact ? 'h-14' : 'h-16'} min-w-[128px] sm:min-w-[156px] px-5 rounded-2xl text-white font-extrabold text-lg flex items-center justify-center gap-2.5 cursor-pointer shrink-0 overflow-hidden touch-none select-none shadow-lg transition-colors`;

  const offlineBtn = `${transportBtn} bg-stage-raised text-slate-500 shadow-none cursor-not-allowed`;
  const restartBtn = 'w-12 h-12 rounded-xl bg-[#151c2c] border border-white/10 text-slate-200 flex items-center justify-center cursor-pointer shrink-0 disabled:opacity-40';

  return (
    <div className={`shrink-0 px-2 sm:px-4 ${compact ? 'pt-2 pb-1.5' : 'pt-2.5 pb-2'} bg-stage-panel border-b border-stage-line flex flex-col gap-2 ${offline ? 'grayscale-[0.6]' : ''}`}>
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
        {canControl &&
          (offline ? (
            <button type="button" disabled aria-label={tr("Offline: comandi disattivati")} className={offlineBtn}>
              <WifiOff className="w-6 h-6" />
              <span>{tr("Offline")}</span>
            </button>
          ) : playing ? (
            <button
              type="button"
              {...holdKeys(HOLD_STOP_MS, onStop)}
              aria-label={tr("Ferma le basi: tieni premuto")}
              title={tr("Tieni premuto per fermare")}
              className={`${transportBtn} bg-stage-stop hover:bg-red-500 shadow-red-900/40`}
            >
              <span className="absolute inset-y-0 left-0 bg-white/30 pointer-events-none" style={{ width: `${hold * 100}%` }} />
              <Square className="w-6 h-6 relative" fill="currentColor" />
              <span className="relative">{hold > 0 ? tr("Tieni…") : tr("Stop")}</span>
            </button>
          ) : loading ? (
            <button type="button" disabled aria-label={tr("Caricamento…")} className={`${transportBtn} bg-cyan-800/70 cursor-wait`}>
              <Loader2 className="w-6 h-6 animate-spin" />
              <span>{tr("Carico…")}</span>
            </button>
          ) : offer && onResume ? (
            <button
              type="button"
              disabled={!backing.supported}
              {...holdKeys(HOLD_MS, () => onResume('resume'))}
              aria-label={tr("Riprendi da {time}: tieni premuto un secondo", { time: formatDuration(offer.fromSec) })}
              title={tr("Riprende da {time}, non da capo", { time: formatDuration(offer.fromSec) })}
              className={`${transportBtn} bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-900/40 disabled:bg-stage-raised disabled:text-slate-500`}
            >
              <span className="absolute inset-y-0 left-0 bg-white/40 pointer-events-none" style={{ width: `${hold * 100}%` }} />
              <RotateCcw className="w-6 h-6 relative" />
              <span className="relative leading-tight text-left">
                {hold > 0 ? tr("Tieni…") : (<>{tr("Riprendi")}<span className="block text-sm font-bold">{tr("da {time}", { time: formatDuration(offer.fromSec) })}</span></>)}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!hasStems || !backing.supported}
              {...holdKeys(HOLD_MS, () => onPlay(activeSong?.id))}
              aria-label={tr("Avvia le basi: tieni premuto un secondo")}
              title={tr("Tieni premuto un secondo per partire")}
              className={`${transportBtn} bg-emerald-600 hover:bg-emerald-500 shadow-emerald-900/40 disabled:bg-stage-raised disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed`}
            >
              <span className="absolute inset-y-0 left-0 bg-white/30 pointer-events-none" style={{ width: `${hold * 100}%` }} />
              <Play className="w-6 h-6 relative" fill="currentColor" />
              <span className="relative">{hold > 0 ? tr("Tieni…") : tr("Play")}</span>
            </button>
          ))}

        {/* Now / next */}
        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`shrink-0 inline-flex items-center gap-1.5 h-6 px-2 rounded-md border text-[11px] font-extrabold uppercase tracking-wide ${chip.cls}`}>
              <span className={`w-2 h-2 rounded-full ${chip.dot}`} aria-hidden />
              {chip.text}
            </span>
            {detail && <span className="hidden sm:inline text-xs text-stage-muted truncate">{detail}</span>}
          </div>
          <div className={`text-xl ${compact ? 'sm:text-2xl' : 'sm:text-3xl'} font-extrabold text-white leading-tight truncate`} title={songId ? titleOf(songId) : undefined}>
            {songId ? titleOf(songId) : tr("Basi")}
          </div>
          {next && (
            <div className={`${compact ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'} font-bold text-stage-next leading-tight flex items-center gap-1.5 min-w-0`} data-testid="backing-next">
              {cued ? (
                <span className="shrink-0 px-1.5 py-px rounded bg-stage-next text-black font-extrabold uppercase text-xs sm:text-sm tracking-wide">{tr("Prossimo (scelto)")}</span>
              ) : (
                <span className="shrink-0 text-stage-muted font-bold uppercase text-xs sm:text-sm tracking-wide">{tr("Prossimo")}</span>
              )}
              <span className="truncate min-w-0">
                {next.title}
                {next.key && <span className="text-amber-200/75 font-bold"> · {next.key}</span>}
              </span>
              {cued && onCancelCue && (
                <button
                  type="button"
                  onClick={onCancelCue}
                  className="shrink-0 h-8 w-8 rounded-lg border border-amber-400/50 text-amber-200 hover:bg-amber-500/15 flex items-center justify-center cursor-pointer"
                  aria-label={tr("Annulla il prossimo scelto: {title}", { title: next.title })}
                  title={tr("Torna all'ordine della scaletta")}
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Time: remaining big (as on a backing-track player), elapsed and bar.beat small */}
        <div className="order-last sm:order-none basis-full sm:basis-auto flex sm:flex-col items-end sm:items-end justify-between gap-x-4 shrink-0 font-mono-num">
          {playing ? (
            <>
              <div className="flex items-baseline gap-3 sm:order-2 text-base sm:text-lg text-slate-300">
                <span aria-label={tr("Tempo trascorso")}>{formatDuration(pos)}</span>
                <span className="text-slate-500">/ {formatDuration(dur)}</span>
                {bb && !offline && (
                  <span className={`inline-flex items-center gap-2 text-cyan-100 font-bold ${compact ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl'}`} aria-label={tr("Battuta")}>
                    <span className={`w-3.5 h-3.5 rounded-full ${bb.beat === 1 ? 'bg-cyan-300 shadow-[0_0_10px_#67e8f9]' : 'bg-cyan-700'}`} aria-hidden />
                    {bb.bar}.{bb.beat}
                  </span>
                )}
              </div>
              {offline ? (
                <div className="font-sans text-4xl sm:text-5xl font-extrabold text-slate-500 leading-none tabular-nums tracking-tight" aria-label={tr("Tempo rimanente non aggiornato")} title={tr("Ultimo dato ricevuto: la connessione è persa")}>
                  −{formatDuration(Math.max(0, dur - pos))}
                  <span className="ml-1 align-top text-xl font-extrabold text-red-400">?</span>
                </div>
              ) : (
              <div className={`font-sans text-4xl ${compact ? 'sm:text-5xl' : 'sm:text-6xl'} font-extrabold text-white leading-none tabular-nums tracking-tight`} aria-label={tr("Tempo rimanente")}>
                −{formatDuration(Math.max(0, dur - pos))}
              </div>
              )}
            </>
          ) : (
            <div
              className="ml-auto font-sans text-3xl sm:text-5xl font-extrabold text-slate-500 leading-none tabular-nums tracking-tight"
              title={preparedLen ? tr("Durata reale della base") : tr("Durata indicata nel brano")}
            >
              {idleLen ? formatDuration(idleLen) : '–:––'}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canControl && !offline && (playing || offer) && songId && (
            <HoldButton
              holdMs={HOLD_RESTART_MS}
              onConfirm={() => onPlay(songId, false, true)}
              aria-label={tr("Da capo: tieni premuto per ripartire da 0:00")}
              title={tr("Da capo: tieni premuto per ripartire da 0:00")}
              fillClassName="bg-amber-400/40"
              innerClassName="flex flex-col items-center leading-none"
              className={restartBtn}
            >
              <RotateCcw className="w-5 h-5" />
              <span className="text-[9px] font-bold mt-0.5">0:00</span>
            </HoldButton>
          )}
          {canControl && onRepeat && backing.lastAnnouncement && (
            <button
              type="button"
              onClick={onRepeat}
              aria-label={tr("Ripeti in cuffia: {lastAnnouncement}", { lastAnnouncement: backing.lastAnnouncement })}
              title={tr("Ripeti in cuffia: “{lastAnnouncement}”", { lastAnnouncement: backing.lastAnnouncement })}
              className="h-12 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Megaphone className="w-5 h-5" /> <span className="hidden lg:inline">{tr("Ripeti")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowFolder((v) => !v)}
            aria-expanded={showFolder}
            aria-label={tr("Cartella delle basi")}
            title={tr("Cartella delle basi")}
            className={`w-12 h-12 rounded-xl ${playing && !showFolder ? 'hidden sm:flex' : 'flex'} items-center justify-center cursor-pointer shrink-0 ${showFolder ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white hover:bg-white/5'}`}
          >
            <FolderOpen className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div
        className={`${compact ? 'h-4' : 'h-6'} rounded-full bg-stage-raised overflow-hidden`}
        role="progressbar"
        aria-label={tr("Avanzamento della base")}
        aria-valuemin={0}
        aria-valuemax={Math.round(dur)}
        aria-valuenow={Math.round(pos)}
      >
        <div className={`h-full rounded-full ${playing && offline ? 'bg-slate-500' : playing ? 'bg-gradient-to-r from-emerald-500 to-emerald-300' : loading ? 'bg-cyan-500/50 animate-pulse w-full' : 'bg-transparent'}`} style={playing ? { width: `${pct}%` } : undefined} />
      </div>

      {backing.supported && !backing.outputAvailable && (
        <p className="text-sm text-amber-200 flex flex-wrap items-center gap-1.5 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5" role="status">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {tr('Scheda audio del mixer non trovata: collega l’XR18 al PC con il cavo USB e installa il driver Behringer “X-AIR USB Audio Driver”.')}
          <a href="https://www.behringer.com/products/0605-AAD" target="_blank" rel="noreferrer" className="underline text-amber-100 hover:text-white">
            {tr('Pagina del driver')}
          </a>
        </p>
      )}

      {backing.status === 'error' && backing.message && (
        <p className="text-sm font-semibold text-red-200 flex items-center gap-1.5 bg-red-500/10 border border-red-400/40 rounded-lg px-2.5 py-1.5" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" /> {tr(backing.message)}
        </p>
      )}

      {blocking && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-[200px]">{backing.warnings.map((w) => tr(w)).join(' ')}</span>
          {canControl && !offline && backing.outputAvailable && hasStems && (
            <button type="button" onClick={() => onPlay(activeSong?.id, true)} className="h-10 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 font-bold cursor-pointer">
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
