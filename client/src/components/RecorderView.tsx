import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type MixerState,
  type RecorderStatus,
  type RecordingSession,
  XR18_COLORS, tr, getLocale } from '@aura18/shared';
import {
  Disc,
  Square,
  Play,
  Pause,
  RotateCcw,
  FolderOpen,
  Trash2,
  Sparkles,
  Usb,
  Mic,
  Flag,
  Repeat,
  Download,
  RefreshCw,
  HardDrive,
} from 'lucide-react';
import { ChannelIcon } from './ChannelIcon';

interface RecorderViewProps {
  state: MixerState;
  recorderStatus: RecorderStatus;
  sessions: RecordingSession[];
  onUpdateSessions: (next: RecordingSession[]) => void;
  onSendBinaryPcm: (packet: ArrayBuffer) => void;
  onSetUsbMode: (usbMode: boolean) => void;
}

type CaptureTopology = 'multichannel' | 'wdm_pairs';

/** Inline AudioWorklet code converting N input channels into compact planar Int16LE packets */
const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.usbChannels = opts.usbChannels || [1, 2];
    this.blockSize = 4096;
    this.buffers = this.usbChannels.map(() => new Int16Array(this.blockSize));
    this.peaks = new Float32Array(this.usbChannels.length);
    this.writePos = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const frames = input[0].length;
    const chCount = this.usbChannels.length;

    for (let f = 0; f < frames; f++) {
      for (let c = 0; c < chCount; c++) {
        const chArr = input[c] || input[0];
        const s = chArr ? chArr[f] : 0;
        const abs = s < 0 ? -s : s;
        if (abs > this.peaks[c]) this.peaks[c] = abs;
        const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
        this.buffers[c][this.writePos] = (clamped * 32767) | 0;
      }
      this.writePos++;

      if (this.writePos >= this.blockSize) {
        const pad = chCount % 2 === 1 ? 1 : 0;
        const headerLen = 6 + chCount + pad;
        const bytesPerTrack = this.blockSize * 2;
        const ab = new ArrayBuffer(headerLen + chCount * bytesPerTrack);
        const dv = new DataView(ab);
        dv.setUint16(0, chCount, true);
        dv.setUint32(2, this.blockSize, true);
        for (let c = 0; c < chCount; c++) {
          dv.setUint8(6 + c, this.usbChannels[c]);
          new Int16Array(ab, headerLen + c * bytesPerTrack, this.blockSize).set(this.buffers[c]);
        }
        const peaksSnap = Array.from(this.peaks);
        this.peaks.fill(0);
        this.port.postMessage({ packet: ab, usbChannels: this.usbChannels, peaks: peaksSnap }, [ab]);
        this.writePos = 0;
      }
    }
    return true;
  }
}
registerProcessor('aura18-pcm-capture', PcmCaptureProcessor);
`;

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (hh > 0) {
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 ** 2)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export const RecorderView: React.FC<RecorderViewProps> = ({
  state,
  recorderStatus,
  sessions,
  onUpdateSessions,
  onSendBinaryPcm,
  onSetUsbMode,
}) => {
  const [sessionName, setSessionName] = useState(() => {
    const d = new Date();
    return `Live_${d.toISOString().slice(0, 10)}`;
  });
  const [sampleRate, setSampleRate] = useState<48000 | 44100>(48000);
  const [topology, setTopology] = useState<CaptureTopology>('multichannel');
  const [armed, setArmed] = useState<number[]>(() => Array.from({ length: 18 }, (_, i) => i + 1));
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedInputId, setSelectedInputId] = useState<string>('default');
  const [selectedOutputId, setSelectedOutputId] = useState<string>('default');
  const [wdmPairDevices, setWdmPairDevices] = useState<string[]>(new Array(9).fill(''));
  const [livePeaks, setLivePeaks] = useState<number[]>(new Array(18).fill(0));
  const [recError, setRecError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Virtual Soundcheck Playback Deck State
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    sessions[0]?.id ?? null,
  );
  const [vscPlaying, setVscPlaying] = useState(false);
  const [vscTime, setVscTime] = useState(0);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [mutedTracks, setMutedTracks] = useState<Set<number>>(new Set());
  const [soloTracks, setSoloTracks] = useState<Set<number>>(new Set());
  const [routeUsbMultichannel, setRouteUsbMultichannel] = useState<boolean>(false);

  const captureContextsRef = useRef<AudioContext[]>([]);
  const captureStreamsRef = useRef<MediaStream[]>([]);

  const vscAudioElsRef = useRef<Map<number, HTMLAudioElement>>(new Map());
  const vscPlayCtxRef = useRef<AudioContext | null>(null);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId],
  );

  const usbReturnCount = state.channels.filter((c) => c.preamp?.usbReturn).length;

  const refreshAudioDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const ins = list.filter((d) => d.kind === 'audioinput');
      const outs = list.filter((d) => d.kind === 'audiooutput');
      setAudioInputs(ins);
      setAudioOutputs(outs);

      // Auto-match Behringer XR18 / X-USB devices if found!
      const xrIn = ins.find((d) => /(xr18|x18|x-air|x-usb|behringer)/i.test(d.label));
      if (xrIn && selectedInputId === 'default') setSelectedInputId(xrIn.deviceId);
      const xrOut = outs.find((d) => /(xr18|x18|x-air|x-usb|behringer)/i.test(d.label));
      if (xrOut && selectedOutputId === 'default') setSelectedOutputId(xrOut.deviceId);

      // Auto-populate WDM stereo pairs (1-2, 3-4 .. 17-18) if Windows exposes them
      const guessedPairs = Array.from({ length: 9 }, (_, idx) => {
        const chA = idx * 2 + 1;
        const chB = chA + 1;
        const re = new RegExp(`(${chA}\\s*[-/]\\s*${chB}|0?${chA}-0?${chB})`, 'i');
        return ins.find((d) => re.test(d.label))?.deviceId ?? '';
      });
      if (guessedPairs.some(Boolean)) {
        setWdmPairDevices(guessedPairs);
      }
    } catch {
      // Browser permission not granted yet
    }
  };

  useEffect(() => {
    refreshAudioDevices();
    fetch('/api/recorder')
      .then((r) => r.json())
      .then((d) => {
        if (d.sessions) onUpdateSessions(d.sessions);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [sessions, selectedSessionId]);

  const stopAudioCaptureHardware = () => {
    for (const st of captureStreamsRef.current) {
      st.getTracks().forEach((t) => t.stop());
    }
    captureStreamsRef.current = [];
    for (const ctx of captureContextsRef.current) {
      ctx.close().catch(() => {});
    }
    captureContextsRef.current = [];
  };

  useEffect(() => () => stopAudioCaptureHardware(), []);

  const handleStartRecording = async () => {
    setRecError(null);
    if (armed.length === 0) {
      setRecError(tr("Seleziona almeno un canale da armare (1–18)."));
      return;
    }

    try {
      const sortedArmed = [...armed].sort((a, b) => a - b);
      const blobUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'application/javascript' }));

      if (topology === 'wdm_pairs') {
        // Open each configured Windows WDM stereo pair simultaneously
        let openedAny = false;
        for (let pairIdx = 0; pairIdx < 9; pairIdx++) {
          const chL = pairIdx * 2 + 1;
          const chR = chL + 1;
          const pairChs = sortedArmed.filter((c) => c === chL || c === chR);
          const devId = wdmPairDevices[pairIdx];
          if (pairChs.length === 0 || !devId) continue;

          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: { exact: devId },
              channelCount: { ideal: 2 },
              sampleRate: { ideal: sampleRate },
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
          captureStreamsRef.current.push(stream);
          const ctx = new AudioContext({ sampleRate });
          captureContextsRef.current.push(ctx);
          await ctx.audioWorklet.addModule(blobUrl);

          const src = ctx.createMediaStreamSource(stream);
          const worklet = new AudioWorkletNode(ctx, 'aura18-pcm-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 0,
            channelCount: 2,
            channelCountMode: 'explicit',
            processorOptions: { usbChannels: pairChs },
          });
          worklet.port.onmessage = (ev) => {
            const { packet, usbChannels, peaks } = ev.data as {
              packet: ArrayBuffer;
              usbChannels: number[];
              peaks: number[];
            };
            onSendBinaryPcm(packet);
            setLivePeaks((prev) => {
              const copy = [...prev];
              usbChannels.forEach((ch, idx) => {
                copy[ch - 1] = peaks[idx] ?? 0;
              });
              return copy;
            });
          };
          src.connect(worklet);
          openedAny = true;
        }
        if (!openedAny) {
          URL.revokeObjectURL(blobUrl);
          setRecError(tr("Seleziona almeno una coppia ingresso WDM o usa la modalità Multicanale."));
          return;
        }
      } else {
        // Single Multichannel Audio Interface (up to 18 discrete USB channels)
        const maxCh = Math.max(...sortedArmed);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            ...(selectedInputId !== 'default' ? { deviceId: { exact: selectedInputId } } : {}),
            channelCount: { ideal: Math.max(2, maxCh) },
            sampleRate: { ideal: sampleRate },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        captureStreamsRef.current.push(stream);
        await refreshAudioDevices();

        const ctx = new AudioContext({ sampleRate });
        captureContextsRef.current.push(ctx);
        await ctx.audioWorklet.addModule(blobUrl);

        const src = ctx.createMediaStreamSource(stream);
        const worklet = new AudioWorkletNode(ctx, 'aura18-pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 0,
          channelCount: Math.max(2, src.channelCount, maxCh),
          channelCountMode: 'explicit',
          processorOptions: { usbChannels: sortedArmed },
        });
        worklet.port.onmessage = (ev) => {
          const { packet, usbChannels, peaks } = ev.data as {
            packet: ArrayBuffer;
            usbChannels: number[];
            peaks: number[];
          };
          onSendBinaryPcm(packet);
          setLivePeaks((prev) => {
            const copy = [...prev];
            usbChannels.forEach((ch, idx) => {
              copy[ch - 1] = peaks[idx] ?? 0;
            });
            return copy;
          });
        };
        src.connect(worklet);
      }

      URL.revokeObjectURL(blobUrl);

      // Start WAV files on server
      const r = await fetch('/api/recorder/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: sessionName,
          armedUsbChannels: sortedArmed,
          sampleRate,
        }),
      });
      const d = await r.json();
      if (d.sessions) onUpdateSessions(d.sessions);
      if (d.session) setSelectedSessionId(d.session.id);
    } catch (err) {
      stopAudioCaptureHardware();
      setRecError(
        tr("Impossibile aprire l'ingresso audio USB: {v0}", { v0: err instanceof Error ? err.message : String(err) }),
      );
    }
  };

  const handleStopRecording = async () => {
    stopAudioCaptureHardware();
    setLivePeaks(new Array(18).fill(0));
    const r = await fetch('/api/recorder/stop', { method: 'POST' });
    const d = await r.json();
    if (d.sessions) onUpdateSessions(d.sessions);
    if (d.session) {
      setSelectedSessionId(d.session.id);
      setNotice(tr("Registrazione salvata: {length} file WAV pronti!", { length: d.session.tracks.length }));
      window.setTimeout(() => setNotice(null), 3200);
    }
  };

  const handleStampMarker = async () => {
    const lbl = window.prompt(tr("Nome marker / momento (es. Assolo Chitarra, Brano 4):"), tr("Highlight"));
    if (!lbl) return;
    const r = await fetch('/api/recorder/marker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: lbl }),
    });
    const d = await r.json();
    if (d.sessions) onUpdateSessions(d.sessions);
  };

  const handleGenerateDemoTake = async () => {
    const r = await fetch('/api/recorder/demo', { method: 'POST' });
    const d = await r.json();
    if (d.sessions) onUpdateSessions(d.sessions);
    if (d.session) {
      setSelectedSessionId(d.session.id);
      setNotice(tr("Generata sessione Demo a 18 tracce WAV su disco! Premi Play nel Soundcheck Virtuale."));
      window.setTimeout(() => setNotice(null), 3500);
    }
  };

  // --- Virtual Soundcheck Multi-Stem Synchronized Playback Engine ---
  const teardownVscPlayer = () => {
    for (const el of vscAudioElsRef.current.values()) {
      el.pause();
      el.src = '';
    }
    vscAudioElsRef.current.clear();
    vscPlayCtxRef.current?.close().catch(() => {});
    vscPlayCtxRef.current = null;
    setVscPlaying(false);
    setVscTime(0);
  };

  useEffect(() => {
    teardownVscPlayer();
    setLoopA(null);
    setLoopB(null);
    setLoopEnabled(false);
  }, [selectedSession?.id, routeUsbMultichannel, selectedOutputId]);

  useEffect(() => () => teardownVscPlayer(), []);

  // Update track mute/solo gains dynamically during playback
  useEffect(() => {
    const hasSolo = soloTracks.size > 0;
    for (const [usbCh, el] of vscAudioElsRef.current.entries()) {
      const audible = hasSolo ? soloTracks.has(usbCh) : !mutedTracks.has(usbCh);
      el.muted = !audible;
    }
  }, [mutedTracks, soloTracks]);

  const ensureVscGraphLoaded = async (): Promise<HTMLAudioElement[]> => {
    if (!selectedSession) return [];
    if (vscAudioElsRef.current.size > 0) {
      return Array.from(vscAudioElsRef.current.values());
    }

    const ctx = new AudioContext({ sampleRate: selectedSession.sampleRate || 48000 });
    vscPlayCtxRef.current = ctx;

    // Optional sink routing to XR18 USB device
    const sinkable = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (selectedOutputId !== 'default' && sinkable.setSinkId) {
      await sinkable.setSinkId(selectedOutputId).catch(() => {});
    }

    const maxOut = ctx.destination.maxChannelCount || 2;
    let merger: ChannelMergerNode | null = null;
    if (routeUsbMultichannel && maxOut >= 4) {
      ctx.destination.channelCount = Math.min(18, maxOut);
      ctx.destination.channelCountMode = 'explicit';
      ctx.destination.channelInterpretation = 'discrete';
      merger = ctx.createChannelMerger(ctx.destination.channelCount);
      merger.connect(ctx.destination);
    }

    const hasSolo = soloTracks.size > 0;
    const els: HTMLAudioElement[] = [];

    for (const trk of selectedSession.tracks) {
      const el = new Audio(
        `/api/recorder/audio/${encodeURIComponent(selectedSession.id)}/${encodeURIComponent(trk.fileName)}`,
      );
      el.crossOrigin = 'anonymous';
      el.preload = 'auto';
      const audible = hasSolo ? soloTracks.has(trk.usbChannel) : !mutedTracks.has(trk.usbChannel);
      el.muted = !audible;

      const mediaNode = ctx.createMediaElementSource(el);
      if (merger) {
        const destCh = Math.min(merger.numberOfInputs - 1, trk.usbChannel - 1);
        mediaNode.connect(merger, 0, destCh);
      } else {
        // Stereo preview mixdown (with natural pan from mixer state!)
        const panner = ctx.createStereoPanner();
        const strip = state.channels[trk.usbChannel - 1];
        panner.pan.value =
          trk.usbChannel === 17 ? -1 : trk.usbChannel === 18 ? 1 : strip ? (strip.pan - 0.5) * 1.6 : 0;
        const gain = ctx.createGain();
        gain.gain.value = 0.45;
        mediaNode.connect(panner);
        panner.connect(gain);
        gain.connect(ctx.destination);
      }

      vscAudioElsRef.current.set(trk.usbChannel, el);
      els.push(el);
    }

    return els;
  };

  const toggleVscPlay = async () => {
    if (!selectedSession) return;
    const els = await ensureVscGraphLoaded();
    if (!els.length) return;

    if (vscPlayCtxRef.current?.state === 'suspended') {
      await vscPlayCtxRef.current.resume();
    }

    if (vscPlaying) {
      els.forEach((e) => e.pause());
      setVscPlaying(false);
    } else {
      const targetTime = els[0].currentTime || 0;
      els.forEach((e) => {
        e.currentTime = targetTime;
      });
      await Promise.all(els.map((e) => e.play().catch(() => {})));
      setVscPlaying(true);
    }
  };

  const seekVsc = (sec: number) => {
    const clamped = Math.max(0, Math.min(selectedSession?.durationSec ?? 0, sec));
    setVscTime(clamped);
    for (const el of vscAudioElsRef.current.values()) {
      el.currentTime = clamped;
    }
  };

  // Sync VSC playhead & A-B Loop
  useEffect(() => {
    if (!vscPlaying) return;
    const id = window.setInterval(() => {
      const masterEl = vscAudioElsRef.current.values().next().value as HTMLAudioElement | undefined;
      if (!masterEl) return;
      const t = masterEl.currentTime;
      setVscTime(t);

      if (loopEnabled && loopA !== null && loopB !== null && loopB > loopA + 0.3 && t >= loopB) {
        seekVsc(loopA);
      } else if (masterEl.ended) {
        setVscPlaying(false);
      }
    }, 80);
    return () => clearInterval(id);
  }, [vscPlaying, loopEnabled, loopA, loopB, selectedSession?.durationSec]);

  const all18Tracks = useMemo(
    () => [
      ...state.channels.map((ch) => ({
        usbCh: ch.index,
        name: ch.name,
        icon: ch.icon,
        hex: ch.customColor || XR18_COLORS[ch.color]?.hex || '#06b6d4',
        usbReturn: Boolean(ch.preamp?.usbReturn),
      })),
      { usbCh: 17, name: tr("Main L"), icon: 'speaker' as const, hex: '#ef4444', usbReturn: false },
      { usbCh: 18, name: tr("Main R"), icon: 'speaker' as const, hex: '#ef4444', usbReturn: false },
    ],
    [state.channels],
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 bg-[#090b10] select-none">
      <div className="max-w-7xl mx-auto flex flex-col gap-4">
        {notice && (
          <div className="px-4 py-2.5 rounded-xl bg-emerald-950/80 border border-emerald-400/50 text-emerald-200 text-xs font-bold">
            {notice}
          </div>
        )}
        {recError && (
          <div className="px-4 py-2.5 rounded-xl bg-red-950/80 border border-red-400/50 text-red-200 text-xs font-bold">
            {recError}
          </div>
        )}

        {/* TOP: 18-CHANNEL RECORDER TRANSPORT & USB AUDIO CONFIG */}
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                  recorderStatus.recording
                    ? 'bg-red-600/25 border-red-400 text-red-400 animate-pulse shadow-[0_0_20px_rgba(239,68,68,0.45)]'
                    : 'bg-red-500/15 border-red-500/30 text-red-400'
                }`}
              >
                <Disc className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-white">
                  {tr("Registratore Multitraccia USB 18×18 & Virtual Soundcheck")}
                </h2>
                <p className="text-xs text-slate-400">
                  {tr("Registra fino a 18 file WAV mono separati pronti per Reaper/Cubase/Logic o riascolta il concerto dentro l'XR18 per fare i suoni senza la band.")}
                </p>
              </div>
            </div>

            {/* Quick XR18 Analog vs USB Return Switcher */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSetUsbMode(false)}
                className={`h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                  usbReturnCount === 0
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/60'
                    : 'bg-[#131926] text-slate-300 border-white/10 hover:text-white'
                }`}
                title={tr("Imposta tutti i 16 canali XR18 sui microfoni del palco (per suonare e registrare)")}
              >
                <Mic className="w-3.5 h-3.5" />
                {tr("XR18 → Mic Palco (")}{16 - usbReturnCount}/16)
              </button>
              <button
                type="button"
                onClick={() => onSetUsbMode(true)}
                className={`h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                  usbReturnCount === 16
                    ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60 shadow-[0_0_15px_rgba(6,182,212,0.25)]'
                    : 'bg-[#131926] text-slate-300 border-white/10 hover:text-white'
                }`}
                title={tr("Commuta tutti i 16 canali XR18 su ritorno USB per fare il Virtual Soundcheck")}
              >
                <Usb className="w-3.5 h-3.5" />
                {tr("XR18 → Virtual Soundcheck (")}{usbReturnCount}/16)
              </button>
            </div>
          </div>

          {/* Hardware Device & Transport Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 bg-[#080b12] p-3.5 rounded-xl border border-white/10 items-center">
            <div className="lg:col-span-3 flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {tr("Nome Sessione WAV")}
              </label>
              <input
                type="text"
                disabled={recorderStatus.recording}
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                className="h-9 px-3 rounded-lg bg-[#0d121d] border border-white/15 text-xs font-semibold text-white disabled:opacity-50"
              />
            </div>

            <div className="lg:col-span-4 flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {tr("Sorgente USB XR18")}
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={recorderStatus.recording}
                    onClick={() =>
                      setTopology((t) => (t === 'multichannel' ? 'wdm_pairs' : 'multichannel'))
                    }
                    className="text-[10px] text-cyan-400 hover:underline cursor-pointer"
                  >
                    {topology === 'multichannel' ? tr("Usa Coppie WDM (1-2..17-18)") : tr("Usa Singola 18ch")}
                  </button>
                  <button
                    type="button"
                    onClick={refreshAudioDevices}
                    className="text-slate-400 hover:text-white cursor-pointer"
                    title={tr("Aggiorna elenco schede audio USB")}
                  >
                    <RefreshCw className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {topology === 'multichannel' ? (
                <div className="flex gap-1.5">
                  <select
                    disabled={recorderStatus.recording}
                    value={selectedInputId}
                    onChange={(e) => setSelectedInputId(e.target.value)}
                    className="flex-1 h-9 px-2.5 rounded-lg bg-[#0d121d] border border-white/15 text-xs text-slate-200 truncate"
                  >
                    <option value="default">{tr("Ingresso USB Predefinito (X-USB / XR18)")}</option>
                    {audioInputs.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || tr("Ingresso USB {v0}", { v0: i + 1 })}
                      </option>
                    ))}
                  </select>
                  <select
                    disabled={recorderStatus.recording}
                    value={sampleRate}
                    onChange={(e) => setSampleRate(Number(e.target.value) as 48000 | 44100)}
                    className="w-24 h-9 px-2 rounded-lg bg-[#0d121d] border border-white/15 text-xs font-mono-num text-cyan-300"
                  >
                    <option value={48000}>{tr("48 kHz")}</option>
                    <option value={44100}>{tr("44.1 kHz")}</option>
                  </select>
                </div>
              ) : (
                <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-400/30 rounded-lg px-2.5 py-1.5">
                  {tr("Modalità Coppie WDM Windows attiva (mappa sotto le coppie IN 1-2 … 17-18)")}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center justify-end gap-2.5">
              <div className="px-3 h-10 rounded-xl bg-[#05070c] border border-white/10 flex items-center gap-3 font-mono-num">
                <span
                  className={`text-base font-extrabold ${
                    recorderStatus.recording ? 'text-red-400' : 'text-slate-300'
                  }`}
                >
                  {formatDuration(recorderStatus.elapsedSec)}
                </span>
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                  {formatBytes(recorderStatus.totalBytesWritten)}
                </span>
              </div>

              {!recorderStatus.recording ? (
                <button
                  type="button"
                  onClick={handleStartRecording}
                  className="h-10 px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black tracking-wider flex items-center gap-2 shadow-[0_0_20px_rgba(239,68,68,0.45)] cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-white" />
                  AVVIA REC ({armed.length} CH)
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleStampMarker}
                    className="h-10 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" /> {tr("+ Marker")}
                  </button>
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="h-10 px-5 rounded-xl bg-slate-100 hover:bg-white text-slate-950 text-xs font-black tracking-wider flex items-center gap-2 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current text-red-600" />
                    {tr('STOP & SALVA WAV')}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Optional Windows WDM Stereo Pairs Mapper */}
          {topology === 'wdm_pairs' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-[#070a11] p-3 rounded-xl border border-white/10">
              {Array.from({ length: 9 }, (_, idx) => {
                const a = idx * 2 + 1;
                const b = a + 1;
                return (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono-num font-bold text-cyan-300 w-14 shrink-0">
                      IN {a}-{b}:
                    </span>
                    <select
                      disabled={recorderStatus.recording}
                      value={wdmPairDevices[idx] ?? ''}
                      onChange={(e) =>
                        setWdmPairDevices((prev) =>
                          prev.map((v, i) => (i === idx ? e.target.value : v)),
                        )
                      }
                      className="flex-1 h-7 px-2 rounded bg-[#0e1422] border border-white/10 text-[11px] text-slate-200 truncate"
                    >
                      <option value="">{tr("-- Non connessa --")}</option>
                      {audioInputs.map((d, di) => (
                        <option key={d.deviceId || di} value={d.deviceId}>
                          {d.label || tr("Input {v0}", { v0: di + 1 })}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          )}

          {/* 18-Track Arming Matrix */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-300">
                {tr("Tracce Armate (")}{armed.length} {tr("su 18) — i cambi brano in Scaletta creano marker automatici!")}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={recorderStatus.recording}
                  onClick={() => setArmed(Array.from({ length: 18 }, (_, i) => i + 1))}
                  className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] text-[11px] font-semibold text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  {tr("Tutti 1–18")}
                </button>
                <button
                  type="button"
                  disabled={recorderStatus.recording}
                  onClick={() => setArmed(Array.from({ length: 16 }, (_, i) => i + 1))}
                  className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] text-[11px] font-semibold text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  {tr("Solo Canali 1–16")}
                </button>
                <button
                  type="button"
                  disabled={recorderStatus.recording}
                  onClick={() => setArmed([17, 18])}
                  className="px-2.5 py-1 rounded-lg bg-[#141b2b] hover:bg-[#1c263c] text-[11px] font-semibold text-slate-200 cursor-pointer disabled:opacity-40"
                >
                  {tr("Solo Stereo 17–18")}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-1.5">
              {all18Tracks.map((trk) => {
                const isArmed = armed.includes(trk.usbCh);
                const pk = livePeaks[trk.usbCh - 1] ?? 0;
                return (
                  <button
                    key={trk.usbCh}
                    type="button"
                    disabled={recorderStatus.recording}
                    onClick={() =>
                      setArmed((prev) =>
                        prev.includes(trk.usbCh)
                          ? prev.filter((x) => x !== trk.usbCh)
                          : [...prev, trk.usbCh],
                      )
                    }
                    className={`p-2 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-1.5 ${
                      isArmed
                        ? 'bg-red-950/25 border-red-500/45'
                        : 'bg-[#0b0f18] border-white/[0.06] opacity-55 hover:opacity-85'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[9px] font-mono-num font-bold text-slate-400">
                        USB {String(trk.usbCh).padStart(2, '0')}
                      </span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isArmed ? 'bg-red-500 shadow-[0_0_6px_#ef4444]' : 'bg-slate-700'
                        }`}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span style={{ color: trk.hex }}>
                        {trk.icon && trk.icon !== 'none' ? (
                          <ChannelIcon icon={trk.icon} className="w-3.5 h-3.5" />
                        ) : null}
                      </span>
                      <span className="text-[11px] font-bold text-white truncate">{trk.name}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#06080d] overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500 transition-[width] duration-75"
                        style={{ width: `${Math.min(100, pk * 100)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* BOTTOM: ARCHIVE + 18-TRACK VIRTUAL SOUNDCHECK DECK */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Recorded Sessions List */}
          <div className="lg:col-span-4 console-panel rounded-2xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">{tr("Archivio Registrazioni (")}{sessions.length})</h3>
              <button
                type="button"
                onClick={handleGenerateDemoTake}
                className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/45 text-[11px] font-bold text-cyan-200 flex items-center gap-1 cursor-pointer"
                title={tr("Genera subito una registrazione Demo reale a 18 file WAV su disco per provare il Soundcheck Virtuale oggi stesso!")}
              >
                <Sparkles className="w-3 h-3 text-cyan-300" />
                {tr("Genera Demo 18 WAV")}
              </button>
            </div>

            {sessions.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
                {tr("Nessuna registrazione su disco. Premi")} <strong>{tr("Genera Demo 18 WAV")}</strong> {tr("qui sopra per collaudare subito il player multitraccia!")}
              </div>
            ) : (
              <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto pr-1">
                {sessions.map((s) => {
                  const active = selectedSession?.id === s.id;
                  return (
                    <div
                      key={s.id}
                      onClick={() => setSelectedSessionId(s.id)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                        active
                          ? 'bg-cyan-500/15 border-cyan-400/60'
                          : 'bg-[#0b0f18] border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white truncate">{s.name}</span>
                        <span className="text-[10px] font-mono-num text-cyan-300 shrink-0">
                          {s.tracks.length} WAV · {formatDuration(s.durationSec)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-400">
                        <span>
                          {new Date(s.createdAt).toLocaleString(getLocale())} · {formatBytes(s.totalBytes)}
                        </span>
                        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() =>
                              fetch(`/api/recorder/sessions/${encodeURIComponent(s.id)}/open-folder`, {
                                method: 'POST',
                              })
                            }
                            className="p-1 text-slate-300 hover:text-cyan-300 cursor-pointer"
                            title={tr("Apri cartella file WAV in Esplora Risorse di Windows")}
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(tr("Eliminare la sessione \"{name}\" e i file WAV?", { name: s.name }))) return;
                              const r = await fetch(
                                `/api/recorder/sessions/${encodeURIComponent(s.id)}`,
                                { method: 'DELETE' },
                              );
                              const d = await r.json();
                              if (d.sessions) onUpdateSessions(d.sessions);
                            }}
                            className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                            title={tr("Elimina sessione")}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: 18-Track Virtual Soundcheck Deck */}
          <div className="lg:col-span-8 console-panel rounded-2xl p-4 flex flex-col gap-4">
            {!selectedSession ? (
              <div className="flex-1 flex items-center justify-center text-xs text-slate-500 py-16">
                {tr("Seleziona o genera una sessione a sinistra per aprire il banco Virtual Soundcheck.")}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      {tr("Banco Soundcheck Virtuale ·")} <span className="text-cyan-300">{selectedSession.name}</span>
                    </h3>
                    <p className="text-[11px] text-slate-400 font-mono-num truncate max-w-xl">
                      {tr("Cartella WAV:")} {selectedSession.folderPath}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedOutputId}
                      onChange={(e) => setSelectedOutputId(e.target.value)}
                      className="h-8 px-2.5 rounded-lg bg-[#090d16] border border-white/15 text-xs text-slate-200 max-w-[200px] truncate"
                      title={tr("Uscita audio per il Soundcheck Virtuale")}
                    >
                      <option value="default">{tr("Uscita Audio Predefinita")}</option>
                      {audioOutputs.map((d, i) => (
                        <option key={d.deviceId || i} value={d.deviceId}>
                          {d.label || tr("Uscita {v0}", { v0: i + 1 })}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => setRouteUsbMultichannel((v) => !v)}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        routeUsbMultichannel
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                          : 'bg-[#121826] text-slate-300 border-white/10'
                      }`}
                      title={tr("Invia ogni traccia WAV direttamente al rispettivo canale USB 1..18 dell'XR18 invece del preascolto stereo cuffie")}
                    >
                      {routeUsbMultichannel ? tr("Routing: USB 1–18 Diretto") : tr("Routing: Ascolto Stereo PC")}
                    </button>
                  </div>
                </div>

                {/* Timeline Scrubber + Loop A-B + Markers */}
                <div className="bg-[#080b12] rounded-xl p-3.5 border border-white/10 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => seekVsc(0)}
                        className="h-9 px-2.5 rounded-xl bg-[#141b2b] text-slate-200 hover:text-white cursor-pointer"
                        title={tr("Torna all'inizio")}
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={toggleVscPlay}
                        className={`h-9 px-5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                          vscPlaying
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        }`}
                      >
                        {vscPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                        {vscPlaying ? tr('PAUSA') : tr('RIPRODUCI 18 TRACCE')}
                      </button>
                      <span className="font-mono-num text-xs text-cyan-300 px-2">
                        {formatDuration(vscTime)} / {formatDuration(selectedSession.durationSec)}
                      </span>
                    </div>

                    {/* Loop A - B */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLoopA(vscTime)}
                        className="h-8 px-2.5 rounded-lg bg-[#141b2b] hover:bg-[#1d2740] border border-white/10 text-[11px] font-mono-num font-bold text-cyan-300 cursor-pointer"
                      >
                        {tr("Inizio A")} {loopA !== null ? `(${formatDuration(loopA)})` : ''}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLoopB(vscTime);
                          if (loopA !== null && vscTime > loopA) setLoopEnabled(true);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-[#141b2b] hover:bg-[#1d2740] border border-white/10 text-[11px] font-mono-num font-bold text-cyan-300 cursor-pointer"
                      >
                        {tr("Fine B")} {loopB !== null ? `(${formatDuration(loopB)})` : ''}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLoopEnabled((v) => !v)}
                        className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border flex items-center gap-1 cursor-pointer ${
                          loopEnabled
                            ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                            : 'bg-[#141b2b] text-slate-400 border-white/10'
                        }`}
                      >
                        <Repeat className="w-3.5 h-3.5" /> {tr("Loop")}
                      </button>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.1, selectedSession.durationSec)}
                    step={0.05}
                    value={vscTime}
                    onChange={(e) => seekVsc(parseFloat(e.target.value))}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />

                  {/* Song Cue Markers */}
                  {selectedSession.markers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        {tr("Salta al brano / marker:")}
                      </span>
                      {selectedSession.markers.map((mk) => (
                        <button
                          key={mk.id}
                          type="button"
                          onClick={() => seekVsc(mk.timeSec)}
                          className="px-2.5 py-0.5 rounded-full bg-amber-500/15 hover:bg-amber-500/30 border border-amber-400/40 text-[11px] font-semibold text-amber-200 cursor-pointer"
                        >
                          ♪ {mk.label} ({formatDuration(mk.timeSec)})
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Per-Stem Solo / Mute / Download Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 max-h-[260px] overflow-y-auto pr-1">
                  {selectedSession.tracks.map((trk) => {
                    const isMuted = mutedTracks.has(trk.usbChannel);
                    const isSolo = soloTracks.has(trk.usbChannel);
                    return (
                      <div
                        key={trk.usbChannel}
                        className="p-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between text-[9px] font-mono-num text-slate-400">
                          <span>CH {String(trk.usbChannel).padStart(2, '0')}</span>
                          <a
                            href={`/api/recorder/audio/${encodeURIComponent(selectedSession.id)}/${encodeURIComponent(trk.fileName)}`}
                            download={trk.fileName}
                            className="text-cyan-400 hover:text-cyan-200"
                            title={tr("Scarica {fileName}", { fileName: trk.fileName })}
                          >
                            <Download className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="text-xs font-bold text-white truncate">{trk.name}</div>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setMutedTracks((prev) => {
                                const next = new Set(prev);
                                if (next.has(trk.usbChannel)) next.delete(trk.usbChannel);
                                else next.add(trk.usbChannel);
                                return next;
                              })
                            }
                            className={`h-6 rounded text-[9px] font-bold border cursor-pointer ${
                              isMuted
                                ? 'bg-red-600 text-white border-red-400'
                                : 'bg-[#151c2c] text-slate-400 border-white/10 hover:text-white'
                            }`}
                          >
                            M
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSoloTracks((prev) => {
                                const next = new Set(prev);
                                if (next.has(trk.usbChannel)) next.delete(trk.usbChannel);
                                else next.add(trk.usbChannel);
                                return next;
                              })
                            }
                            className={`h-6 rounded text-[9px] font-bold border cursor-pointer ${
                              isSolo
                                ? 'bg-amber-400 text-slate-950 border-amber-200'
                                : 'bg-[#151c2c] text-slate-400 border-white/10 hover:text-amber-300'
                            }`}
                          >
                            S
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
