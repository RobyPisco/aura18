import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Hand, Pencil, Play, Plus, RotateCcw, SkipForward, Square, Timer, Trash2, Volume2, VolumeX } from 'lucide-react';
import type { Song } from '@aura18/shared';
import { MetronomeEngine } from '../lib/metronomeEngine';

import { tr, getLocale } from '@aura18/shared';
interface MetronomeTimerPanelProps {
  activeSong: Song | null;
  nextSong: Song | null;
  onSaveSongBpm: (bpm: number) => void;
}

/* ----------------------------------------------------------------------------- show timer */

interface Slot {
  id: string;
  label: string;
  minutes: number;
}
interface ShowTimerState {
  slots: Slot[];
  idx: number;
  /** Running: wall-clock time when the current block ends */
  endsAt: number | null;
  /** Paused: what was left of the current block */
  remainingMs: number;
}

const TIMER_KEY = 'aura18.showTimer.v1';
const DEFAULT_SLOTS: Slot[] = [
  { id: 's1', label: tr("Set 1"), minutes: 45 },
  { id: 'p1', label: tr("Pausa"), minutes: 15 },
  { id: 's2', label: tr("Set 2"), minutes: 45 },
];
const freshTimer = (slots: Slot[] = DEFAULT_SLOTS): ShowTimerState => ({
  slots,
  idx: 0,
  endsAt: null,
  remainingMs: (slots[0]?.minutes ?? 0) * 60_000,
});
function loadTimer(): ShowTimerState {
  try {
    const raw = localStorage.getItem(TIMER_KEY);
    if (raw) {
      const t = JSON.parse(raw) as ShowTimerState;
      if (Array.isArray(t.slots) && t.slots.length) return t;
    }
  } catch {
    // corrupted: start fresh
  }
  return freshTimer();
}
const clock = (ms: number) => {
  const s = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

/* ----------------------------------------------------------------------------- panel */

export const MetronomeTimerPanel: React.FC<MetronomeTimerPanelProps> = ({ activeSong, nextSong, onSaveSongBpm }) => {
  const engine = useMemo(() => new MetronomeEngine(), []);
  const [bpm, setBpm] = useState(activeSong?.bpm ?? 120);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [running, setRunning] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [volume, setVolume] = useState(0.5);
  const [currentBeat, setCurrentBeat] = useState(-1);
  const tapTimesRef = useRef<number[]>([]);

  const [timer, setTimer] = useState<ShowTimerState>(loadTimer);
  const [editingSlots, setEditingSlots] = useState<Slot[] | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // Song tempo and time signature follow the active song
  useEffect(() => {
    if (!activeSong) return;
    setBpm(activeSong.bpm);
    const top = Number(activeSong.timeSig.split('/')[0]);
    if (top >= 2 && top <= 12) setBeatsPerBar(top);
  }, [activeSong?.id, activeSong?.bpm, activeSong?.timeSig]);

  // Engine settings change live, without restarting the beat
  useEffect(() => {
    engine.bpm = bpm;
    engine.beatsPerBar = beatsPerBar;
    engine.volume = volume;
    engine.audioOn = audioOn;
  }, [engine, bpm, beatsPerBar, volume, audioOn]);

  useEffect(() => {
    engine.onBeat = setCurrentBeat;
    engine.onStop = () => {
      setRunning(false);
      setCurrentBeat(-1);
    };
    return () => engine.dispose();
  }, [engine]);

  const toggle = async () => {
    if (engine.running) {
      engine.stop();
      setRunning(false);
      setCurrentBeat(-1);
    } else {
      await engine.start();
      setRunning(true);
    }
  };
  const countIn = async () => {
    await engine.start(1);
    setRunning(true);
  };

  const handleTap = () => {
    const t = performance.now();
    const taps = tapTimesRef.current.filter((x) => t - x < 2500);
    taps.push(t);
    tapTimesRef.current = taps.slice(-6);
    if (taps.length >= 2) {
      const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
      setBpm(Math.max(30, Math.min(300, Math.round(60000 / avg))));
    }
  };

  // Show timer: computed from wall-clock time, so it never slows down in the background
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(TIMER_KEY, JSON.stringify(timer));
    } catch {
      // storage full / private mode: the timer still works for this session
    }
  }, [timer]);

  const slot = timer.slots[timer.idx];
  const nextSlot = timer.slots[timer.idx + 1];
  const leftMs = timer.endsAt !== null ? timer.endsAt - now : timer.remainingMs;
  const over = leftMs < 0;
  const timerRunning = timer.endsAt !== null;
  const laterMs = timer.slots.slice(timer.idx + 1).reduce((s, x) => s + x.minutes * 60_000, 0);
  const finishAt = new Date(now + Math.max(0, leftMs) + laterMs);
  const timerColor = over
    ? 'text-red-400'
    : leftMs <= 60_000
      ? 'text-red-400 animate-pulse'
      : leftMs <= 300_000
        ? 'text-amber-300'
        : 'text-emerald-400';

  const startPause = () =>
    setTimer((t) =>
      t.endsAt !== null
        ? { ...t, endsAt: null, remainingMs: t.endsAt - Date.now() }
        : { ...t, endsAt: Date.now() + t.remainingMs },
    );
  const goNext = () =>
    setTimer((t) => {
      if (t.idx >= t.slots.length - 1) return { ...t, endsAt: null, remainingMs: 0 };
      const idx = t.idx + 1;
      const ms = t.slots[idx].minutes * 60_000;
      return { ...t, idx, endsAt: t.endsAt !== null ? Date.now() + ms : null, remainingMs: ms };
    });
  const restart = () => setTimer((t) => freshTimer(t.slots));

  const btn = 'h-10 px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-6xl mx-auto w-full">
      {/* Metronome */}
      <div className="console-panel rounded-2xl p-5 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white">{tr("Metronomo")}</h3>
            {activeSong && (
              <div className="text-xs text-cyan-300 mt-0.5">
                {activeSong.title} ({activeSong.timeSig})
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAudioOn((v) => !v)}
            aria-pressed={!audioOn}
            className={`${btn} ${audioOn ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40' : 'bg-[#121724] text-slate-400 border-white/10'}`}
          >
            {audioOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            {audioOn ? tr("Click acceso") : tr("Solo luce")}
          </button>
        </div>

        <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${Math.min(beatsPerBar, 7)}, minmax(0, 1fr))` }}>
          {Array.from({ length: beatsPerBar }, (_, i) => {
            const active = running && currentBeat === i;
            return (
              <div
                key={i}
                className={`h-20 rounded-2xl border flex items-center justify-center text-3xl font-mono-num font-bold transition-colors duration-75 ${
                  active
                    ? i === 0
                      ? 'bg-emerald-500 text-slate-950 border-emerald-200 shadow-[0_0_28px_rgba(16,185,129,0.75)]'
                      : 'bg-cyan-400 text-slate-950 border-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.65)]'
                    : 'bg-[#080b12] text-slate-600 border-white/10'
                }`}
              >
                {i + 1}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#080b12] p-3.5 rounded-xl border border-white/10">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setBpm((b) => Math.max(30, b - 1))} aria-label={tr("Un BPM in meno")} className="w-11 h-11 rounded-xl bg-[#151c2c] hover:bg-[#1e2940] text-white text-lg font-bold cursor-pointer">
              −
            </button>
            <label className="text-center px-1">
              <input
                type="number"
                min={30}
                max={300}
                value={bpm}
                onChange={(e) => setBpm(Math.max(30, Math.min(300, Number(e.target.value) || 120)))}
                aria-label="BPM"
                className="w-24 bg-transparent text-center text-4xl font-mono-num font-bold text-white leading-none outline-none"
              />
              <div className="text-[11px] text-slate-400 mt-1">BPM</div>
            </label>
            <button type="button" onClick={() => setBpm((b) => Math.min(300, b + 1))} aria-label={tr("Un BPM in più")} className="w-11 h-11 rounded-xl bg-[#151c2c] hover:bg-[#1e2940] text-white text-lg font-bold cursor-pointer">
              +
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={handleTap} className={`${btn} bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200 active:scale-95`}>
              <Hand className="w-4 h-4" /> {tr("Tap")}
            </button>
            <button type="button" onClick={countIn} disabled={running} className={`${btn} bg-[#151c2c] border-white/10 text-slate-200 disabled:opacity-40`} title={tr("Suona una battuta e si ferma")}>
              {tr("Conta 1 battuta")}
            </button>
            <button
              type="button"
              onClick={toggle}
              className={`${btn} px-5 ${running ? 'bg-red-600 hover:bg-red-500 border-red-400 text-white' : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'}`}
            >
              {running ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {running ? tr("Ferma") : tr("Avvia")}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">{tr("Battiti per battuta")}</span>
            {[2, 3, 4, 5, 6, 7].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setBeatsPerBar(n)}
                aria-pressed={beatsPerBar === n}
                className={`w-8 h-8 rounded-lg font-mono-num font-bold border cursor-pointer ${
                  beatsPerBar === n ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50' : 'bg-[#0b0f18] text-slate-400 border-white/10'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-slate-400">
              {tr("Volume")}
              <input type="range" min={0.05} max={1} step={0.05} value={volume} onChange={(e) => setVolume(parseFloat(e.target.value))} className="w-20 accent-cyan-400" />
            </label>
            {activeSong && bpm !== activeSong.bpm && (
              <button type="button" onClick={() => onSaveSongBpm(bpm)} className="h-8 px-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold cursor-pointer">
                {tr("Salva")} {bpm} {tr("BPM nel brano")}
              </button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 leading-snug">
          {tr("Il click esce dall’altoparlante o dalle cuffie di questo dispositivo, non dal mixer.")}
        </p>
      </div>

      {/* Show timer */}
      <div className="console-panel rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Timer className="w-4 h-4 text-emerald-400" /> {tr("Programma della serata")}
          </h3>
          <div className="flex items-center gap-1.5 text-xs font-mono-num text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            {new Date(now).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>

        {editingSlots ? (
          <div className="flex flex-col gap-2">
            {editingSlots.map((s, i) => (
              <div key={s.id} className="flex items-center gap-2">
                <input
                  value={s.label}
                  maxLength={30}
                  onChange={(e) => setEditingSlots(editingSlots.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  aria-label={tr("Nome del blocco {v0}", { v0: i + 1 })}
                  className="flex-1 h-10 px-3 rounded-lg bg-[#070a10] border border-white/15 text-sm text-white"
                />
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={s.minutes}
                  onChange={(e) => setEditingSlots(editingSlots.map((x, j) => (j === i ? { ...x, minutes: Math.max(1, Math.min(300, Number(e.target.value) || 1)) } : x)))}
                  aria-label={tr("Minuti del blocco {v0}", { v0: i + 1 })}
                  className="w-20 h-10 px-2 rounded-lg bg-[#070a10] border border-white/15 font-mono-num text-sm text-white text-center"
                />
                <span className="text-xs text-slate-400">min</span>
                <button
                  type="button"
                  disabled={editingSlots.length === 1}
                  onClick={() => setEditingSlots(editingSlots.filter((_, j) => j !== i))}
                  aria-label={tr("Elimina {label}", { label: s.label })}
                  className="p-2 text-slate-400 hover:text-red-400 disabled:opacity-25 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingSlots([...editingSlots, { id: `b-${Date.now().toString(36)}`, label: tr("Pausa"), minutes: 15 }])}
                className={`${btn} bg-[#151c2c] border-white/10 text-slate-200`}
              >
                <Plus className="w-4 h-4" /> {tr("Aggiungi blocco")}
              </button>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingSlots(null)} className={`${btn} border-transparent text-slate-400`}>
                  {tr("Annulla")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const slots = editingSlots.map((s) => ({ ...s, label: s.label.trim() || tr("Blocco") }));
                    setTimer(freshTimer(slots));
                    setEditingSlots(null);
                  }}
                  className={`${btn} bg-cyan-600 hover:bg-cyan-500 border-cyan-400 text-white`}
                >
                  {tr("Salva programma")}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">{tr("Salvare il programma lo fa ripartire dal primo blocco.")}</p>
          </div>
        ) : (
          <>
            <div className="bg-[#06090f] rounded-2xl border border-white/10 py-6 px-4 text-center flex flex-col items-center gap-1">
              <div className="text-sm font-semibold text-slate-300">
                {slot?.label ?? tr("Programma finito")}
                <span className="text-slate-500 font-normal">
                  {' '}
                  ({timer.idx + 1} di {timer.slots.length})
                </span>
              </div>
              <div className={`text-6xl sm:text-7xl font-mono-num font-bold tracking-wider ${timerColor}`} aria-live="off">
                {over ? '+' : ''}
                {clock(leftMs)}
              </div>
              <div className="text-xs text-slate-400">
                {over ? (
                  <span className="text-red-300">{tr("Oltre il tempo previsto")}</span>
                ) : nextSlot ? (
                  <>
                    {tr("Poi:")} <strong className="text-cyan-300">{nextSlot.label}</strong> ({nextSlot.minutes} {tr("min)")}
                  </>
                ) : (
                  tr("Ultimo blocco")
                )}
                {timerRunning && (
                  <>
                    {' · '}{tr("fine prevista alle")} {finishAt.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' })}
                  </>
                )}
              </div>
              {activeSong && (
                <div className="text-xs text-slate-500 mt-1">
                  {tr("In corso:")} <span className="text-slate-300">{activeSong.title}</span>
                  {nextSong ? <> {tr("· prossimo brano:")} <span className="text-slate-300">{nextSong.title}</span></> : null}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                <button type="button" onClick={restart} className={`${btn} bg-[#151c2c] border-white/10 text-slate-300`} title={tr("Torna al primo blocco")}>
                  <RotateCcw className="w-4 h-4" /> {tr("Da capo")}
                </button>
                <button type="button" onClick={() => setEditingSlots(timer.slots.map((s) => ({ ...s })))} className={`${btn} bg-[#151c2c] border-white/10 text-slate-300`}>
                  <Pencil className="w-4 h-4" /> {tr("Modifica")}
                </button>
              </div>
              <div className="flex gap-2">
                <button type="button" onClick={goNext} disabled={!nextSlot} className={`${btn} bg-[#151c2c] border-white/10 text-slate-200 disabled:opacity-40`}>
                  <SkipForward className="w-4 h-4" /> {tr("Prossimo")}
                </button>
                <button
                  type="button"
                  onClick={startPause}
                  className={`${btn} px-4 ${timerRunning ? 'bg-amber-500 border-amber-300 text-slate-950' : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'}`}
                >
                  {timerRunning ? tr("Pausa") : tr("Avvia")}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
