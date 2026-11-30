import React, { useEffect, useRef, useState } from 'react';
import { Play, Square, Volume2, VolumeX, Timer, Clock, Hand } from 'lucide-react';
import type { Song } from '@aura18/shared';

interface MetronomeTimerPanelProps {
  activeSong: Song | null;
  nextSong: Song | null;
  onSaveSongBpm: (bpm: number) => void;
}

export const MetronomeTimerPanel: React.FC<MetronomeTimerPanelProps> = ({
  activeSong,
  nextSong,
  onSaveSongBpm,
}) => {
  const [bpm, setBpm] = useState(activeSong?.bpm ?? 120);
  const [beatsPerBar, setBeatsPerBar] = useState(4);
  const [running, setRunning] = useState(false);
  const [audioOn, setAudioOn] = useState(true);
  const [volume, setVolume] = useState(0.5);
  const [currentBeat, setCurrentBeat] = useState<number>(-1);

  // Stage Timer state
  const [nowTime, setNowTime] = useState(() => new Date());
  const [countdownMin, setCountdownMin] = useState(45);
  const [timerRunning, setTimerRunning] = useState(false);
  const [remainingSec, setRemainingSec] = useState(45 * 60);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const beatRef = useRef(0);

  useEffect(() => {
    if (activeSong) {
      setBpm(activeSong.bpm);
      const top = Number(activeSong.timeSig.split('/')[0]);
      if (top >= 2 && top <= 8) setBeatsPerBar(top);
    }
  }, [activeSong?.id, activeSong?.bpm, activeSong?.timeSig]);

  // Clock + Countdown ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowTime(new Date());
      setRemainingSec((prev) => (timerRunning && prev > 0 ? prev - 1 : prev));
    }, 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  // Metronome WebAudio + Visual beat loop
  useEffect(() => {
    if (!running) {
      setCurrentBeat(-1);
      beatRef.current = 0;
      return;
    }

    const playClick = (accent: boolean) => {
      if (!audioOn) return;
      try {
        if (!audioCtxRef.current) audioCtxRef.current = new AudioContext();
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = accent ? 1320 : 880;
        gain.gain.setValueAtTime(volume * (accent ? 0.45 : 0.25), ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.05);
      } catch {
        // ignore
      }
    };

    const tick = () => {
      const b = beatRef.current % beatsPerBar;
      setCurrentBeat(b);
      playClick(b === 0);
      beatRef.current++;
    };

    tick();
    const intervalMs = Math.max(150, Math.round(60000 / Math.max(30, Math.min(260, bpm))));
    const timer = window.setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }, [running, bpm, beatsPerBar, audioOn, volume]);

  const handleTap = () => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2500);
    taps.push(now);
    tapTimesRef.current = taps.slice(-6);
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
      const avgMs = sum / (taps.length - 1);
      const nextBpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
      setBpm(nextBpm);
    }
  };

  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const timerColor =
    remainingSec <= 60
      ? 'text-red-400 animate-pulse'
      : remainingSec <= 300
        ? 'text-amber-300'
        : 'text-emerald-400';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 max-w-6xl mx-auto w-full">
      {/* Metronome Panel */}
      <div className="console-panel rounded-2xl p-5 flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">Metronomo Visivo &amp; Click</h3>
            {activeSong && (
              <div className="text-xs text-cyan-300 mt-0.5">
                Brano: <strong>{activeSong.title}</strong> ({activeSong.timeSig})
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAudioOn((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              audioOn
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
          >
            {audioOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            Click {audioOn ? 'ON' : 'MUTO'}
          </button>
        </div>

        {/* Big Stage Beat Blocks */}
        <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${beatsPerBar}, minmax(0, 1fr))` }}>
          {Array.from({ length: beatsPerBar }, (_, i) => {
            const active = running && currentBeat === i;
            const isOne = i === 0;
            return (
              <div
                key={i}
                className={`h-24 rounded-2xl border flex items-center justify-center text-3xl font-mono-num font-bold transition-all duration-75 ${
                  active
                    ? isOne
                      ? 'bg-emerald-500 text-slate-950 border-emerald-200 shadow-[0_0_28px_rgba(16,185,129,0.75)] scale-[1.03]'
                      : 'bg-cyan-400 text-slate-950 border-cyan-200 shadow-[0_0_24px_rgba(34,211,238,0.65)] scale-[1.02]'
                    : 'bg-[#080b12] text-slate-600 border-white/10'
                }`}
              >
                {i + 1}
              </div>
            );
          })}
        </div>

        {/* BPM Readout & Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#080b12] p-3.5 rounded-xl border border-white/10">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBpm((b) => Math.max(40, b - 1))}
              className="w-10 h-10 rounded-xl bg-[#151c2c] hover:bg-[#1e2940] text-white text-lg font-bold cursor-pointer"
            >
              −
            </button>
            <div className="text-center px-3">
              <div className="text-4xl font-mono-num font-bold text-white leading-none">{bpm}</div>
              <div className="text-[10px] text-slate-400 uppercase tracking-widest mt-1">BPM</div>
            </div>
            <button
              type="button"
              onClick={() => setBpm((b) => Math.min(240, b + 1))}
              className="w-10 h-10 rounded-xl bg-[#151c2c] hover:bg-[#1e2940] text-white text-lg font-bold cursor-pointer"
            >
              +
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTap}
              className="px-4 h-11 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Hand className="w-4 h-4" />
              TAP
            </button>
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className={`px-5 h-11 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                running
                  ? 'bg-red-600 hover:bg-red-500 text-white shadow-[0_0_16px_rgba(239,68,68,0.5)]'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {running ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {running ? 'STOP' : 'AVVIA'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">Metro:</span>
            {[2, 3, 4, 6].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setBeatsPerBar(n)}
                className={`px-2.5 py-1 rounded-lg font-mono-num font-bold border cursor-pointer ${
                  beatsPerBar === n
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                    : 'bg-[#0b0f18] text-slate-400 border-white/10'
                }`}
              >
                {n}/4
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-slate-400">Vol</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              className="w-20 accent-cyan-400"
            />
            {activeSong && bpm !== activeSong.bpm && (
              <button
                type="button"
                onClick={() => onSaveSongBpm(bpm)}
                className="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold cursor-pointer"
              >
                Salva {bpm} BPM
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stage Clock & Set Countdown Timer */}
      <div className="console-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Timer className="w-4 h-4 text-emerald-400" />
            Timer Serata &amp; Orologio Palco
          </h3>
          <div className="flex items-center gap-1.5 text-xs font-mono-num text-slate-400">
            <Clock className="w-3.5 h-3.5" />
            {nowTime.toLocaleTimeString('it-IT')}
          </div>
        </div>

        {/* Giant 7-segment style countdown readout */}
        <div className="bg-[#06090f] rounded-2xl border border-white/10 py-8 px-4 text-center flex flex-col items-center gap-2">
          <div className={`text-6xl sm:text-7xl font-mono-num font-bold tracking-wider ${timerColor}`}>
            {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {activeSong ? (
              <>
                In corso: <strong className="text-white">{activeSong.title}</strong>
                {nextSong ? (
                  <>
                    {' '}· Prossimo: <strong className="text-cyan-300">{nextSong.title}</strong>
                  </>
                ) : null}
              </>
            ) : (
              'Nessun brano attivo'
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-slate-400">Durata set (min):</span>
            <input
              type="number"
              min={1}
              max={240}
              value={countdownMin}
              onChange={(e) => {
                const m = Math.max(1, Number(e.target.value));
                setCountdownMin(m);
                if (!timerRunning) setRemainingSec(m * 60);
              }}
              className="w-16 h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 font-mono-num text-xs text-white text-center"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTimerRunning(false);
                setRemainingSec(countdownMin * 60);
              }}
              className="px-3 h-9 rounded-xl bg-[#151c2c] text-slate-300 hover:text-white text-xs font-semibold border border-white/10 cursor-pointer"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={() => setTimerRunning((r) => !r)}
              className={`px-4 h-9 rounded-xl text-xs font-bold cursor-pointer ${
                timerRunning
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              {timerRunning ? 'Pausa Timer' : 'Avvia Timer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
