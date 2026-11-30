import React, { useEffect, useRef, useState } from 'react';
import type { ShowState, SnapshotSummary, Song, SongSequence } from '@aura18/shared';
import {
  Play,
  Pause,
  Square,
  Plus,
  Trash2,
  MessageSquare,
  Zap,
  Upload,
  Volume2,
} from 'lucide-react';

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mm = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  return `${mm}:${String(ss).padStart(2, '0')}.${tenths}`;
}

interface SequenceViewProps {
  show: ShowState;
  onActivateSong: (song: Song) => void;
}

export const SequenceView: React.FC<SequenceViewProps> = ({ show, onActivateSong }) => {
  const activeSong: Song | null =
    show.songs.find((s) => s.id === show.activeSongId) ?? show.songs[0] ?? null;

  const [seq, setSeq] = useState<SongSequence | null>(null);
  const [playing, setPlaying] = useState(false);
  const [posSec, setPosSec] = useState(0);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [mainSinkId, setMainSinkId] = useState<string>('');
  const [iemSinkId, setIemSinkId] = useState<string>('');

  const posRef = useRef(0);
  const firedCuesRef = useRef<Set<string>>(new Set());
  const firedCmdsRef = useRef<Set<string>>(new Set());
  const lastClickBeatRef = useRef<number>(-1);
  const clickCtxRef = useRef<AudioContext | null>(null);
  const audioElsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  useEffect(() => {
    fetch('/api/snapshots')
      .then((r) => r.json())
      .then((d) => setSnapshots(d.snapshots ?? []))
      .catch(() => {});

    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((devs) => setAudioOutputs(devs.filter((d) => d.kind === 'audiooutput')))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!activeSong) return;
    setPlaying(false);
    posRef.current = 0;
    setPosSec(0);
    firedCuesRef.current.clear();
    firedCmdsRef.current.clear();
    fetch(`/api/sequences/${activeSong.id}`)
      .then((r) => r.json())
      .then((d) => setSeq(d.sequence))
      .catch(() => {});
  }, [activeSong?.id]);

  const saveSeq = async (next: SongSequence) => {
    setSeq(next);
    await fetch(`/api/sequences/${next.songId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sequence: next }),
    });
  };

  const stopPlayback = () => {
    setPlaying(false);
    for (const el of audioElsRef.current.values()) {
      el.pause();
    }
  };

  // Sample-synced Timeline Transport Loop (Click + Spoken TTS Cues + Commands + Stems)
  useEffect(() => {
    if (!playing || !seq || !activeSong) return;
    let raf = 0;
    let last = performance.now();

    // Start HTMLAudioElements for uploaded stems with sinkId routing
    const anySolo = seq.stems.some((s) => s.solo);
    for (const stem of seq.stems) {
      if (!stem.audioDataUrl) continue;
      let el = audioElsRef.current.get(stem.id);
      if (!el) {
        el = new Audio(stem.audioDataUrl);
        audioElsRef.current.set(stem.id, el);
      }
      const sink = stem.outputGroup === 'iem' ? iemSinkId : mainSinkId;
      const sinkable = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (sink && sinkable.setSinkId) sinkable.setSinkId(sink).catch(() => {});
      el.volume = stem.muted || (anySolo && !stem.solo) ? 0 : stem.volume;
      el.currentTime = Math.max(0, posRef.current - stem.offsetSec);
      el.play().catch(() => {});
    }

    const playClickTick = (accent: boolean) => {
      if (!seq.clickEnabled) return;
      try {
        if (!clickCtxRef.current) clickCtxRef.current = new AudioContext();
        const ctx = clickCtxRef.current;
        if (ctx.state === 'suspended') ctx.resume();
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = accent ? 1360 : 900;
        g.gain.setValueAtTime(accent ? 0.35 : 0.18, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.05);
      } catch {
        // ignore
      }
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      posRef.current += dt;
      setPosSec(posRef.current);

      // Metronome click synced to song BPM
      const bpm = activeSong.bpm || 120;
      const beatsPerBar = Number(activeSong.timeSig.split('/')[0]) || 4;
      const curBeat = Math.floor((posRef.current * bpm) / 60);
      if (curBeat !== lastClickBeatRef.current) {
        lastClickBeatRef.current = curBeat;
        playClickTick(curBeat % beatsPerBar === 0);
      }

      // Spoken TTS Cue Markers (Italian In-Ear Cues!)
      for (const cue of seq.cues) {
        if (!firedCuesRef.current.has(cue.id) && posRef.current >= cue.timeSec && posRef.current < cue.timeSec + 0.6) {
          firedCuesRef.current.add(cue.id);
          if ('speechSynthesis' in window) {
            const u = new SpeechSynthesisUtterance(cue.text);
            u.lang = 'it-IT';
            u.rate = 1.12;
            window.speechSynthesis.speak(u);
          }
        }
      }

      // Automation Command Markers
      for (const cmd of seq.commands) {
        if (!firedCmdsRef.current.has(cmd.id) && posRef.current >= cmd.timeSec && posRef.current < cmd.timeSec + 0.6) {
          firedCmdsRef.current.add(cmd.id);
          if (cmd.action === 'snapshot' && cmd.targetId) {
            fetch(`/api/snapshots/${cmd.targetId}/recall`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            }).catch(() => {});
          } else if (cmd.action === 'pad' && cmd.targetId) {
            fetch(`/api/sampler/trigger/${cmd.targetId}`, { method: 'POST' }).catch(() => {});
          } else if (cmd.action === 'next_song') {
            const activeSet = show.setlists.find((s) => s.id === show.activeSetlistId) ?? show.setlists[0];
            if (activeSet) {
              const idx = activeSet.songIds.indexOf(activeSong.id);
              const nextId = activeSet.songIds[idx + 1];
              const nextSong = show.songs.find((s) => s.id === nextId);
              if (nextSong) onActivateSong(nextSong);
            }
          }
        }
      }

      if (posRef.current >= seq.durationSec) {
        stopPlayback();
      }
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      for (const el of audioElsRef.current.values()) el.pause();
    };
  }, [playing, seq, activeSong, mainSinkId, iemSinkId]);

  if (!activeSong || !seq) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
        Seleziona un brano nella scaletta per aprire la sua Sequenza &amp; Basi.
      </div>
    );
  }

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(seq.durationSec, sec));
    posRef.current = clamped;
    setPosSec(clamped);
    firedCuesRef.current.clear();
    firedCmdsRef.current.clear();
    for (const c of seq.cues) if (c.timeSec < clamped) firedCuesRef.current.add(c.id);
    for (const c of seq.commands) if (c.timeSec < clamped) firedCmdsRef.current.add(c.id);
  };

  const progressPct = Math.min(100, (posSec / Math.max(1, seq.durationSec)) * 100);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10] p-4 gap-3.5 overflow-y-auto">
      {/* Transport & Output Routing Bar */}
      <div className="console-panel rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className={`h-10 px-5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              playing ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {playing ? 'Pausa' : 'Avvia Sequenza'}
          </button>
          <button
            type="button"
            onClick={() => {
              stopPlayback();
              seekTo(0);
            }}
            className="h-10 px-3.5 rounded-xl bg-[#151c2c] hover:bg-[#1f2940] text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" /> Stop
          </button>

          <div className="px-3.5 h-10 rounded-xl bg-[#070a10] border border-white/10 flex items-center gap-2 font-mono-num text-sm font-bold text-cyan-300">
            <span>{formatTime(posSec)}</span>
            <span className="text-slate-600">/</span>
            <span className="text-slate-400">{formatTime(seq.durationSec)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-white">{activeSong.title}</span>
          <span className="px-2 py-0.5 rounded bg-cyan-950/60 text-cyan-300 font-mono-num">
            {activeSong.bpm} BPM · {activeSong.timeSig}
          </span>
          <button
            type="button"
            onClick={() => saveSeq({ ...seq, clickEnabled: !seq.clickEnabled })}
            className={`px-3 py-1.5 rounded-lg font-bold border cursor-pointer ${
              seq.clickEnabled
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
          >
            Click {seq.clickEnabled ? 'ON' : 'OFF'}
          </button>

          {audioOutputs.length > 0 && (
            <select
              value={mainSinkId}
              onChange={(e) => setMainSinkId(e.target.value)}
              className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-[11px] text-slate-300 max-w-[160px]"
              title="Uscita audio per le Basi (es. XR18 USB 17/18)"
            >
              <option value="">Uscita Basi: Default</option>
              {audioOutputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  Basi: {d.label || d.deviceId.slice(0, 12)}
                </option>
              ))}
            </select>
          )}
          {audioOutputs.length > 0 && (
            <select
              value={iemSinkId}
              onChange={(e) => setIemSinkId(e.target.value)}
              className="h-8 px-2 rounded-lg bg-[#070a10] border border-white/15 text-[11px] text-emerald-300 max-w-[160px]"
              title="Uscita audio per Click & Cue In-Ear"
            >
              <option value="">Uscita IEM: Default</option>
              {audioOutputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  IEM: {d.label || d.deviceId.slice(0, 12)}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Interactive Master Timeline Scrubber */}
      <div
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
          seekTo(frac * seq.durationSec);
        }}
        className="relative h-14 rounded-2xl bg-[#070a11] border border-white/15 overflow-hidden cursor-pointer select-none"
        title="Clicca in qualsiasi punto per saltare"
      >
        <div
          className="absolute inset-y-0 left-0 bg-cyan-500/15 border-r-2 border-cyan-400 pointer-events-none"
          style={{ width: `${progressPct}%` }}
        />
        {/* Cue & Command flags on timeline */}
        {seq.cues.map((c) => (
          <div
            key={c.id}
            style={{ left: `${(c.timeSec / Math.max(1, seq.durationSec)) * 100}%` }}
            className="absolute top-1.5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-[9px] font-bold text-amber-200 whitespace-nowrap pointer-events-none"
          >
            🗣 {c.text}
          </div>
        ))}
        {seq.commands.map((cmd) => (
          <div
            key={cmd.id}
            style={{ left: `${(cmd.timeSec / Math.max(1, seq.durationSec)) * 100}%` }}
            className="absolute bottom-1.5 -translate-x-1/2 px-1.5 py-0.5 rounded bg-purple-500/25 border border-purple-400/50 text-[9px] font-bold text-purple-200 whitespace-nowrap pointer-events-none"
          >
            ⚡ {cmd.label}
          </div>
        ))}
      </div>

      {/* Stems / Backing Tracks Section */}
      <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-cyan-400" />
            Basi &amp; Stem Multitraccia ({seq.stems.length})
          </h3>
          <label className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Aggiungi Base / Stem (WAV/MP3)
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  saveSeq({
                    ...seq,
                    stems: [
                      ...seq.stems,
                      {
                        id: `stem-${Date.now()}`,
                        name: file.name.replace(/\.[^.]+$/, ''),
                        color: '#06b6d4',
                        volume: 0.85,
                        muted: false,
                        solo: false,
                        offsetSec: 0,
                        outputGroup: 'main',
                        audioDataUrl: String(reader.result),
                      },
                    ],
                  });
                };
                reader.readAsDataURL(file);
              }}
              className="hidden"
            />
          </label>
        </div>

        {seq.stems.map((stem) => (
          <div
            key={stem.id}
            className="p-3 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-[180px]">
              <span className="w-2.5 h-8 rounded-full" style={{ backgroundColor: stem.color }} />
              <div>
                <div className="text-xs font-bold text-white">{stem.name}</div>
                <div className="text-[10px] text-slate-400">
                  {stem.audioDataUrl ? 'Audio pronto' : 'Traccia virtuale dimostrativa'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={stem.outputGroup}
                onChange={(e) =>
                  saveSeq({
                    ...seq,
                    stems: seq.stems.map((s) =>
                      s.id === stem.id
                        ? { ...s, outputGroup: e.target.value as 'main' | 'iem' }
                        : s,
                    ),
                  })
                }
                className="h-7 px-2 rounded bg-[#070a10] border border-white/10 text-[11px] text-slate-200"
              >
                <option value="main">→ Impianto (Main)</option>
                <option value="iem">→ Solo In-Ear</option>
              </select>

              <button
                type="button"
                onClick={() =>
                  saveSeq({
                    ...seq,
                    stems: seq.stems.map((s) => (s.id === stem.id ? { ...s, muted: !s.muted } : s)),
                  })
                }
                className={`px-2.5 h-7 rounded text-[10px] font-bold border cursor-pointer ${
                  stem.muted ? 'bg-red-600 text-white border-red-400' : 'bg-[#141a27] text-slate-400 border-white/10'
                }`}
              >
                M
              </button>
              <button
                type="button"
                onClick={() =>
                  saveSeq({
                    ...seq,
                    stems: seq.stems.map((s) => (s.id === stem.id ? { ...s, solo: !s.solo } : s)),
                  })
                }
                className={`px-2.5 h-7 rounded text-[10px] font-bold border cursor-pointer ${
                  stem.solo ? 'bg-amber-400 text-slate-950 border-amber-200' : 'bg-[#141a27] text-slate-400 border-white/10'
                }`}
              >
                S
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={stem.volume}
                onChange={(e) =>
                  saveSeq({
                    ...seq,
                    stems: seq.stems.map((s) =>
                      s.id === stem.id ? { ...s, volume: parseFloat(e.target.value) } : s,
                    ),
                  })
                }
                className="w-24 accent-cyan-400"
              />
              <button
                type="button"
                onClick={() =>
                  saveSeq({ ...seq, stems: seq.stems.filter((s) => s.id !== stem.id) })
                }
                className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Spoken Cues (TTS) + Command Markers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4" />
              Annunci Parlati In-Ear (TTS)
            </h3>
            <button
              type="button"
              onClick={() => {
                const text = window.prompt('Testo annuncio parlato (es. Bridge, Assolo Chitarra):');
                if (!text?.trim()) return;
                saveSeq({
                  ...seq,
                  cues: [
                    ...seq.cues,
                    { id: `cue-${Date.now()}`, timeSec: Number(posRef.current.toFixed(1)), text: text.trim() },
                  ].sort((a, b) => a.timeSec - b.timeSec),
                });
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> + Annuncio a {formatTime(posSec)}
            </button>
          </div>

          {seq.cues.map((c) => (
            <div
              key={c.id}
              className="px-3 py-2 rounded-xl bg-[#0b0f18] border border-white/10 flex items-center justify-between text-xs"
            >
              <div>
                <span className="font-mono-num text-amber-300 font-bold mr-2">{formatTime(c.timeSec)}</span>
                <span className="text-white">{c.text}</span>
              </div>
              <button
                type="button"
                onClick={() => saveSeq({ ...seq, cues: seq.cues.filter((x) => x.id !== c.id) })}
                className="text-slate-500 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="console-panel rounded-2xl p-4 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
              <Zap className="w-4 h-4" />
              Traccia Comandi Automatici
            </h3>
            <button
              type="button"
              onClick={() => {
                const snapId = snapshots[0]?.id;
                saveSeq({
                  ...seq,
                  commands: [
                    ...seq.commands,
                    {
                      id: `cmd-${Date.now()}`,
                      timeSec: Number(posRef.current.toFixed(1)),
                      label: snapId ? `Snapshot: ${snapshots[0].name}` : 'Brano successivo',
                      action: (snapId ? 'snapshot' : 'next_song') as 'snapshot' | 'next_song',
                      targetId: snapId,
                    },
                  ].sort((a, b) => a.timeSec - b.timeSec),
                });
              }}
              className="px-2.5 py-1 rounded-lg bg-purple-500/20 border border-purple-400/40 text-purple-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> + Comando a {formatTime(posSec)}
            </button>
          </div>

          {seq.commands.map((cmd) => (
            <div
              key={cmd.id}
              className="px-3 py-2 rounded-xl bg-[#0b0f18] border border-white/10 flex items-center justify-between text-xs"
            >
              <div>
                <span className="font-mono-num text-purple-300 font-bold mr-2">{formatTime(cmd.timeSec)}</span>
                <span className="text-white">{cmd.label}</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  saveSeq({ ...seq, commands: seq.commands.filter((x) => x.id !== cmd.id) })
                }
                className="text-slate-500 hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
