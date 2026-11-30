import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { decodeWav, resample, type MonoAudio } from './wav.js';
import { decodeMp3 } from './mp3.js';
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

/** In-ear voice level when no song with a click is loaded: -12 dBFS peak */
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
  /** Loudest click/cue sample: the in-ear voice is matched to it */
  clickPeak: number;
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
  /** Bumped by every prepare/play/stop: a slow file read never overrides a newer command */
  private requestToken = 0;
  /** In-ear voice waiting to be heard, one message after the other (left side only) */
  private voiceQueue: Float32Array[] = [];
  private voicePos = 0;
  /** The sound card is open only for the voice (no song playing) */
  private voiceOnly = false;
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
  public async load(songId: string, stems: SongStems): Promise<Loaded> {
    const key = this.cacheKey(songId, stems);
    const hit = this.cache.get(songId);
    if (hit && hit.key === key) return hit;
    const read = async (f?: string) => {
      if (!f) return null;
      const buf = await fs.promises.readFile(f);
      const audio: MonoAudio = f.toLowerCase().endsWith('.mp3') ? await decodeMp3(buf) : decodeWav(buf);
      return resample(audio, OUTPUT_RATE);
    };
    const [base, click, cue] = await Promise.all([read(stems.base), read(stems.click), read(stems.cue)]);
    if (!base && !click && !cue) throw new Error('Nessuna traccia trovata per questo brano');
    const frames = Math.max(base?.length ?? 0, click?.length ?? 0, cue?.length ?? 0);
    const pcm = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) {
      const l = (click?.[i] ?? 0) + (cue?.[i] ?? 0);
      pcm[i * 2] = l > 1 ? 1 : l < -1 ? -1 : l;
      pcm[i * 2 + 1] = base?.[i] ?? 0;
    }
    const loaded: Loaded = { key, pcm, frames, stems: { base: !!base, click: !!click, cue: !!cue }, clickPeak: peak(click) || peak(cue) };
    this.cache.set(songId, loaded);
    // Keep memory bounded: current + next song are enough
    while (this.cache.size > 3) this.cache.delete(this.cache.keys().next().value!);
    return loaded;
  }

  /** Prepare a song so Play is immediate (decoding a 4-minute song takes ~1 s) */
  public async prepare(songId: string, stems: SongStems): Promise<void> {
    if (this.state.status === 'playing') {
      await this.load(songId, stems).catch(() => undefined); // preload the next one silently
      return;
    }
    const token = ++this.requestToken;
    this.set({ status: 'loading', songId, message: null });
    try {
      const l = await this.load(songId, stems);
      if (token !== this.requestToken) return; // Play or another song came first
      this.current = l;
      this.framePos = 0;
      this.playedFrames = 0;
      this.set({ status: 'ready', songId, durationSec: l.frames / OUTPUT_RATE, stems: l.stems, message: null });
    } catch (e) {
      if (token !== this.requestToken) return;
      this.current = null;
      this.set({ status: 'error', songId, durationSec: 0, message: (e as Error).message });
    }
  }

  public async play(songId: string, stems: SongStems): Promise<boolean> {
    if (!this.sink.isAvailable()) {
      this.set({ status: 'error', songId, message: 'La scheda audio del mixer non è disponibile: controlla il cavo USB e il driver Behringer.' });
      return false;
    }
    this.stop();
    const token = ++this.requestToken;
    let loaded: Loaded;
    try {
      loaded = await this.load(songId, stems);
    } catch (e) {
      if (token === this.requestToken) this.set({ status: 'error', songId, message: (e as Error).message });
      return false;
    }
    // Stop (or another Play) pressed while the song was being read: do nothing
    if (token !== this.requestToken) return false;
    this.current = loaded;    const cur = this.current;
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
        this.mixVoice(chunk);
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

  /**
   * Say something in the in-ears (left side = mixer channel 5 only), as loud as the click of the
   * loaded song, never louder. Over the song if one is playing, otherwise on its own.
   */
  public say(samples: Float32Array): boolean {
    const target = this.current?.clickPeak || VOICE_FALLBACK_PEAK;
    const p = peak(samples);
    if (!p) return false;
    if (this.state.status !== 'playing' && !this.voiceOnly && !this.sink.isAvailable()) return false;
    const scaled = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) scaled[i] = (samples[i] * target) / p;
    this.voiceQueue.push(scaled);
    if (this.state.status === 'playing' || this.voiceOnly) return true;
    this.voiceOnly = true;
    this.sink.start(
      () => {
        if (!this.voiceQueue.length) return null;
        const chunk = new Float32Array(FRAME * 2);
        this.mixVoice(chunk);
        return chunk;
      },
      () => {},
      () => {
        this.voiceOnly = false;
      },
    );
    return true;
  }

  private mixVoice(chunk: Float32Array): void {
    for (let f = 0; f < FRAME && this.voiceQueue.length; f++) {
      const v = chunk[f * 2] + this.voiceQueue[0][this.voicePos++];
      chunk[f * 2] = v > 1 ? 1 : v < -1 ? -1 : v;
      if (this.voicePos >= this.voiceQueue[0].length) {
        this.voiceQueue.shift();
        this.voicePos = 0;
      }
    }
  }

  /** Stop: song and voice, at once */
  public stop(): void {
    this.requestToken++;
    this.voiceQueue = [];
    this.voicePos = 0;
    if (this.voiceOnly) {
      this.voiceOnly = false;
      this.sink.stop();
    }
    if (this.state.status === 'playing') {
      this.sink.stop();
      this.framePos = 0;
      this.playedFrames = 0;
      this.set({ status: this.current ? 'ready' : 'idle', message: null });
    }
  }
}
