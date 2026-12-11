import { PdfPages } from './PdfPages';
import { HoldButton } from './HoldButton';
import React, { useEffect, useRef, useState } from 'react';
import {
  type AnnotationStroke,
  type Setlist,
  type ShowState,
  type Song,
  type StageLiveSync,
  parseChordProLine,
  transposeChord, tr } from '@aura18/shared';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pencil,
  Highlighter,
  Eraser,
  Undo2,
  Trash2,
  Moon,
  Sun,
  Footprints,
  ListMusic,
  X,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
} from 'lucide-react';
import { backingPosition, type BackingView } from './BackingBar';

interface PedalMap {
  nextSong: string;
  prevSong: string;
  scrollDown: string;
  scrollUp: string;
}

const DEFAULT_PEDAL_MAP: PedalMap = {
  nextSong: 'ArrowRight',
  prevSong: 'ArrowLeft',
  scrollDown: 'PageDown',
  scrollUp: 'PageUp',
};

const ROLES: Array<{ id: string; label: string; defaultTranspose: number }> = [
  { id: 'default', label: tr("Predefinito (C)"), defaultTranspose: 0 },
  { id: 'vox', label: tr("Voce"), defaultTranspose: 0 },
  { id: 'guitar', label: tr("Chitarra"), defaultTranspose: 0 },
  { id: 'keys', label: tr("Tastiera / Piano"), defaultTranspose: 0 },
  { id: 'bass', label: tr("Basso"), defaultTranspose: 0 },
  { id: 'sax_eb', label: tr("Sax Contralto (Mib +3)"), defaultTranspose: 3 },
  { id: 'trumpet_bb', label: tr("Tromba / Sax Ten. (Sib +2)"), defaultTranspose: 2 },
];

const INK_COLORS = [
  { name: tr("Rosso"), hex: '#ef4444' },
  { name: tr("Giallo"), hex: '#facc15' },
  { name: tr("Blu"), hex: '#38bdf8' },
  { name: tr("Verde"), hex: '#4ade80' },
];

/** Hold time to change song from the stand while the backing tracks play it */
const SONG_CHANGE_HOLD_MS = 700;

interface MusicStandViewProps {
  show: ShowState;
  activeSetlist: Setlist | null;
  setlistSongs: Song[];
  activeSong: Song;
  prevSong: Song | null;
  nextSong: Song | null;
  isLeader?: boolean;
  followLeader?: boolean;
  bpmFlash?: boolean;
  stageSync?: StageLiveSync | null;
  /** The backing tracks playing THIS song: the page follows their position (real audio length) */
  backing?: BackingView | null;
  /** Backing tracks playing (any song): changing song needs a hold */
  songLocked?: boolean;
  onSendStageSync?: (patch: Partial<StageLiveSync>) => void;
  /** held = changed with a deliberate hold */
  onActivateSong: (song: Song, held?: boolean) => void;
  onRefreshShow: (next: ShowState) => void;
}

export const MusicStandView: React.FC<MusicStandViewProps> = ({
  activeSetlist,
  setlistSongs,
  activeSong,
  prevSong,
  nextSong,
  isLeader = false,
  followLeader = false,
  bpmFlash = false,
  stageSync = null,
  backing = null,
  songLocked = false,
  onSendStageSync,
  onActivateSong,
  onRefreshShow,
}) => {
  const [roleId, setRoleId] = useState<string>(() => localStorage.getItem('aura18.standRole') ?? 'default');
  const [transpose, setTranspose] = useState<number>(0);
  /** Readable from 1-2 m: 32 px lyrics (25 px chords) on a tablet, 24 px on a phone; remembered per device */
  const [fontSize, setFontSizeState] = useState<number>(() => {
    const saved = Number(localStorage.getItem('aura18.standFont'));
    if (saved >= 13 && saved <= 64) return saved;
    return window.innerWidth >= 768 ? 32 : 24;
  });
  const setFontSize = (fn: (f: number) => number) =>
    setFontSizeState((f) => {
      const v = fn(f);
      localStorage.setItem('aura18.standFont', String(v));
      return v;
    });
  /** Phone: the controls live behind "⋯" so the music gets the screen */
  const [toolsOpen, setToolsOpen] = useState<boolean>(false);
  const [darkStage, setDarkStage] = useState<boolean>(true);
  const [compact, setCompact] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [setlistPopupOpen, setSetlistPopupOpen] = useState<boolean>(false);
  const [pedalModalOpen, setPedalModalOpen] = useState<boolean>(false);
  const [learningAction, setLearningAction] = useState<keyof PedalMap | null>(null);
  const [pedalMap, setPedalMap] = useState<PedalMap>(() => {
    try {
      const raw = localStorage.getItem('aura18.pedalMap.v1');
      return raw ? { ...DEFAULT_PEDAL_MAP, ...(JSON.parse(raw) as Partial<PedalMap>) } : DEFAULT_PEDAL_MAP;
    } catch {
      return DEFAULT_PEDAL_MAP;
    }
  });

  // Annotations state (synced with server)
  const [drawMode, setDrawMode] = useState<boolean>(false);
  const [tool, setTool] = useState<'pen' | 'highlighter' | 'eraser'>('pen');
  const [inkColor, setInkColor] = useState<string>('#facc15');
  const [thick, setThick] = useState<boolean>(false);
  const [strokes, setStrokes] = useState<AnnotationStroke[]>(activeSong.annotations ?? []);
  const [beatPulse, setBeatPulse] = useState<{ beat: number; on: boolean }>({ beat: 1, on: false });
  const lastScrollSentRef = useRef<number>(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const sheetBoxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef<AnnotationStroke | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Sync strokes when song changes or server broadcasts updated annotations
  useEffect(() => {
    setStrokes(activeSong.annotations ?? []);
  }, [activeSong.id, activeSong.annotations]);

  // Visual silent BPM Flash pulse synchronized to activeSong.bpm
  useEffect(() => {
    if (!bpmFlash || !activeSong.bpm || activeSong.bpm < 30) {
      setBeatPulse({ beat: 1, on: false });
      return;
    }
    const beatsPerBar = parseInt(activeSong.timeSig?.split('/')[0] ?? '4', 10) || 4;
    const intervalMs = 60000 / activeSong.bpm;
    let curBeat = 0;
    let offTimer: number | null = null;
    const id = window.setInterval(() => {
      curBeat = (curBeat % beatsPerBar) + 1;
      setBeatPulse({ beat: curBeat, on: true });
      offTimer = window.setTimeout(() => {
        setBeatPulse((prev) => ({ ...prev, on: false }));
      }, Math.min(130, intervalMs * 0.32));
    }, intervalMs);
    return () => {
      clearInterval(id);
      if (offTimer) clearTimeout(offTimer);
    };
  }, [bpmFlash, activeSong.bpm, activeSong.timeSig]);

  // Follow Leader live scroll ratio via WebSocket
  useEffect(() => {
    if (!followLeader || isLeader || !stageSync) return;
    if (stageSync.songId && stageSync.songId !== activeSong.id) return;
    const el = scrollAreaRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const targetTop = stageSync.scrollRatio * maxScroll;
    if (Math.abs(el.scrollTop - targetTop) > 18) {
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [followLeader, isLeader, stageSync?.scrollRatio, stageSync?.updatedAt, activeSong.id]);

  // Follow the backing tracks: the page is locked to their position (interpolated every frame,
  // over the real audio length). A finger on the page pauses following for a few seconds (look ahead).
  const backingRef = useRef<BackingView | null>(backing);
  backingRef.current = backing;
  const userScrollUntilRef = useRef(0);
  const following = Boolean(backing && backing.status === 'playing' && backing.durationSec > 0);
  useEffect(() => {
    if (!following) return;
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const b = backingRef.current;
      const el = scrollAreaRef.current;
      if (!b || !el || b.durationSec <= 0 || Date.now() < userScrollUntilRef.current) return;
      const ratio = Math.max(0, Math.min(1, backingPosition(b) / b.durationSec));
      const targetTop = ratio * Math.max(0, el.scrollHeight - el.clientHeight);
      if (Math.abs(el.scrollTop - targetTop) > 0.5) el.scrollTop = targetTop;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [following]);
  const pauseFollow = () => {
    if (following) userScrollUntilRef.current = Date.now() + 4000;
  };

  // Apply role default transposition when switching role
  useEffect(() => {
    localStorage.setItem('aura18.standRole', roleId);
    const found = ROLES.find((r) => r.id === roleId);
    if (found) setTranspose(found.defaultTranspose);
  }, [roleId]);

  // Screen Wake Lock so iPad/tablet never sleeps on stage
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

  // Track Fullscreen state
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      rootRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  // Persist annotations to server (syncs to all band devices via WS)
  const persistStrokes = async (next: AnnotationStroke[]) => {
    setStrokes(next);
    try {
      const r = await fetch(`/api/show/songs/${activeSong.id}/annotations`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotations: next }),
      });
      const d = await r.json();
      if (d.show) onRefreshShow(d.show);
    } catch {
      // ignore offline error
    }
  };

  // Pedal / Keyboard listener (+ Pedal Learn + Ctrl+Z Undo annotation)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (learningAction) {
        e.preventDefault();
        const nextMap = { ...pedalMap, [learningAction]: e.key };
        setPedalMap(nextMap);
        localStorage.setItem('aura18.pedalMap.v1', JSON.stringify(nextMap));
        setLearningAction(null);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && strokes.length > 0) {
        e.preventDefault();
        persistStrokes(strokes.slice(0, -1));
        return;
      }

      if (e.repeat) return; // Held pedal fires only once (Bandimo behavior)

      if (e.key === pedalMap.nextSong) {
        if (nextSong) onActivateSong(nextSong);
      } else if (e.key === pedalMap.prevSong) {
        if (prevSong) onActivateSong(prevSong);
      } else if (e.key === pedalMap.scrollDown || e.key === ' ') {
        e.preventDefault();
        const el = scrollAreaRef.current;
        if (el) {
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 20 && nextSong) {
            onActivateSong(nextSong);
          } else {
            el.scrollBy({ top: el.clientHeight * 0.72, behavior: 'smooth' });
          }
        }
      } else if (e.key === pedalMap.scrollUp) {
        e.preventDefault();
        const el = scrollAreaRef.current;
        if (el) {
          if (el.scrollTop <= 10 && prevSong) {
            onActivateSong(prevSong);
          } else {
            el.scrollBy({ top: -el.clientHeight * 0.72, behavior: 'smooth' });
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [learningAction, pedalMap, nextSong, prevSong, strokes, activeSong.id]);

  // Render vector annotations onto Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const box = sheetBoxRef.current;
    if (!canvas || !box) return;

    const redraw = () => {
      const rect = box.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(1, Math.floor(rect.width));
      const H = Math.max(1, Math.floor(rect.height));
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, W, H);

      const drawStroke = (st: AnnotationStroke) => {
        if (st.points.length < 2) return;
        ctx.save();
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = st.color;
        ctx.lineWidth = st.width;
        ctx.globalAlpha = st.tool === 'highlighter' ? 0.34 : 0.92;
        st.points.forEach((pt, idx) => {
          const x = pt.x * W;
          const y = pt.y * H;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      };

      strokes.forEach(drawStroke);
      if (drawingRef.current) drawStroke(drawingRef.current);
      ctx.restore();
    };

    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(box);
    return () => ro.disconnect();
  }, [strokes, fontSize, activeSong.id]);

  const toNorm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Allow Apple Pencil / Stylus anytime, or touch/mouse when drawMode is ON
    const isPen = e.pointerType === 'pen';
    if (!drawMode && !isPen) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNorm(e);

    if (tool === 'eraser') {
      const remaining = strokes.filter(
        (st) => !st.points.some((p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 0.03),
      );
      if (remaining.length !== strokes.length) persistStrokes(remaining);
      return;
    }

    drawingRef.current = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: inkColor,
      width: tool === 'highlighter' ? (thick ? 22 : 14) : thick ? 5 : 2.5,
      points: [pt],
    };
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = drawingRef.current;
    if (!cur) return;
    const pt = toNorm(e);
    cur.points.push(pt);
    // Quick live redraw
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.width / dpr;
    const H = canvas.height / dpr;
    const prev = cur.points[cur.points.length - 2];
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.beginPath();
    ctx.lineCap = 'round';
    ctx.strokeStyle = cur.color;
    ctx.lineWidth = cur.width;
    ctx.globalAlpha = cur.tool === 'highlighter' ? 0.34 : 0.92;
    ctx.moveTo(prev.x * W, prev.y * H);
    ctx.lineTo(pt.x * W, pt.y * H);
    ctx.stroke();
    ctx.restore();
  };

  const onCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = drawingRef.current;
    if (!cur) return;
    drawingRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (cur.points.length < 2) return;

    // Straighten nearly-horizontal highlighter strokes (just like Bandimo!)
    if (cur.tool === 'highlighter') {
      const ys = cur.points.map((p) => p.y);
      const spreadY = Math.max(...ys) - Math.min(...ys);
      const spreadX = Math.abs(cur.points[cur.points.length - 1].x - cur.points[0].x);
      if (spreadX > 0.04 && spreadY < 0.03) {
        const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;
        cur.points = [
          { x: cur.points[0].x, y: avgY },
          { x: cur.points[cur.points.length - 1].x, y: avgY },
        ];
      }
    }

    persistStrokes([...strokes, cur]);
  };

  const songPosition =
    setlistSongs.findIndex((s) => s.id === activeSong.id) + 1;

  return (
    <div
      ref={rootRef}
      className="flex-1 flex flex-col min-h-0 bg-[#05070c] relative select-none"
      onTouchStart={(e) => {
        if (drawMode || e.touches.length !== 1) return;
        touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        if (drawMode || !touchStartRef.current || e.changedTouches.length !== 1) return;
        // While the backing tracks play this song a stray swipe must not change the song
        if (songLocked) {
          touchStartRef.current = null;
          return;
        }
        const dx = e.changedTouches[0].clientX - touchStartRef.current.x;
        const dy = e.changedTouches[0].clientY - touchStartRef.current.y;
        touchStartRef.current = null;
        if (Math.abs(dx) > 75 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          if (dx < 0 && nextSong) onActivateSong(nextSong);
          if (dx > 0 && prevSong) onActivateSong(prevSong);
        }
      }}
    >
      {/* Compact vs Full Stage Header */}
      {compact ? (
        <div className="shrink-0 px-3 py-1.5 bg-[#0b0f18] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSetlistPopupOpen(true)}
              className="text-sm font-bold text-amber-300 hover:underline truncate cursor-pointer"
              title={tr("Clicca per aprire la scaletta")}
            >
              {activeSong.title}
            </button>
            <span className="text-[11px] font-mono-num text-cyan-300 shrink-0">
              {transposeChord(activeSong.key, transpose)}
              {activeSong.startNote ? ` (${transposeChord(activeSong.startNote, transpose)})` : ''} · {activeSong.bpm} BPM
            </span>
            {activeSong.whoStarts && (
              <span className="text-[11px] text-slate-400 hidden sm:inline truncate">
                {tr("Inizia:")} <strong className="text-slate-200">{activeSong.whoStarts}</strong>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {nextSong && (
              <span className="text-xs text-amber-300/90 hidden md:inline">
                → {nextSong.title}
              </span>
            )}
            <button
              type="button"
              onClick={() => setCompact(false)}
              className="h-10 px-3 rounded-lg bg-[#151c2c] text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" /> {tr("Espandi")}
            </button>
          </div>
        </div>
      ) : (
        <div className="shrink-0 px-3 sm:px-4 py-2 sm:py-3 bg-[#0c1019] border-b border-white/10 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Clickable Title opens quick Setlist selector */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setSetlistPopupOpen(true)}
                className="text-left group cursor-pointer min-w-0"
                title={tr("Clicca sul titolo per cambiare brano dalla scaletta")}
              >
                <div className="flex items-center gap-2">
                  <span className="text-xl font-bold text-white group-hover:text-cyan-300 transition-colors truncate">
                    {activeSong.title}
                  </span>
                  <ListMusic className="w-4 h-4 text-cyan-400 shrink-0" />
                </div>
                <div className="text-xs text-slate-400">
                  {activeSong.artist}
                  {songPosition > 0 && tr(" · Brano {songPosition} di {length}", { songPosition, length: setlistSongs.length })}
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setToolsOpen((v) => !v)}
              aria-expanded={toolsOpen}
              aria-label={tr("Altri comandi")}
              className={`sm:hidden h-11 w-11 rounded-lg border flex items-center justify-center cursor-pointer ${toolsOpen ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50' : 'bg-[#141a27] text-slate-300 border-white/10'}`}
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>

            {/* Right Controls: Role, Transpose, Zoom, Dark, Draw, Pedal, Compact, Fullscreen */}
            <div className={`${toolsOpen ? 'flex' : 'hidden'} sm:flex w-full sm:w-auto flex-wrap items-center gap-1.5`}>
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="h-10 px-2 rounded-lg bg-[#070a10] border border-white/15 text-xs text-slate-200"
                title={tr("Ruolo strumento su questo dispositivo")}
              >
                {ROLES.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 bg-[#070a10] px-1.5 h-10 rounded-lg border border-white/10 text-xs">
                <span className="text-[10px] text-slate-400">{tr("Trasp")}</span>
                <button
                  type="button"
                  onClick={() => setTranspose((t) => t - 1)}
                  className="w-8 h-8 rounded-md bg-[#151c2c] text-white font-bold cursor-pointer"
                >
                  −
                </button>
                <span className="w-6 text-center font-mono-num text-cyan-300 font-bold">
                  {transpose > 0 ? `+${transpose}` : transpose}
                </span>
                <button
                  type="button"
                  onClick={() => setTranspose((t) => t + 1)}
                  className="w-8 h-8 rounded-md bg-[#151c2c] text-white font-bold cursor-pointer"
                >
                  +
                </button>
              </div>

              <div className="flex items-center gap-1 bg-[#070a10] px-1.5 h-10 rounded-lg border border-white/10 text-xs">
                <button
                  type="button"
                  onClick={() => setFontSize((f) => Math.max(13, f - 2))}
                  className="w-8 h-8 rounded-md bg-[#151c2c] text-white font-bold cursor-pointer"
                >
                  A-
                </button>
                <button
                  type="button"
                  onClick={() => setFontSize((f) => Math.min(64, f + 2))}
                  className="w-8 h-8 rounded-md bg-[#151c2c] text-white font-bold cursor-pointer"
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                onClick={() => setDarkStage((v) => !v)}
                className={`h-10 px-2.5 rounded-lg text-xs font-semibold border flex items-center gap-1 cursor-pointer ${
                  darkStage
                    ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                    : 'bg-white text-slate-900 border-white'
                }`}
                title={tr("Tema scuro da palco (anche per i PDF)")}
              >
                {darkStage ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                {tr("Scuro")}
              </button>

              <button
                type="button"
                onClick={() => setDrawMode((v) => !v)}
                className={`h-10 px-2.5 rounded-lg text-xs font-bold border flex items-center gap-1 cursor-pointer ${
                  drawMode
                    ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                    : 'bg-[#141a27] text-slate-300 border-white/10 hover:text-white'
                }`}
                title={tr("Note scritte a mano & Evidenziatore sincronizzati")}
              >
                <Pencil className="w-3.5 h-3.5" />
                {tr("Note")}
              </button>

              <button
                type="button"
                onClick={() => setPedalModalOpen(true)}
                className="h-10 px-2.5 rounded-lg bg-[#141a27] hover:bg-[#1e273d] border border-white/10 text-slate-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                title={tr("Configura pedale Bluetooth (AirTurn, PageFlip...)")}
              >
                <Footprints className="w-3.5 h-3.5 text-cyan-400" />
                {tr("Pedale")}
              </button>

              <button
                type="button"
                onClick={() => setCompact(true)}
                className="h-10 px-2 rounded-lg bg-[#141a27] hover:bg-[#1e273d] border border-white/10 text-slate-300 cursor-pointer"
                title={tr("Comprimi barra per massimo spazio spartito")}
              >
                <ChevronUp className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                className="h-10 px-2 rounded-lg bg-[#141a27] hover:bg-[#1e273d] border border-white/10 text-slate-300 cursor-pointer"
                title={tr("Schermo intero")}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Song Cue Metadata Strip (Bandimo style) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#070a11] px-3 py-1.5 rounded-xl border border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                <span className="text-slate-500">{tr("Tonalità:")}</span>{' '}
                <strong className="font-mono-num text-cyan-300">{transposeChord(activeSong.key, transpose)}</strong>
              </span>
              {activeSong.startNote && (
                <span>
                  <span className="text-slate-500">{tr("Nota iniziale:")}</span>{' '}
                  <strong className="font-mono-num text-emerald-300">
                    {transposeChord(activeSong.startNote, transpose)}
                  </strong>
                </span>
              )}
              {activeSong.whoStarts && (
                <span>
                  <span className="text-slate-500">{tr("Inizia:")}</span>{' '}
                  <strong className="text-white">{activeSong.whoStarts}</strong>
                </span>
              )}
              {activeSong.countIn && (
                <span>
                  <span className="text-slate-500">{tr("Conteggio:")}</span>{' '}
                  <strong className="text-amber-300">{activeSong.countIn}</strong>
                </span>
              )}
              <span className="font-mono-num text-slate-300">
                {activeSong.timeSig} · {activeSong.bpm} BPM
              </span>
            </div>

            {nextSong && (
              <div className="hidden sm:block text-amber-300 font-semibold">
                {tr("A seguire:")} {nextSong.title} <span className="text-slate-400 font-normal">({nextSong.key})</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Silent Visual BPM Flash Bar */}
      {bpmFlash && (
        <div
          className="h-1.5 shrink-0 w-full transition-opacity duration-75"
          style={{
            opacity: beatPulse.on ? 1 : 0.14,
            backgroundColor: beatPulse.beat === 1 ? '#f59e0b' : '#22d3ee',
            boxShadow: beatPulse.on
              ? `0 0 18px ${beatPulse.beat === 1 ? '#f59e0b' : '#22d3ee'}`
              : 'none',
          }}
        />
      )}

      {/* Main Sheet + Synchronized Annotation Canvas Overlay */}
      <div
        ref={scrollAreaRef}
        onWheel={pauseFollow}
        onTouchMove={pauseFollow}
        onScroll={(e) => {
          if (!isLeader || !onSendStageSync) return;
          const now = Date.now();
          if (now - lastScrollSentRef.current < 180) return;
          lastScrollSentRef.current = now;
          const el = e.currentTarget;
          const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
          onSendStageSync({
            songId: activeSong.id,
            scrollRatio: Math.max(0, Math.min(1, el.scrollTop / maxScroll)),
          });
        }}
        className="flex-1 overflow-y-auto p-1.5 sm:p-4 relative"
      >
        <div
          ref={sheetBoxRef}
          className={`max-w-4xl mx-auto rounded-2xl border relative overflow-hidden ${
            darkStage ? 'bg-[#070a10] border-white/10 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
          }`}
        >
          {activeSong.pdfVersion ? (
            <PdfPages url={`/api/show/songs/${encodeURIComponent(activeSong.id)}/pdf?v=${activeSong.pdfVersion}`} dark={darkStage} />
          ) : (
            <div className="px-3 py-4 sm:p-8 leading-relaxed" style={{ fontSize: `${fontSize}px` }}>
              {activeSong.notes && (
                <div className="mb-5 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-400/30 text-amber-300 text-sm">
                  ★ {activeSong.notes}
                </div>
              )}
              {activeSong.lyricsChords.split('\n').map((line, lIdx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div key={lIdx} className="h-4" />;
                if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
                  return (
                    <div
                      key={lIdx}
                      className="text-xs uppercase tracking-widest font-bold text-amber-400 mt-5 mb-2 border-b border-amber-400/20 pb-1"
                    >
                      {trimmed.slice(1, -1)}
                    </div>
                  );
                }
                const segs = parseChordProLine(line, transpose);
                return (
                  <div key={lIdx} className="flex flex-wrap items-end mb-2">
                    {segs.map((seg, sIdx) => (
                      <span key={sIdx} className="inline-flex flex-col mr-0.5">
                        <span
                          className={`text-[0.78em] font-mono-num font-bold leading-tight min-h-[1.1em] pr-[0.6em] ${
                            darkStage ? 'text-cyan-400' : 'text-blue-700'
                          }`}
                        >
                          {seg.chord ?? '\u00A0'}
                        </span>
                        <span className="whitespace-pre">{seg.text || '\u00A0'}</span>
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {/* Vector Annotation Overlay Canvas (Pen & Highlighter synced across devices) */}
          <canvas
            ref={canvasRef}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
            className={`absolute inset-0 w-full h-full ${
              drawMode ? 'pointer-events-auto cursor-crosshair touch-none' : 'pointer-events-none'
            }`}
          />
        </div>
      </div>

      {/* Floating Annotation Toolbar when Draw Mode is active */}
      {drawMode && (
        <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-40 px-3 py-2 rounded-2xl bg-[#111726]/95 backdrop-blur-md border border-amber-400/40 shadow-2xl flex flex-wrap items-center gap-2">
          {INK_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              onClick={() => {
                setInkColor(c.hex);
                if (tool === 'eraser') setTool('pen');
              }}
              className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                inkColor === c.hex && tool !== 'eraser' ? 'border-white scale-110' : 'border-transparent'
              }`}
              style={{ backgroundColor: c.hex }}
              title={c.name}
            />
          ))}
          <div className="w-px h-5 bg-white/15" />
          <button
            type="button"
            onClick={() => setTool('pen')}
            className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
              tool === 'pen' ? 'bg-cyan-500/25 text-cyan-200' : 'text-slate-400'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" /> {tr("Penna")}
          </button>
          <button
            type="button"
            onClick={() => setTool('highlighter')}
            className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
              tool === 'highlighter' ? 'bg-amber-500/25 text-amber-200' : 'text-slate-400'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" /> {tr("Evidenzia")}
          </button>
          <button
            type="button"
            onClick={() => setThick((v) => !v)}
            className="px-2 py-1 rounded-lg bg-[#1a2234] text-[11px] font-semibold text-slate-200 cursor-pointer"
          >
            {thick ? tr("Spesso") : tr("Sottile")}
          </button>
          <button
            type="button"
            onClick={() => setTool('eraser')}
            className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer ${
              tool === 'eraser' ? 'bg-red-500/25 text-red-200' : 'text-slate-400'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" /> {tr("Gomma")}
          </button>
          <div className="w-px h-5 bg-white/15" />
          <button
            type="button"
            disabled={strokes.length === 0}
            onClick={() => persistStrokes(strokes.slice(0, -1))}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
            title={tr("Annulla ultimo tratto (Ctrl+Z)")}
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={strokes.length === 0}
            onClick={() => {
              if (window.confirm(tr("Cancellare tutte le annotazioni su questo brano?"))) persistStrokes([]);
            }}
            className="p-1.5 rounded-lg text-slate-300 hover:text-red-400 disabled:opacity-30 cursor-pointer"
            title={tr("Svuota pagina")}
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDrawMode(false)}
            className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
          >
            {tr("Fine")}
          </button>
        </div>
      )}

      {/* Bottom Stage Navigation Footer */}
      {!compact && (
        <div className="shrink-0 min-h-16 px-2 sm:px-4 py-2 bg-stage-panel border-t border-stage-line flex items-center justify-between gap-2">
          <HoldButton
            holdMs={songLocked ? SONG_CHANGE_HOLD_MS : 0}
            disabled={!prevSong}
            onConfirm={() => prevSong && onActivateSong(prevSong, true)}
            holdingLabel={tr("Tieni…")}
            title={songLocked ? tr("Basi in corso: tieni premuto per scegliere il prossimo brano") : undefined}
            className="max-w-[40%] min-w-0 px-3 sm:px-4 h-12 rounded-xl bg-stage-raised hover:bg-[#1e2940] border border-stage-line disabled:opacity-30 text-slate-200 text-sm font-bold flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5 shrink-0" /> <span className="truncate">{prevSong ? prevSong.title : tr("Inizio")}</span>
          </HoldButton>
          <span className={`text-xs text-center hidden sm:inline ${songLocked ? 'text-amber-200/80' : 'text-slate-500'}`}>
            {songLocked ? (
              tr("Basi in corso: tieni premuto per scegliere il prossimo brano")
            ) : (
              <>
                {tr("Swipe ← → · Pedale (")}{pedalMap.prevSong}/{pedalMap.nextSong}{tr(") · Annotazioni sincronizzate (")}{strokes.length})
              </>
            )}
          </span>
          <HoldButton
            holdMs={songLocked ? SONG_CHANGE_HOLD_MS : 0}
            disabled={!nextSong}
            onConfirm={() => nextSong && onActivateSong(nextSong, true)}
            holdingLabel={tr("Tieni…")}
            title={songLocked ? tr("Basi in corso: tieni premuto per scegliere il prossimo brano") : undefined}
            className="max-w-[60%] min-w-0 px-3 sm:px-4 h-12 rounded-xl bg-cyan-700 hover:bg-cyan-600 disabled:opacity-30 text-white text-sm sm:text-base font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <span className="text-[11px] uppercase tracking-wide text-cyan-100/80 shrink-0">{nextSong ? tr("Prossimo") : ''}</span>
            <span className="truncate">{nextSong ? nextSong.title : tr("Fine")}</span> <ChevronRight className="w-5 h-5 shrink-0" />
          </HoldButton>
        </div>
      )}

      {/* Quick Setlist Popup (opened by tapping Song Title) */}
      {setlistPopupOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSetlistPopupOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#111622] border border-white/15 p-4 flex flex-col gap-2 max-h-[80vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <span className="text-sm font-bold text-white">
                {activeSetlist?.name ?? tr("Scaletta")}
              </span>
              <button
                type="button"
                onClick={() => setSetlistPopupOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto flex flex-col gap-1.5">
              {songLocked && (
                <p className="text-xs text-amber-200/90 pb-1">{tr("Basi in corso: tieni premuto per scegliere il prossimo brano")}</p>
              )}
              {setlistSongs.map((s, idx) => (
                <HoldButton
                  key={`${s.id}-${idx}`}
                  holdMs={songLocked && s.id !== activeSong.id ? SONG_CHANGE_HOLD_MS : 0}
                  scrollable
                  onConfirm={() => {
                    onActivateSong(s, true);
                    setSetlistPopupOpen(false);
                  }}
                  holdingLabel={<span className="font-bold text-sm">{tr("Tieni…")}</span>}
                  fillClassName="bg-cyan-400/25"
                  innerClassName="flex-1 flex items-center justify-between min-w-0"
                  className={`shrink-0 px-3 py-2.5 rounded-xl text-left border flex items-center justify-between cursor-pointer ${
                    s.id === activeSong.id
                      ? 'bg-cyan-500/20 border-cyan-400 text-white'
                      : 'bg-[#0b0f18] border-white/10 text-slate-300 hover:text-white'
                  }`}
                >
                  <span className="font-bold text-sm">
                    {idx + 1}. {s.title}
                  </span>
                  <span className="text-xs font-mono-num text-cyan-300">
                    {s.key} · {s.bpm}
                  </span>
                </HoldButton>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Pedal Assignment Modal */}
      {pedalModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-white/15 p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Footprints className="w-4 h-4 text-cyan-400" />
                {tr("Assegnazione Pedale Bluetooth (AirTurn / PageFlip)")}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setLearningAction(null);
                  setPedalModalOpen(false);
                }}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {(
                [
                  ['scrollDown', tr("Scorri giù / Avanti")],
                  ['scrollUp', tr("Scorri su / Indietro")],
                  ['nextSong', tr("Brano successivo")],
                  ['prevSong', tr("Brano precedente")],
                ] as Array<[keyof PedalMap, string]>
              ).map(([action, label]) => {
                const learning = learningAction === action;
                return (
                  <div
                    key={action}
                    className="px-3 py-2 rounded-xl bg-[#090d16] border border-white/10 flex items-center justify-between"
                  >
                    <span className="text-xs text-slate-200 font-semibold">{label}</span>
                    <button
                      type="button"
                      onClick={() => setLearningAction(learning ? null : action)}
                      className={`px-3 py-1 rounded-lg text-xs font-mono-num font-bold border cursor-pointer ${
                        learning
                          ? 'bg-amber-400 text-slate-950 border-amber-200 animate-pulse'
                          : 'bg-[#151c2c] text-cyan-300 border-white/10'
                      }`}
                    >
                      {learning ? tr("Premi il pedale…") : pedalMap[action]}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-between pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setPedalMap(DEFAULT_PEDAL_MAP);
                  localStorage.setItem('aura18.pedalMap.v1', JSON.stringify(DEFAULT_PEDAL_MAP));
                }}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                {tr("Ripristina predefiniti")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLearningAction(null);
                  setPedalModalOpen(false);
                }}
                className="px-4 py-1.5 rounded-lg bg-cyan-600 text-white text-xs font-bold cursor-pointer"
              >
                {tr("Chiudi")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
