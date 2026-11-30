import React, { useEffect, useRef, useState } from 'react';
import { type MeterFrame, type MixerState, eqFreqNormToHz, formatHz } from '@aura18/shared';
import { Activity, Mic, MicOff, VolumeX, RefreshCw } from 'lucide-react';

type SpecMode = 'bars' | 'line' | 'waterfall';
type TunerPreset = 'chromatic' | 'guitar' | 'dropd' | 'dadgad' | 'bass4' | 'bass5';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const TUNER_STRINGS: Record<TunerPreset, string[]> = {
  chromatic: [],
  guitar: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  dropd: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  dadgad: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'],
  bass4: ['E1', 'A1', 'D2', 'G2'],
  bass5: ['B0', 'E1', 'A1', 'D2', 'G2'],
};

function autoCorrelate(buf: Float32Array, sampleRate: number): number {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.012) return -1;

  const size = buf.length;
  const maxLag = Math.floor(sampleRate / 45);
  const minLag = Math.floor(sampleRate / 1200);
  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag < Math.min(maxLag, size / 2); lag++) {
    let sum = 0;
    for (let i = 0; i < size / 2; i++) {
      sum += buf[i] * buf[i + lag];
    }
    if (sum > bestCorr) {
      bestCorr = sum;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : -1;
}

interface AnalyzerTunerViewProps {
  state: MixerState;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onSetRtaSource: (stripId: string) => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

export const AnalyzerTunerView: React.FC<AnalyzerTunerViewProps> = ({
  state,
  subscribeMeters,
  onSetRtaSource,
  onChangeParam,
}) => {
  const [subView, setSubView] = useState<'analyzer' | 'tuner'>('analyzer');
  const [specMode, setSpecMode] = useState<SpecMode>('bars');
  const [useMic, setUseMic] = useState(false);
  const [peakHoldOn, setPeakHoldOn] = useState(true);
  const [splLimit, setSplLimit] = useState(98);
  const [splNow, setSplNow] = useState(82.4);
  const [splMax, setSplMax] = useState(86.0);

  // Tuner state
  const [tunerPreset, setTunerPreset] = useState<TunerPreset>('guitar');
  const [a4Hz, setA4Hz] = useState(440);
  const [tunerChannelId, setTunerChannelId] = useState('ch/07');
  const [detectedFreq, setDetectedFreq] = useState<number>(110.2);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const peaksRef = useRef<Float32Array>(new Float32Array(100));
  const rtaRef = useRef<number[]>(new Array(100).fill(0));
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  // Subscribe to XR18 RTA stream
  useEffect(() => {
    return subscribeMeters((frame) => {
      if (!useMic) {
        rtaRef.current = frame.rta;
        const avg = frame.rta.reduce((a, b) => a + b, 0) / Math.max(1, frame.rta.length);
        const estSpl = 58 + avg * 46;
        setSplNow(estSpl);
        setSplMax((prev) => Math.max(prev, estSpl));
      }
    });
  }, [subscribeMeters, useMic]);

  // Optional local microphone capture for real room FFT & real guitar/vocal tuner
  useEffect(() => {
    if (!useMic) {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
      return;
    }

    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0.72;
        src.connect(analyser);
        analyserRef.current = analyser;
      })
      .catch(() => {
        setUseMic(false);
      });

    return () => {
      cancelled = true;
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [useMic]);

  // 30fps render loop for Analyzer + Tuner
  useEffect(() => {
    let raf = 0;
    const freqBuf = new Uint8Array(2048);
    const timeBuf = new Float32Array(4096);

    const draw = () => {
      raf = requestAnimationFrame(draw);

      if (useMic && analyserRef.current && audioCtxRef.current) {
        analyserRef.current.getByteFrequencyData(freqBuf);
        const sr = audioCtxRef.current.sampleRate;
        const bins = freqBuf.length;
        const nextRta = new Array<number>(100);
        let energySum = 0;
        for (let i = 0; i < 100; i++) {
          const hz = eqFreqNormToHz(i / 99);
          const bin = Math.min(bins - 1, Math.max(0, Math.round((hz / (sr / 2)) * bins)));
          const val = freqBuf[bin] / 255;
          nextRta[i] = val;
          energySum += val;
        }
        rtaRef.current = nextRta;
        const estSpl = 52 + (energySum / 100) * 55;
        setSplNow(estSpl);
        setSplMax((prev) => Math.max(prev, estSpl));

        if (subView === 'tuner') {
          analyserRef.current.getFloatTimeDomainData(timeBuf);
          const f = autoCorrelate(timeBuf, sr);
          if (f > 40 && f < 1400) setDetectedFreq(f);
        }
      } else if (subView === 'tuner') {
        // Gentle simulated tuning drift around A2 (110Hz) when in demo mode without mic
        const t = performance.now() / 1000;
        setDetectedFreq(110 + Math.sin(t * 0.9) * 1.4);
      }

      if (subView !== 'analyzer') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const W = Math.max(320, Math.floor(rect.width));
      const H = Math.max(220, Math.floor(rect.height));
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      const rta = rtaRef.current;
      const peaks = peaksRef.current;
      for (let i = 0; i < 100; i++) {
        peaks[i] = Math.max(rta[i] ?? 0, peaks[i] * 0.992);
      }

      const padL = 36;
      const padR = 14;
      const padT = 14;
      const padB = 26;
      const pw = W - padL - padR;
      const ph = H - padT - padB;

      if (specMode === 'waterfall') {
        if (!waterfallRef.current) {
          waterfallRef.current = document.createElement('canvas');
        }
        const wf = waterfallRef.current;
        if (wf.width !== Math.floor(pw) || wf.height !== Math.floor(ph)) {
          wf.width = Math.floor(pw);
          wf.height = Math.floor(ph);
        }
        const wctx = wf.getContext('2d');
        if (wctx) {
          // Shift down by 2px
          wctx.drawImage(wf, 0, 2);
          const colW = wf.width / 100;
          for (let i = 0; i < 100; i++) {
            const v = Math.max(0, Math.min(1, rta[i] ?? 0));
            const hue = 220 - v * 210; // deep blue -> cyan -> yellow -> red
            const light = 8 + v * 52;
            wctx.fillStyle = `hsl(${hue}, 95%, ${light}%)`;
            wctx.fillRect(i * colW, 0, Math.ceil(colW), 2);
          }
          ctx.fillStyle = '#070a11';
          ctx.fillRect(0, 0, W, H);
          ctx.drawImage(wf, padL, padT);
        }
      } else {
        ctx.fillStyle = '#070a11';
        ctx.fillRect(0, 0, W, H);

        // Grid
        ctx.strokeStyle = 'rgba(148,163,184,0.1)';
        ctx.lineWidth = 1;
        for (let g = 0; g <= 6; g++) {
          const y = padT + (g / 6) * ph;
          ctx.beginPath();
          ctx.moveTo(padL, y);
          ctx.lineTo(padL + pw, y);
          ctx.stroke();
        }

        if (specMode === 'bars') {
          const barW = pw / 100;
          const grad = ctx.createLinearGradient(0, padT, 0, padT + ph);
          grad.addColorStop(0, '#ef4444');
          grad.addColorStop(0.25, '#f59e0b');
          grad.addColorStop(0.55, '#22d3ee');
          grad.addColorStop(1, '#1d4ed8');
          ctx.fillStyle = grad;

          for (let i = 0; i < 100; i++) {
            const h = (rta[i] ?? 0) * ph;
            ctx.fillRect(padL + i * barW, padT + ph - h, Math.max(1.5, barW - 1.5), h);
            if (peakHoldOn) {
              const py = padT + ph - peaks[i] * ph;
              ctx.fillStyle = '#f8fafc';
              ctx.fillRect(padL + i * barW, py - 1.5, Math.max(1.5, barW - 1.5), 1.5);
              ctx.fillStyle = grad;
            }
          }
        } else {
          // Smooth line mode
          ctx.beginPath();
          for (let i = 0; i < 100; i++) {
            const x = padL + (i / 99) * pw;
            const y = padT + ph - (rta[i] ?? 0) * ph;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2.2;
          ctx.shadowColor = 'rgba(34,211,238,0.6)';
          ctx.shadowBlur = 8;
          ctx.stroke();
          ctx.shadowBlur = 0;

          if (peakHoldOn) {
            ctx.beginPath();
            for (let i = 0; i < 100; i++) {
              const x = padL + (i / 99) * pw;
              const y = padT + ph - peaks[i] * ph;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = 'rgba(245,158,11,0.7)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
        }
      }

      // Frequency labels
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      for (const hz of [30, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]) {
        const x = padL + (Math.log10(hz / 20) / 3) * pw;
        ctx.fillText(formatHz(hz), x, H - 8);
      }

      ctx.restore();
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [specMode, peakHoldOn, useMic, subView]);

  // Tuner note math
  const midiFloat = 69 + 12 * Math.log2(Math.max(20, detectedFreq) / a4Hz);
  const midiNote = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midiNote) * 100);
  const noteName = NOTE_NAMES[((midiNote % 12) + 12) % 12];
  const octave = Math.floor(midiNote / 12) - 1;
  const inTune = Math.abs(cents) <= 4;

  const tunerStrip = state.channels.find((c) => c.id === tunerChannelId);
  const splOver = splNow >= splLimit;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10] p-4 gap-3 overflow-y-auto">
      {/* Top Controls Bar */}
      <div className="console-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('analyzer')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              subView === 'analyzer'
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Analizzatore &amp; Fonometro
          </button>
          <button
            type="button"
            onClick={() => setSubView('tuner')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
              subView === 'tuner'
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
          >
            Accordatore Stroboscopico
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setUseMic((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border cursor-pointer ${
              useMic
                ? 'bg-emerald-600/25 text-emerald-300 border-emerald-400/50'
                : 'bg-[#121724] text-slate-300 border-white/10 hover:text-white'
            }`}
          >
            {useMic ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            {useMic ? 'Microfono Dispositivo ON' : 'Usa Mic PC / iPad'}
          </button>

          {!useMic && subView === 'analyzer' && (
            <select
              value={state.rtaSource}
              onChange={(e) => onSetRtaSource(e.target.value)}
              className="h-8 px-2.5 rounded-lg bg-[#070a10] border border-white/15 text-xs text-cyan-300 font-semibold"
            >
              <option value="lr">XR18: MAIN LR</option>
              {state.channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  XR18: {ch.index.toString().padStart(2, '0')} · {ch.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {subView === 'analyzer' ? (
        <div className="flex-1 flex flex-col gap-3 min-h-0">
          {/* Analyzer mode & SPL Bar */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-3 console-panel rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ['bars', 'Barre RTA'],
                    ['line', 'Linea FFT'],
                    ['waterfall', 'Spettrogramma'],
                  ] as Array<[SpecMode, string]>
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSpecMode(m)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                      specMode === m
                        ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                        : 'bg-[#0b0f18] text-slate-400 border-white/10'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPeakHoldOn((p) => !p)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer ${
                    peakHoldOn
                      ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                      : 'bg-[#0b0f18] text-slate-400 border-white/10'
                  }`}
                >
                  Peak Hold
                </button>
                <button
                  type="button"
                  onClick={() => {
                    peaksRef.current.fill(0);
                    setSplMax(splNow);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-[#131926] text-slate-300 border border-white/10 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" /> Reset Picchi
                </button>
              </div>
            </div>

            {/* SPL Meter Widget */}
            <div
              className={`rounded-xl px-4 py-2 border flex items-center justify-between ${
                splOver
                  ? 'bg-red-950/60 border-red-500/60 shadow-[0_0_20px_rgba(239,68,68,0.3)]'
                  : 'console-panel'
              }`}
            >
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                  Fonometro dB(A)
                </div>
                <div className={`text-2xl font-mono-num font-bold leading-tight ${splOver ? 'text-red-400' : 'text-cyan-300'}`}>
                  {splNow.toFixed(1)}
                </div>
              </div>
              <div className="text-right text-[10px] font-mono-num text-slate-400">
                <div>MAX: <span className="text-white">{splMax.toFixed(1)}</span></div>
                <div className="flex items-center gap-1 mt-1">
                  <span>LIM:</span>
                  <input
                    type="number"
                    value={splLimit}
                    onChange={(e) => setSplLimit(Number(e.target.value))}
                    className="w-11 bg-[#070a10] border border-white/15 rounded px-1 text-center text-white"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Full-height Spectrum Canvas */}
          <div className="flex-1 min-h-[320px] rounded-2xl overflow-hidden border border-white/10 shadow-2xl">
            <canvas ref={canvasRef} className="w-full h-full block" />
          </div>
        </div>
      ) : (
        /* Strobe Tuner Panel */
        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-2xl console-panel rounded-2xl p-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={tunerPreset}
                  onChange={(e) => setTunerPreset(e.target.value as TunerPreset)}
                  className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-semibold text-white"
                >
                  <option value="chromatic">Cromatico</option>
                  <option value="guitar">Chitarra Standard (EADGBE)</option>
                  <option value="dropd">Chitarra Drop D</option>
                  <option value="dadgad">Chitarra DADGAD</option>
                  <option value="bass4">Basso 4 Corde</option>
                  <option value="bass5">Basso 5 Corde</option>
                </select>
                <div className="flex items-center gap-1.5 bg-[#070a10] px-2.5 h-9 rounded-lg border border-white/15 text-xs">
                  <span className="text-slate-400">A4:</span>
                  <input
                    type="number"
                    min={430}
                    max={450}
                    value={a4Hz}
                    onChange={(e) => setA4Hz(Number(e.target.value))}
                    className="w-12 bg-transparent font-mono-num text-cyan-300 font-bold focus:outline-none"
                  />
                  <span className="text-slate-500">Hz</span>
                </div>
              </div>

              {/* Channel Auto-Mute button */}
              <div className="flex items-center gap-2">
                <select
                  value={tunerChannelId}
                  onChange={(e) => setTunerChannelId(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-[#070a10] border border-white/15 text-xs text-slate-200"
                >
                  {state.channels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name}
                    </option>
                  ))}
                </select>
                {tunerStrip && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeParam(
                        tunerStrip.id,
                        'on',
                        !tunerStrip.on,
                        `Tuner Mute ${tunerStrip.name}`,
                      )
                    }
                    className={`h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
                      !tunerStrip.on
                        ? 'bg-red-600 text-white border-red-400 shadow-[0_0_12px_rgba(239,68,68,0.5)]'
                        : 'bg-[#141a27] text-slate-300 border-white/10 hover:text-white'
                    }`}
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    {tunerStrip.on ? 'Muta Canale' : 'CANALE MUTATO'}
                  </button>
                )}
              </div>
            </div>

            {/* Big Note Readout */}
            <div className="py-4 flex flex-col items-center gap-2 bg-[#070a10] rounded-2xl border border-white/[0.08]">
              <div
                className={`text-7xl font-mono-num font-bold tracking-tight transition-colors ${
                  inTune ? 'text-emerald-400 drop-shadow-[0_0_24px_rgba(52,211,153,0.6)]' : 'text-white'
                }`}
              >
                {noteName}
                <span className="text-2xl text-slate-400 align-top ml-1">{octave}</span>
              </div>
              <div className="text-xs font-mono-num text-slate-400">
                {detectedFreq.toFixed(1)} Hz ·{' '}
                <span className={inTune ? 'text-emerald-400 font-bold' : 'text-amber-300'}>
                  {cents > 0 ? `+${cents}` : cents} cent
                </span>
              </div>

              {/* Strobe & Needle bar (-50 .. +50 cents) */}
              <div className="w-full max-w-md px-6 mt-3">
                <div className="relative h-8 rounded-full bg-[#101623] border border-white/10 overflow-hidden flex items-center">
                  {/* Center target zone */}
                  <div className="absolute left-1/2 -translate-x-1/2 w-6 h-full bg-emerald-500/20 border-x border-emerald-400/40" />
                  {/* Moving needle */}
                  <div
                    className={`absolute top-1 bottom-1 w-2.5 rounded-full transition-[left] duration-75 ${
                      inTune
                        ? 'bg-emerald-400 shadow-[0_0_14px_#34d399]'
                        : 'bg-amber-400 shadow-[0_0_12px_#f59e0b]'
                    }`}
                    style={{
                      left: `calc(${Math.max(4, Math.min(96, 50 + cents))}% - 5px)`,
                    }}
                  />
                </div>
                <div className="flex justify-between text-[10px] font-mono-num text-slate-500 mt-1">
                  <span>-50♭</span>
                  <span className={inTune ? 'text-emerald-400 font-bold' : ''}>ACCORDATO</span>
                  <span>+50♯</span>
                </div>
              </div>
            </div>

            {/* String Reference Chips */}
            {TUNER_STRINGS[tunerPreset].length > 0 && (
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {TUNER_STRINGS[tunerPreset].map((s) => (
                  <span
                    key={s}
                    className={`px-3 py-1 rounded-lg text-xs font-mono-num font-bold border ${
                      `${noteName}${octave}` === s
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/60'
                        : 'bg-[#0b0f18] text-slate-400 border-white/10'
                    }`}
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
