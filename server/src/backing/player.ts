import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { decodeWav, resample } from './wav.js';
import type { SongStems } from './library.js';

export const OUTPUT_RATE = 48000;
export const FRAME = 480; // 10 ms

/**
 * Where the audio goes. The real one writes to the XR18's USB outputs; tests use a fake.
 * `start` pulls interleaved stereo chunks (FRAME frames) until `next` returns null.
 */
export interface AudioSink {
  isAvailable(): boolean;
  start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void;
  stop(): void;
}

/** Spoken announcements already turned into audio, placed on the click + cue side */
export interface VoiceClips {
  /** Changes when any announcement changes (part of the cache key) */
  key: string;
  clips: { atSec: number; samples: Float32Array }[];
}

/** Announcement level when the song has no click to match: -12 dBFS peak */
const VOICE_FALLBACK_PEAK = Math.pow(10, -12 / 20);

function peak(a: Float32Array | null): number {
  let p = 0;
  if (a) for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

export type PlayerStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error';

export interface PlayerState {
  status: PlayerStatus;
  songId: string | null;
  durationSec: number;
  positionSec: number;
  /** Which stems the loaded song has */
  stems: { base: boolean; click: boolean; cue: boolean };
  message: string | null;
}

interface Loaded {
  key: string;
  /** Interleaved stereo: L = click + cue (channel 5), R = base (channel 6) */
  pcm: Float32Array;
  frames: number;
  stems: PlayerState['stems'];
}

/**
 * Backing-track player: mixes click + cue on the left (mixer channel 5, in-ears only) and the
 * backing track on the right (channel 6, in-ears + PA) in ONE stream, so they can never drift.
 * Keeps the current and the next song decoded in memory so Play starts at once.
 */
export class BackingPlayer extends EventEmitter {
  private cache = new Map<string, Loaded>();
  private current: Loaded | null = null;
  private framePos = 0;
  private playedFrames = 0;
  private state: PlayerState = {
    status: 'idle',
    songId: null,
    durationSec: 0,
    positionSec: 0,
    stems: { base: false, click: false, cue: false },
    message: null,
  };

  constructor(private readonly sink: AudioSink) {
    super();
  }

  public getState(): PlayerState {
    return { ...this.state, positionSec: this.playedFrames / OUTPUT_RATE };
  }

  public isOutputAvailable(): boolean {
    return this.sink.isAvailable();
  }

  private set(patch: Partial<PlayerState>): void {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.getState());
  }

  private cacheKey(songId: string, stems: SongStems): string {
    const stamp = (f?: string) => {
      if (!f) return '-';
      try {
        const st = fs.statSync(f);
        return `${st.size}:${st.mtimeMs}`;
      } catch {
        return '?';
      }
    };
    return `${songId}|${stamp(stems.base)}|${stamp(stems.click)}|${stamp(stems.cue)}`;
  }

  /** Decode and mix a song's stems (cached; a re-exported file is picked up automatically) */
  public load(songId: string, stems: SongStems, voice?: VoiceClips): Loaded {
    const key = `${this.cacheKey(songId, stems)}|${voice?.key ?? ''}`;
    const hit = this.cache.get(songId);
    if (hit && hit.key === key) return hit;
    const read = (f?: string) => (f ? resample(decodeWav(fs.readFileSync(f)), OUTPUT_RATE) : null);
    const base = read(stems.base);
    const click = read(stems.click);
    const cue = read(stems.cue);
    if (!base && !click && !cue) throw new Error('Nessuna traccia trovata per questo brano');
    const frames = Math.max(base?.length ?? 0, click?.length ?? 0, cue?.length ?? 0);
    const pcm = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      const l = (click?.[i] ?? 0) + (cue?.[i] ?? 0);
      pcm[i * 2] = l > 1 ? 1 : l < -1 ? -1 : l;
      pcm[i * 2 + 1] = base?.[i] ?? 0;
    }
    if (voice?.clips.length) {
      // Announcements as loud as the click (never louder), so they never surprise the ears
      const target = peak(click) || peak(cue) || VOICE_FALLBACK_PEAK;
      for (const clip of voice.clips) {
        const p = peak(clip.samples);
        if (!p) continue;
        const gain = target / p;
        const start = Math.round(clip.atSec * OUTPUT_RATE);
        for (let i = 0; i < clip.samples.length && start + i < frames; i++) {
          if (start + i < 0) continue;
          const v = pcm[(start + i) * 2] + clip.samples[i] * gain;
          pcm[(start + i) * 2] = v > 1 ? 1 : v < -1 ? -1 : v;
        }
      }
    }
    const loaded: Loaded = { key, pcm, frames, stems: { base: !!base, click: !!click, cue: !!cue } };
    this.cache.set(songId, loaded);
    // Keep memory bounded: current + next song are enough
    while (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value!);
    return loaded;
  }

  /** Prepare a song so Play is immediate (decoding a 4-minute song takes ~1 s) */
  public prepare(songId: string, stems: SongStems, voice?: VoiceClips): void {
    if (this.state.status === 'playing') {
      try {
        this.load(songId, stems, voice); // preload the next one silently
      } catch {
        // reported when it is actually played
      }
      return;
    }
    this.set({ status: 'loading', songId, message: null });
    try {
      const l = this.load(songId, stems, voice);
      this.current = l;
      this.framePos = 0;
      this.playedFrames = 0;
      this.set({ status: 'ready', songId, durationSec: l.frames / OUTPUT_RATE, stems: l.stems, message: null });
    } catch (e) {
      this.current = null;
      this.set({ status: 'error', songId, durationSec: 0, message: (e as Error).message });
    }
  }

  public play(songId: string, stems: SongStems, voice?: VoiceClips): boolean {
    if (!this.sink.isAvailable()) {
      this.set({ status: 'error', songId, message: 'La scheda audio del mixer non è disponibile: controlla il cavo USB e il driver Behringer.' });
      return false;
    }
    this.stop();
    try {
      this.current = this.load(songId, stems, voice);
    } catch (e) {
      this.set({ status: 'error', songId, message: (e as Error).message });
      return false;
    }
    const cur = this.current;
    this.framePos = 0;
    this.playedFrames = 0;
    this.set({ status: 'playing', songId, durationSec: cur.frames / OUTPUT_RATE, stems: cur.stems, message: null });
    this.sink.start(
      () => {
        if (this.framePos >= cur.frames) return null;
        const chunk = new Float32Array(FRAME * 2);
        const end = Math.min(cur.frames, this.framePos + FRAME);
        chunk.set(cur.pcm.subarray(this.framePos * 2, end * 2));
        this.framePos = end;
        return chunk;
      },
      () => {
        this.playedFrames = Math.min(cur.frames, this.playedFrames + FRAME);
      },
      () => {
        if (this.state.status !== 'playing' || this.current !== cur) return;
        this.playedFrames = cur.frames;
        this.set({ status: 'ready', message: null });
        this.emit('ended', this.state.songId);
      },
    );
    return true;
  }

  public stop(): void {
    if (this.state.status === 'playing') {
      this.sink.stop();
      this.framePos = 0;
      this.playedFrames = 0;
      this.set({ status: this.current ? 'ready' : 'idle', message: null });
    }
  }
}
