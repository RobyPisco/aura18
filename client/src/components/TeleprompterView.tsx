import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ShowState, Song, StageLiveSync } from '@aura18/shared';
import {
  Play,
  Pause,
  RotateCcw,
  FlipHorizontal,
  FlipVertical,
  Maximize2,
  Minimize2,
  Timer,
  CircleDot,
  Save,
  Trash2,
  MoreHorizontal,
  Link2,
} from 'lucide-react';
import { backingPosition, type BackingView } from './BackingBar';

import { tr } from '@aura18/shared';
interface TeleprompterViewProps {
  activeSong: Song | null;
  isLeader?: boolean;
  followLeader?: boolean;
  /** The backing tracks are playing this song: the lyrics follow their position (stageSync) */
  followBacking?: boolean;
  /**
   * The backing tracks playing this song: the scroll is LOCKED to their position (interpolated
   * every frame from positionSec/measuredAt) over the real audio length, not the song's metadata.
   */
  backing?: BackingView | null;
  stageSync?: StageLiveSync | null;
  onSendStageSync?: (patch: Partial<StageLiveSync>) => void;
  onRefreshShow: (next: ShowState) => void;
}

function parseAnchorSeconds(line: string): number | null {
  const m = /\[\[(\d+):(\d{2})(?::(\d{2}))?\]\]/.exec(line);
  if (!m) return null;
  if (m[3] !== undefined) {
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatTimeSec(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}

function stripAnchorTag(line: string): string {
  return line.replace(/\[\[\d+:\d{2}(?::\d{2})?\]\]\s*/g, '');
}

/** Render Bandimo-style inline formatting: **bold**, *italic*, ((stage direction)) */
function renderPrompterLine(raw: string): React.ReactNode {
  const cleaned = stripAnchorTag(raw).replace(/\[[^\]]+\]/g, '').trim();
  if (!cleaned) return '\u00A0';

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    return (
      <span className="text-amber-400 text-[0.65em] uppercase tracking-widest font-bold">
        {cleaned.slice(1, -1)}
      </span>
    );
  }

  if (cleaned.startsWith('((') && cleaned.endsWith('))')) {
    return <span className="text-slate-500 italic text-[0.8em]">{cleaned.slice(2, -2)}</span>;
  }

  const parts = cleaned.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\(\([^)]+\)\))/g);
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return (
        <strong key={idx} className="text-cyan-300 font-extrabold">
          {p.slice(2, -2)}
        </strong>
      );
    }
    if (p.startsWith('*') && p.endsWith('*')) {
      return (
        <em key={idx} className="italic text-amber-200">
          {p.slice(1, -1)}
        </em>
      );
    }
    if (p.startsWith('((') && p.endsWith('))')) {
      return (
        <span key={idx} className="text-slate-500 text-[0.82em]">
          {p.slice(2, -2)}
        </span>
      );
    }
    return <React.Fragment key={idx}>{p}</React.Fragment>;
  });
}

export const TeleprompterView: React.FC<TeleprompterViewProps> = ({
  activeSong,
  isLeader = false,
  followLeader = false,
  followBacking = false,
  backing = null,
  stageSync = null,
  onSendStageSync,
  onRefreshShow,
}) => {
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(38); // fallback px/s when no anchors
  const [syncByDuration, setSyncByDuration] = useState(true);
  const [fontSize, setFontSize] = useState(() => (window.innerWidth >= 768 ? 44 : 32));
  /** Phone: controls behind "⋯" so the lyrics get the screen */
  const [toolsOpen, setToolsOpen] = useState(false);
  const backingRef = useRef<BackingView | null>(backing);
  backingRef.current = backing;
  const lockedToBacking = Boolean(backing && backing.status === 'playing' && backing.durationSec > 0);
  /** A finger on the lyrics pauses the lock for a moment (to look ahead), then it snaps back */
  const userScrollUntilRef = useRef(0);
  const pauseLock = () => {
    if (lockedToBacking) userScrollUntilRef.current = Date.now() + 4000;
  };
  const [mirrorX, setMirrorX] = useState(false);
  const [mirrorY, setMirrorY] = useState(false);
  const [jogOffset, setJogOffset] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Live Timing Recorder ("Registra Tempi")
  const [recordingTiming, setRecordingTiming] = useState(false);
  const [draftLines, setDraftLines] = useState<string[] | null>(null);
  const [nextAnchorLineIdx, setNextAnchorLineIdx] = useState<number>(0);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLDivElement | null>>([]);
  const elapsedRef = useRef<number>(0);

  const baseScript = activeSong?.prompterText?.trim()
    ? activeSong.prompterText
    : activeSong?.lyricsChords ??
      tr('Seleziona un brano nella scaletta per visualizzare il testo nel gobbo.');

  const lines = useMemo(
    () => (draftLines ?? baseScript.split('\n')),
    [draftLines, baseScript],
  );

  // Extract all [[mm:ss]] time anchors from lines
  const anchors = useMemo(() => {
    const out: Array<{ lineIdx: number; sec: number }> = [];
    lines.forEach((l, idx) => {
      const sec = parseAnchorSeconds(l);
      if (sec !== null) out.push({ lineIdx: idx, sec });
    });
    out.sort((a, b) => a.sec - b.sec);
    return out;
  }, [lines]);

  // Candidate non-empty lines for live tap-to-anchor recording
  const nonEmptyLineIndices = useMemo(
    () =>
      lines
        .map((l, idx) => ({ l: stripAnchorTag(l).replace(/\[[^\]]+\]/g, '').trim(), idx }))
        .filter((x) => x.l.length > 0)
        .map((x) => x.idx),
    [lines],
  );

  // Reset when song changes
  useEffect(() => {
    setPlaying(false);
    setRecordingTiming(false);
    setDraftLines(null);
    elapsedRef.current = 0;
    setElapsedSec(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [activeSong?.id]);

  // Follow Leader WebSocket synchronization (play/pause + millisecond clock lock)
  // When the backing tracks stop, the lyrics stop too
  const wasFollowingBacking = useRef(false);
  useEffect(() => {
    if (wasFollowingBacking.current && !followBacking) setPlaying(false);
    wasFollowingBacking.current = followBacking;
  }, [followBacking]);

  useEffect(() => {
    // Locked to the backing tracks: their clock wins over the leader's
    if (!(followLeader && !isLeader) || lockedToBacking || !stageSync) return;
    if (stageSync.songId && activeSong && stageSync.songId !== activeSong.id) return;
    setPlaying(stageSync.playing);
    const networkDelta = stageSync.playing ? Math.max(0, (Date.now() - stageSync.updatedAt) / 1000) : 0;
    const targetSec = stageSync.elapsedSec + networkDelta;
    if (Math.abs(elapsedRef.current - targetSec) > 0.35 || !stageSync.playing) {
      elapsedRef.current = targetSec;
      setElapsedSec(targetSec);
      if (targetSec === 0 && scrollRef.current) scrollRef.current.scrollTop = 0;
    }
  }, [followLeader, lockedToBacking, isLeader, stageSync?.playing, stageSync?.elapsedSec, stageSync?.updatedAt, activeSong?.id]);

  // Keep screen awake on stage
  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    nav.wakeLock?.request('screen').then((s) => (sentinel = s)).catch(() => {});
    return () => {
      sentinel?.release?.().catch(() => {});
    };
  }, []);

  // 60fps Engine: Time-Anchor Interpolation OR Duration Sync OR Manual Speed + Elastic Jog
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let uiSyncAcc = 0;

    const getScrollTopForLine = (lineIdx: number): number => {
      const el = scrollRef.current;
      const lineEl = lineRefs.current[lineIdx];
      if (!el || !lineEl) return 0;
      // Align target line exactly onto the 30% reading line
      return Math.max(0, lineEl.offsetTop - el.clientHeight * 0.3);
    };

    /** Scroll position for second t of a song lasting dur seconds (absolute: no drift) */
    const scrollTopAt = (t: number, dur: number): number => {
      const el = scrollRef.current;
      if (!el) return 0;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (anchors.length > 0) {
        const pts: Array<{ sec: number; y: number }> = [];
        if (anchors[0].sec > 0) pts.push({ sec: 0, y: 0 });
        for (const a of anchors) pts.push({ sec: a.sec, y: getScrollTopForLine(a.lineIdx) });
        if (dur > pts[pts.length - 1].sec) pts.push({ sec: dur, y: maxScroll });
        if (t >= pts[pts.length - 1].sec) return pts[pts.length - 1].y;
        for (let i = 0; i < pts.length - 1; i++) {
          if (t >= pts[i].sec && t <= pts[i + 1].sec) {
            const frac = (t - pts[i].sec) / Math.max(0.05, pts[i + 1].sec - pts[i].sec);
            return pts[i].y + (pts[i + 1].y - pts[i].y) * frac;
          }
        }
        return pts[0].y;
      }
      // No anchors: first lyric line on the reading line at 0:00, last one at the end of the audio
      const first = nonEmptyLineIndices[0] ?? 0;
      const lastLine = nonEmptyLineIndices[nonEmptyLineIndices.length - 1] ?? first;
      const y0 = getScrollTopForLine(first);
      const y1 = Math.max(y0, getScrollTopForLine(lastLine));
      return y0 + (y1 - y0) * Math.max(0, Math.min(1, t / dur));
    };

    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const el = scrollRef.current;
      if (!el) return;

      const b = backingRef.current;
      if (b && b.status === 'playing' && b.durationSec > 0) {
        // Locked to the backing tracks: position from the server clock, never integrated locally
        const t = backingPosition(b);
        elapsedRef.current = t;
        uiSyncAcc += dt;
        if (uiSyncAcc >= 0.12) {
          uiSyncAcc = 0;
          setElapsedSec(t);
        }
        if (recordingTiming || Date.now() < userScrollUntilRef.current) return;
        const target = scrollTopAt(t, b.durationSec);
        if (Math.abs(el.scrollTop - target) > 0.5) el.scrollTop = target;
        return;
      }

      const mult = jogOffset >= 0 ? 1 + jogOffset * 3 : Math.max(0, 1 + jogOffset);

      if (playing) {
        elapsedRef.current += dt * (recordingTiming ? 1 : mult);
        uiSyncAcc += dt;
        if (uiSyncAcc >= 0.12) {
          uiSyncAcc = 0;
          setElapsedSec(elapsedRef.current);
        }

        if (!recordingTiming) {
          if (anchors.length > 0) {
            // Exact time-anchor interpolation (Bandimo Pro style!)
            const t = elapsedRef.current;
            const pts: Array<{ sec: number; y: number }> = [];
            if (anchors[0].sec > 0) pts.push({ sec: 0, y: 0 });
            for (const a of anchors) {
              pts.push({ sec: a.sec, y: getScrollTopForLine(a.lineIdx) });
            }

            const lastPt = pts[pts.length - 1];
            if (t <= lastPt.sec) {
              let segIdx = 0;
              for (let i = 0; i < pts.length - 1; i++) {
                if (t >= pts[i].sec && t <= pts[i + 1].sec) {
                  segIdx = i;
                  break;
                }
              }
              const p1 = pts[segIdx];
              const p2 = pts[Math.min(pts.length - 1, segIdx + 1)];
              const span = Math.max(0.05, p2.sec - p1.sec);
              const frac = Math.max(0, Math.min(1, (t - p1.sec) / span));
              el.scrollTop = p1.y + (p2.y - p1.y) * frac;
            } else {
              // Continue smoothly after last anchor
              el.scrollTop += speed * mult * dt;
            }
          } else if (syncByDuration && activeSong && activeSong.durationSec > 10) {
            // Auto-pace by total song duration
            const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
            const autoSpeed = maxScroll / activeSong.durationSec;
            el.scrollTop += autoSpeed * mult * dt;
          } else {
            el.scrollTop += speed * mult * dt;
          }

          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
            setPlaying(false);
          }
        }
      } else if (Math.abs(jogOffset) > 0.05) {
        el.scrollTop += jogOffset * 260 * dt;
      }
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, jogOffset, anchors, syncByDuration, activeSong, recordingTiming, nonEmptyLineIndices]);

  const stampLineAtCurrentTime = (lineIdx: number) => {
    const tag = `[[${formatTimeSec(elapsedRef.current)}]]`;
    const curLines = [...(draftLines ?? baseScript.split('\n'))];
    if (lineIdx < 0 || lineIdx >= curLines.length) return;
    curLines[lineIdx] = `${tag} ${stripAnchorTag(curLines[lineIdx])}`;
    setDraftLines(curLines);
    // Scroll stamped line to reading line for visual confirmation
    const el = scrollRef.current;
    const lineEl = lineRefs.current[lineIdx];
    if (el && lineEl) {
      el.scrollTo({ top: Math.max(0, lineEl.offsetTop - el.clientHeight * 0.3), behavior: 'smooth' });
    }
    // Advance pointer to next non-empty line
    const pos = nonEmptyLineIndices.indexOf(lineIdx);
    if (pos >= 0 && pos < nonEmptyLineIndices.length - 1) {
      setNextAnchorLineIdx(nonEmptyLineIndices[pos + 1]);
    }
  };

  const saveRecordedAnchors = async () => {
    if (!activeSong || !draftLines) return;
    const updatedText = draftLines.join('\n');
    const payload = activeSong.prompterText?.trim()
      ? { ...activeSong, prompterText: updatedText }
      : { ...activeSong, lyricsChords: updatedText };
    const r = await fetch('/api/show/songs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
    setRecordingTiming(false);
    setDraftLines(null);
    setPlaying(false);
    setSavedNotice(tr("Ancore temporali salvate e sincronizzate su tutti i dispositivi!"));
    window.setTimeout(() => setSavedNotice(null), 2600);
  };

  const clearAllAnchors = () => {
    const cleaned = lines.map((l) => stripAnchorTag(l));
    setDraftLines(cleaned);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (recordingTiming && e.key === 'Enter') {
        e.preventDefault();
        stampLineAtCurrentTime(nextAnchorLineIdx);
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowUp') {
        setSpeed((s) => Math.min(180, s + 6));
      } else if (e.key === 'ArrowDown') {
        setSpeed((s) => Math.max(10, s - 6));
      } else if (e.key === 'Home') {
        elapsedRef.current = 0;
        setElapsedSec(0);
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
      } else if (e.key === '+' || e.key === '=') {
        setFontSize((f) => Math.min(80, f + 4));
      } else if (e.key === '-') {
        setFontSize((f) => Math.max(20, f - 4));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [recordingTiming, nextAnchorLineIdx, draftLines, baseScript, nonEmptyLineIndices]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) rootRef.current?.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  };

  const modeLabel = lockedToBacking
    ? tr("Segue la base ({time})", { time: formatTimeSec(backing!.durationSec) })
    : anchors.length > 0
      ? tr("Ancore a tempo ({n})", { n: anchors.length })
      : syncByDuration && activeSong
        ? tr("Durata brano ({time})", { time: formatTimeSec(activeSong.durationSec) })
        : tr("Velocità manuale ({speed} px/s)", { speed });

  return (
    <div
      ref={rootRef}
      onDoubleClick={toggleFullscreen}
      className="flex-1 flex flex-col min-h-0 bg-black relative select-none overflow-hidden"
    >
      {savedNotice && (
        <div className="fixed bottom-16 right-5 z-50 px-4 py-2 rounded-xl bg-emerald-950/95 border border-emerald-400/60 text-emerald-200 text-xs font-semibold shadow-2xl">
          {savedNotice}
        </div>
      )}

      {/* Top Control Bar */}
      <div className="shrink-0 px-2 sm:px-4 py-1.5 sm:py-2 bg-stage-panel border-b border-stage-line flex flex-wrap items-center justify-between gap-2 z-20">
        <div className="flex-1 sm:flex-none flex items-center gap-2.5 text-sm font-bold text-slate-200 min-w-0">
          <span className="truncate">
            {tr("Gobbo ·")} <span className="text-cyan-300">{activeSong?.title ?? tr("Nessun brano")}</span>
          </span>
          <span className={`px-2 py-0.5 rounded border text-[10px] font-mono-num shrink-0 inline-flex items-center gap-1 ${lockedToBacking ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300' : 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'}`}>
            {lockedToBacking && <Link2 className="w-3 h-3" />}
            {modeLabel}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setToolsOpen((v) => !v)}
          aria-expanded={toolsOpen}
          aria-label={tr("Altri comandi")}
          className={`sm:hidden h-10 w-10 rounded-lg border flex items-center justify-center cursor-pointer shrink-0 ${toolsOpen ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50' : 'bg-[#141a27] text-slate-300 border-white/10'}`}
        >
          <MoreHorizontal className="w-5 h-5" />
        </button>

        <div className={`${toolsOpen ? 'flex' : 'hidden'} sm:flex w-full sm:w-auto flex-wrap items-center gap-1.5`}>
          {!recordingTiming ? (
            <button
              type="button"
              onClick={() => {
                setRecordingTiming(true);
                setDraftLines(baseScript.split('\n'));
                setNextAnchorLineIdx(nonEmptyLineIndices[0] ?? 0);
                elapsedRef.current = 0;
                setElapsedSec(0);
                setPlaying(true);
                if (scrollRef.current) scrollRef.current.scrollTop = 0;
              }}
              className="px-2.5 h-10 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-400/50 text-red-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              title={tr("Avvia il brano e premi Invio o clicca una riga per inserire le ancore [[mm:ss]] automaticamente")}
            >
              <CircleDot className="w-3.5 h-3.5 text-red-400" />
              {tr("Registra Tempi")}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => stampLineAtCurrentTime(nextAnchorLineIdx)}
                className="px-3 h-10 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1 cursor-pointer animate-pulse"
              >
                {tr("Segna Riga (")}{formatTimeSec(elapsedSec)}{tr(") [Invio]")}
              </button>
              <button
                type="button"
                onClick={clearAllAnchors}
                className="px-2 h-10 rounded-lg bg-[#151c2c] text-slate-300 hover:text-red-400 border border-white/10 text-xs cursor-pointer"
                title={tr("Rimuovi tutte le ancore")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={saveRecordedAnchors}
                className="px-3 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" /> {tr("Salva Tempi")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecordingTiming(false);
                  setDraftLines(null);
                  setPlaying(false);
                }}
                className="px-2.5 h-10 rounded-lg bg-[#151c2c] text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                {tr("Annulla")}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setMirrorX((v) => !v)}
            className={`px-2 h-10 rounded-lg text-xs font-semibold border flex items-center gap-1 cursor-pointer ${
              mirrorX ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50' : 'bg-[#141a27] text-slate-400 border-white/10'
            }`}
            title={tr("Specchia Sinistra/Destra (per vetro teleprompter)")}
          >
            <FlipHorizontal className="w-3.5 h-3.5" /> L/R
          </button>
          <button
            type="button"
            onClick={() => setMirrorY((v) => !v)}
            className={`px-2 h-10 rounded-lg text-xs font-semibold border flex items-center gap-1 cursor-pointer ${
              mirrorY ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50' : 'bg-[#141a27] text-slate-400 border-white/10'
            }`}
            title={tr("Specchia Alto/Basso")}
          >
            <FlipVertical className="w-3.5 h-3.5" /> U/D
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="h-10 px-2.5 rounded-lg bg-[#141a27] text-slate-300 border border-white/10 cursor-pointer"
            title={tr("Doppio clic o pulsante per Schermo intero")}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main Reading Viewport with 1/3 Reading Line + Fade Masks */}
      <div className="flex-1 relative min-h-0 flex">
        <div
          className={`pointer-events-none absolute left-0 right-0 ${lockedToBacking ? '' : 'sm:right-12'} z-10 border-y border-cyan-400/35 bg-cyan-400/[0.04] h-16 flex items-center`}
          style={{ top: '30%' }}
        >
          <div className="w-2.5 h-2.5 rounded-full bg-cyan-400 ml-2 shadow-[0_0_10px_#22d3ee]" />
        </div>

        <div className={`pointer-events-none absolute top-0 left-0 right-0 ${lockedToBacking ? '' : 'sm:right-12'} h-16 sm:h-24 bg-gradient-to-b from-black to-transparent z-10`} />
        <div className={`pointer-events-none absolute bottom-0 left-0 right-0 ${lockedToBacking ? '' : 'sm:right-12'} h-16 sm:h-28 bg-gradient-to-t from-black to-transparent z-10`} />

        {/* Scrolling Script */}
        <div
          ref={scrollRef}
          onWheel={pauseLock}
          onTouchMove={pauseLock}
          className="flex-1 overflow-y-auto px-3 sm:px-14"
          style={{ transform: `scale(${mirrorX ? -1 : 1}, ${mirrorY ? -1 : 1})` }}
        >
          <div
            className="max-w-4xl mx-auto text-center text-white font-semibold leading-[1.55] pt-[30vh] pb-[65vh]"
            style={{ fontSize: `${fontSize}px` }}
          >
            {lines.map((line, i) => {
              const anchorSec = parseAnchorSeconds(line);
              const isNextTarget = recordingTiming && i === nextAnchorLineIdx;
              return (
                <div
                  key={i}
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  onClick={() => {
                    if (recordingTiming) stampLineAtCurrentTime(i);
                  }}
                  className={`my-2 relative rounded-xl px-3 transition-colors ${
                    recordingTiming ? 'cursor-pointer hover:bg-white/10' : ''
                  } ${isNextTarget ? 'ring-2 ring-amber-400/70 bg-amber-400/10' : ''}`}
                >
                  {anchorSec !== null && (
                    <span className="inline-block align-middle mr-2 px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 font-mono-num text-[11px]">
                      {formatTimeSec(anchorSec)}
                    </span>
                  )}
                  {renderPrompterLine(line)}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Elastic Jog Speed Bar */}
        <div className={`${toolsOpen && !lockedToBacking ? 'flex' : 'hidden'} ${lockedToBacking ? '' : 'sm:flex'} w-12 shrink-0 bg-[#070a10] border-l border-white/10 flex-col items-center justify-center py-6 gap-2 z-20`}>
          <span className="text-[9px] font-mono-num text-cyan-400">4×</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.02}
            value={jogOffset}
            onChange={(e) => setJogOffset(parseFloat(e.target.value))}
            onPointerUp={() => setJogOffset(0)}
            onTouchEnd={() => setJogOffset(0)}
            className="h-44 accent-cyan-400 cursor-ns-resize"
            style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
            title={tr("Regolatore elastico: trascina su per accelerare, giù per frenare")}
          />
          <span className="text-[9px] font-mono-num text-slate-500">0×</span>
        </div>
      </div>

      {/* Bottom Transport Controls */}
      <div className="shrink-0 px-2 sm:px-4 py-1.5 sm:py-2 bg-stage-panel border-t border-stage-line flex flex-wrap items-center justify-between gap-2 sm:gap-3 z-20">
        <div className="flex flex-nowrap items-center gap-2 min-w-0">
          {lockedToBacking ? (
            <div className="h-12 px-3 sm:px-4 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-sm font-bold flex items-center gap-2 whitespace-nowrap" role="status">
              <Link2 className="w-5 h-5 shrink-0" />
              {tr("Agganciato alla base")}
            </div>
          ) : (<>
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              elapsedRef.current = 0;
              setElapsedSec(0);
              if (scrollRef.current) scrollRef.current.scrollTop = 0;
              if (isLeader && onSendStageSync) {
                onSendStageSync({ songId: activeSong?.id ?? null, playing: false, elapsedSec: 0, scrollRatio: 0 });
              }
            }}
            aria-label={tr("Da capo")}
            className="h-12 px-3.5 rounded-xl bg-stage-raised border border-stage-line text-slate-200 hover:text-white text-sm font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-5 h-5" /> <span className="hidden sm:inline">{tr("Da capo")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const nextPlay = !playing;
              setPlaying(nextPlay);
              if (isLeader && onSendStageSync) {
                onSendStageSync({
                  songId: activeSong?.id ?? null,
                  playing: nextPlay,
                  elapsedSec: elapsedRef.current,
                });
              }
            }}
            className={`h-12 sm:min-w-[140px] justify-center px-4 sm:px-5 whitespace-nowrap rounded-xl text-sm font-extrabold flex items-center gap-2 cursor-pointer ${
              playing ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {playing ? <Pause className="w-5 h-5" fill="currentColor" /> : <Play className="w-5 h-5" fill="currentColor" />}
            {playing ? tr("Pausa (Spazio)") : tr("Avvia (Spazio)")}
          </button>
          </>)}
          <div className="px-3 h-12 rounded-xl bg-stage-bg border border-stage-line flex items-center gap-1.5 whitespace-nowrap font-mono-num text-base sm:text-lg font-bold text-cyan-300">
            <Timer className="w-4 h-4" />
            <span>{formatTimeSec(elapsedSec)}</span>
            {lockedToBacking ? (
              <span className="text-slate-500">/ {formatTimeSec(backing!.durationSec)}</span>
            ) : activeSong ? (
              <span className="text-slate-500">/ {formatTimeSec(activeSong.durationSec)}</span>
            ) : null}
          </div>
        </div>

        <div className={`${toolsOpen ? 'flex' : 'hidden'} sm:flex flex-wrap items-center gap-2 text-xs`}>
          {anchors.length === 0 && !lockedToBacking && (
            <button
              type="button"
              onClick={() => setSyncByDuration((v) => !v)}
              className={`h-12 px-2.5 sm:px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                syncByDuration
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                  : 'bg-[#141a27] text-slate-400 border-white/10'
              }`}
            >
              {tr("Auto-Durata:")} {syncByDuration ? 'ON' : 'OFF'}
            </button>
          )}

          {!lockedToBacking && <div className="flex items-center gap-1 bg-stage-bg px-1.5 sm:px-2 h-12 rounded-xl border border-stage-line">
            <span className="text-slate-400 text-[11px]">{tr("Vel")}</span>
            <button
              type="button"
              onClick={() => setSpeed((s) => Math.max(10, s - 6))}
              className="w-9 h-9 rounded-lg bg-[#151c2c] text-white font-bold cursor-pointer"
            >
              −
            </button>
            <span className="w-8 text-center font-mono-num text-cyan-300 font-bold">{speed}</span>
            <button
              type="button"
              onClick={() => setSpeed((s) => Math.min(180, s + 6))}
              className="w-9 h-9 rounded-lg bg-[#151c2c] text-white font-bold cursor-pointer"
            >
              +
            </button>
          </div>}

          <div className="flex items-center gap-1 bg-stage-bg px-1.5 sm:px-2 h-12 rounded-xl border border-stage-line">
            <button
              type="button"
              onClick={() => setFontSize((f) => Math.max(20, f - 4))}
              className="w-9 sm:w-10 h-9 rounded-lg bg-[#151c2c] text-white font-bold cursor-pointer"
            >
              A-
            </button>
            <button
              type="button"
              onClick={() => setFontSize((f) => Math.min(80, f + 4))}
              className="w-9 sm:w-10 h-9 rounded-lg bg-[#151c2c] text-white font-bold cursor-pointer"
            >
              A+
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
