import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  MixerState,
  RecorderStatus,
  RecordingMarker,
  RecordingSession,
  RecordingTrackMeta,
} from '@aura18/shared';
import { RECORDINGS_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const RECORDINGS_ROOT = RECORDINGS_DIR;

/** Build a standard 44-byte RIFF WAVE header for mono 16-bit PCM */
export function buildWavHeader(dataBytes: number, sampleRate = 48000, numChannels = 1): Buffer {
  const header = Buffer.alloc(44);
  const bytesPerSample = 2; // 16-bit PCM
  const byteRate = sampleRate * numChannels * bytesPerSample;
  const blockAlign = numChannels * bytesPerSample;

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(Math.min(0xffffffff, 36 + dataBytes), 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34); // BitsPerSample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(Math.min(0xffffffff, dataBytes), 40);
  return header;
}

function sanitizeFileSegment(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9À-ÿ_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 28) || 'Track'
  );
}

interface ActiveTrackHandle {
  meta: RecordingTrackMeta;
  fd: number;
  filePath: string;
}

interface ActiveRecContext {
  session: RecordingSession;
  startedAtMs: number;
  handles: Map<number, ActiveTrackHandle>;
  chunksSinceHeaderSync: number;
}

export class RecorderStore {
  private sessions: RecordingSession[] = [];
  private active: ActiveRecContext | null = null;

  constructor() {
    fs.mkdirSync(RECORDINGS_ROOT, { recursive: true });
    this.scanExistingSessions();
  }

  private scanExistingSessions(): void {
    try {
      const entries = fs.readdirSync(RECORDINGS_ROOT, { withFileTypes: true });
      const loaded: RecordingSession[] = [];
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const metaFile = path.join(RECORDINGS_ROOT, ent.name, 'session.json');
        if (fs.existsSync(metaFile)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as RecordingSession;
            parsed.status = 'ready';
            parsed.folderPath = path.join(RECORDINGS_ROOT, ent.name);
            loaded.push(parsed);
          } catch {
            // ignore malformed folder
          }
        }
      }
      loaded.sort((a, b) => b.createdAt - a.createdAt);
      this.sessions = loaded;
    } catch {
      this.sessions = [];
    }
  }

  public listSessions(): RecordingSession[] {
    return this.sessions;
  }

  public getSession(id: string): RecordingSession | undefined {
    if (this.active?.session.id === id) return this.active.session;
    return this.sessions.find((s) => s.id === id);
  }

  public getStatus(): RecorderStatus {
    if (!this.active) {
      return {
        activeSessionId: null,
        recording: false,
        elapsedSec: 0,
        totalBytesWritten: 0,
      };
    }
    return {
      activeSessionId: this.active.session.id,
      recording: true,
      elapsedSec: this.active.session.durationSec,
      totalBytesWritten: this.active.session.totalBytes,
    };
  }

  /** Start a new multitrack WAV session on disk */
  public startSession(
    name: string,
    armedUsbChannels: number[],
    sampleRate: number,
    mixerState: MixerState,
    initialSongTitle?: string,
  ): RecordingSession {
    if (this.active) {
      this.stopSession();
    }

    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const cleanTitle = sanitizeFileSegment(name || 'Live_Take');
    const id = `${stamp}_${cleanTitle}`;
    const folderPath = path.join(RECORDINGS_ROOT, id);
    fs.mkdirSync(folderPath, { recursive: true });

    const handles = new Map<number, ActiveTrackHandle>();
    const tracks: RecordingTrackMeta[] = [];

    for (const usbCh of armedUsbChannels) {
      if (usbCh < 1 || usbCh > 18) continue;
      const isMain = usbCh >= 17;
      const chStrip = !isMain ? mixerState.channels[usbCh - 1] : undefined;
      const trackLabel =
        usbCh === 17
          ? 'Main_L'
          : usbCh === 18
            ? 'Main_R'
            : chStrip?.name || `CH_${String(usbCh).padStart(2, '0')}`;
      const stripId = usbCh === 17 || usbCh === 18 ? 'lr' : `ch/${String(usbCh).padStart(2, '0')}`;
      const fileName = `${String(usbCh).padStart(2, '0')}_${sanitizeFileSegment(trackLabel)}.wav`;
      const filePath = path.join(folderPath, fileName);

      const fd = fs.openSync(filePath, 'w');
      fs.writeSync(fd, buildWavHeader(0, sampleRate, 1), 0, 44, 0);

      const meta: RecordingTrackMeta = {
        usbChannel: usbCh,
        stripId,
        name: trackLabel,
        fileName,
        bytesWritten: 0,
        peak: 0,
      };
      tracks.push(meta);
      handles.set(usbCh, { meta, fd, filePath });
    }

    const markers: RecordingMarker[] = initialSongTitle
      ? [{ id: `mk-0`, timeSec: 0, label: initialSongTitle }]
      : [];

    const session: RecordingSession = {
      id,
      name: name.trim() || `Concerto ${now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`,
      folderPath,
      sampleRate,
      createdAt: Date.now(),
      durationSec: 0,
      totalBytes: 0,
      status: 'recording',
      tracks,
      markers,
    };

    this.active = {
      session,
      startedAtMs: Date.now(),
      handles,
      chunksSinceHeaderSync: 0,
    };
    this.saveSessionJson(session);
    this.sessions.unshift(session);
    return session;
  }

  /**
   * Append interleaved or per-channel Int16LE PCM chunks:
   * Binary packet format from client AudioWorklet:
   * - Byte 0..1: uint16LE count of channels `C` in packet
   * - Byte 2..5: uint32LE frames per channel `F`
   * - Byte 6 .. 6+C-1: `C` bytes of usbChannel numbers (1..18)
   * - Padding byte if `C` is odd so Int16 array aligns cleanly
   * - Remaining `C * F * 2` bytes: planar Int16LE samples (Track 0's F samples, Track 1's F samples, ...)
   */
  public appendBinaryPcmPacket(packet: Buffer): RecorderStatus | null {
    if (!this.active || packet.length < 8) return null;
    const chCount = packet.readUInt16LE(0);
    const frames = packet.readUInt32LE(2);
    if (chCount === 0 || frames === 0) return this.getStatus();

    const headerLen = 6 + chCount + (chCount % 2 === 1 ? 1 : 0);
    const bytesPerTrack = frames * 2;
    if (packet.length < headerLen + chCount * bytesPerTrack) return this.getStatus();

    for (let i = 0; i < chCount; i++) {
      const usbCh = packet.readUInt8(6 + i);
      const handle = this.active.handles.get(usbCh);
      if (!handle) continue;

      const offset = headerLen + i * bytesPerTrack;
      const slice = packet.subarray(offset, offset + bytesPerTrack);
      fs.writeSync(handle.fd, slice);
      handle.meta.bytesWritten += bytesPerTrack;
      this.active.session.totalBytes += bytesPerTrack;

      // Sample quick peak every 16 samples
      let maxAbs = 0;
      for (let s = 0; s < bytesPerTrack; s += 32) {
        const v = Math.abs(slice.readInt16LE(s)) / 32768;
        if (v > maxAbs) maxAbs = v;
      }
      if (maxAbs > handle.meta.peak) handle.meta.peak = maxAbs;
    }

    const firstTrack = this.active.session.tracks[0];
    if (firstTrack) {
      this.active.session.durationSec =
        firstTrack.bytesWritten / 2 / Math.max(1, this.active.session.sampleRate);
    }

    // Crash-safe periodic WAV header & session.json flush every ~16 packets (~4 seconds)
    this.active.chunksSinceHeaderSync++;
    if (this.active.chunksSinceHeaderSync >= 16) {
      this.active.chunksSinceHeaderSync = 0;
      this.flushWavHeaders(this.active);
      this.saveSessionJson(this.active.session);
    }

    return this.getStatus();
  }

  public addMarker(label: string, songId?: string): RecordingMarker | null {
    if (!this.active) return null;
    const marker: RecordingMarker = {
      id: `mk-${Date.now()}`,
      timeSec: Number(this.active.session.durationSec.toFixed(2)),
      label,
      songId,
    };
    this.active.session.markers.push(marker);
    this.saveSessionJson(this.active.session);
    return marker;
  }

  private flushWavHeaders(ctx: ActiveRecContext): void {
    for (const h of ctx.handles.values()) {
      const hdr = buildWavHeader(h.meta.bytesWritten, ctx.session.sampleRate, 1);
      fs.writeSync(h.fd, hdr, 0, 44, 0);
    }
  }

  public stopSession(): RecordingSession | null {
    if (!this.active) return null;
    const ctx = this.active;
    this.active = null;

    this.flushWavHeaders(ctx);
    for (const h of ctx.handles.values()) {
      try {
        fs.closeSync(h.fd);
      } catch {
        // ignore
      }
    }
    ctx.session.status = 'ready';
    this.saveSessionJson(ctx.session);
    return ctx.session;
  }

  public deleteSession(id: string): boolean {
    if (this.active?.session.id === id) {
      this.stopSession();
    }
    const idx = this.sessions.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    const [removed] = this.sessions.splice(idx, 1);
    try {
      if (removed.folderPath && fs.existsSync(removed.folderPath)) {
        fs.rmSync(removed.folderPath, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }
    return true;
  }

  /**
   * Generate a realistic 12-second 18-track musical band Demo Recording on disk
   * so Virtual Soundcheck can be tested offline immediately without physical hardware!
   */
  public generateDemoSession(mixerState: MixerState): RecordingSession {
    const sampleRate = 48000;
    const durationSec = 12;
    const totalFrames = sampleRate * durationSec;
    const armed = Array.from({ length: 18 }, (_, i) => i + 1);

    const session = this.startSession(
      'Soundcheck Demo Band (18 Tracce)',
      armed,
      sampleRate,
      mixerState,
      'Intro Groove 120 BPM',
    );
    this.addMarker('Ritornello Full Band', undefined);
    if (this.active && this.active.session.markers[1]) {
      this.active.session.markers[1].timeSec = 4.0;
    }

    const ctx = this.active!;
    const bpm = 120;
    const spb = 60 / bpm; // 0.5s per beat

    // Synthesize musical stems per track in 1-second chunks so memory stays tiny
    const chunkFrames = sampleRate;
    for (let startFrame = 0; startFrame < totalFrames; startFrame += chunkFrames) {
      for (const [usbCh, handle] of ctx.handles.entries()) {
        const buf = Buffer.alloc(chunkFrames * 2);
        let peak = handle.meta.peak;
        for (let f = 0; f < chunkFrames; f++) {
          const t = (startFrame + f) / sampleRate;
          const beatPos = (t % spb) / spb;
          const barBeat = Math.floor(t / spb) % 4;
          let sample = 0;

          if (usbCh === 1) {
            // Kick on beats 0 and 2
            if (barBeat === 0 || barBeat === 2) {
              const env = Math.exp(-beatPos * 14);
              const freq = 55 + 95 * Math.exp(-beatPos * 28);
              sample = Math.sin(2 * Math.PI * freq * (t % spb)) * env * 0.82;
            }
          } else if (usbCh === 2) {
            // Snare on beats 1 and 3
            if (barBeat === 1 || barBeat === 3) {
              const env = Math.exp(-beatPos * 18);
              const tone = Math.sin(2 * Math.PI * 185 * (t % spb)) * 0.45;
              const noise = (Math.sin((startFrame + f) * 12.9898) * 43758.5453 % 1) * 0.55;
              sample = (tone + noise) * env * 0.75;
            }
          } else if (usbCh === 3 || usbCh === 4 || usbCh === 5) {
            // Hi-hat & Overheads 8th notes
            const eighthPos = ((t * 2) % spb) / spb;
            const env = Math.exp(-eighthPos * 26);
            const n = ((Math.sin((startFrame + f + usbCh * 77) * 78.233) * 19341.123) % 1);
            sample = n * env * (usbCh === 3 ? 0.35 : 0.25);
          } else if (usbCh === 6) {
            // Electric Bass groove (A1 -> F1 -> C2 -> G1)
            const notes = [55, 43.65, 65.41, 49];
            const f0 = notes[Math.floor(t / (spb * 4)) % 4];
            const env = 0.65 * Math.exp(-beatPos * 3.5);
            sample = (Math.sin(2 * Math.PI * f0 * t) + 0.35 * Math.sin(4 * Math.PI * f0 * t)) * env * 0.55;
          } else if (usbCh >= 7 && usbCh <= 11) {
            // Guitars & Keys chords
            const freqs = [220, 261.63, 329.63, 440];
            const f0 = freqs[(usbCh - 7) % freqs.length];
            sample = Math.sin(2 * Math.PI * f0 * t + Math.sin(2 * Math.PI * 3 * t) * 0.2) * 0.22;
          } else if (usbCh >= 12 && usbCh <= 15) {
            // Vocals & Sax phrasing after 2s
            if (t > 1.0 && (Math.floor(t * 2) % 5 !== 4)) {
              const vibrato = Math.sin(2 * Math.PI * 5.4 * t) * 4;
              const baseF = usbCh === 12 ? 329.63 : usbCh === 15 ? 293.66 : 392.0;
              sample =
                (Math.sin(2 * Math.PI * (baseF + vibrato) * t) * 0.6 +
                  Math.sin(4 * Math.PI * (baseF + vibrato) * t) * 0.25) *
                0.42;
            }
          } else if (usbCh === 17 || usbCh === 18) {
            // Stereo Main L/R mixdown preview
            sample =
              (Math.sin(2 * Math.PI * 110 * t) * 0.25 +
                Math.sin(2 * Math.PI * (usbCh === 17 ? 220 : 329.63) * t) * 0.22) *
              0.7;
          }

          const clamped = Math.max(-1, Math.min(1, sample));
          if (Math.abs(clamped) > peak) peak = Math.abs(clamped);
          buf.writeInt16LE(Math.round(clamped * 32767), f * 2);
        }
        fs.writeSync(handle.fd, buf);
        handle.meta.bytesWritten += buf.length;
        handle.meta.peak = peak;
        ctx.session.totalBytes += buf.length;
      }
    }

    ctx.session.durationSec = durationSec;
    return this.stopSession() ?? session;
  }

  public getTrackFilePath(sessionId: string, fileName: string): string | null {
    const sess = this.getSession(sessionId);
    if (!sess) return null;
    const safeFile = path.basename(fileName);
    const full = path.join(sess.folderPath, safeFile);
    return fs.existsSync(full) ? full : null;
  }

  private saveSessionJson(session: RecordingSession): void {
    try {
      const metaPath = path.join(session.folderPath, 'session.json');
      fs.writeFileSync(metaPath, JSON.stringify(session, null, 2), 'utf8');
    } catch {
      // ignore
    }
  }
}
