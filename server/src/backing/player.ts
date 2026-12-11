import { tk, tx, type Txt } from '@aura18/shared';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { FRAME, OUTPUT_RATE, mixStems, type Mixdown } from './mixdown.js';
import type { SongStems } from './library.js';

export { OUTPUT_RATE, FRAME, HEADROOM_DB } from './mixdown.js';

/**
 * 10 ms frames kept queued ahead of what is playing (written by the main thread, played by the
 * sound card's own thread). It is the time the main thread may be busy before the band hears a
 * dropout: 300 ms. It does NOT delay Stop (stopping discards the queue, it is never played out)
 * nor Play (the queue is filled before the stream starts); only a spoken in-ear message over a
 * playing song starts up to this much later. Measured with server/tools/stress.ts.
 */
export const QUEUED_FRAMES = 30;

/**
 * Where the audio goes. The real one writes to the XR18's USB outputs; tests use a fake.
 * `start` pulls interleaved stereo chunks (FRAME frames) until `next` returns null.
 */
export interface AudioSink {
  /** Cheap: may answer from a recent check (it is asked several times a second) */
  isAvailable(): boolean;
  /** Check the device now (before Play, after an error); sinks with nothing to check omit it */
  refreshAvailable?(): boolean;
  start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void;
  stop(): void;
}

/** First frame to play for a start at `fromSec` (clamped inside the song) */
function startFrame(m: Mixdown, fromSec: number): number {
  if (!(fromSec > 0)) return 0;
  return Math.min(Math.max(0, m.frames - 1), Math.round(fromSec * OUTPUT_RATE));
}

/** In-ear voice level when no song with a click is loaded: -12 dBFS peak */
const VOICE_FALLBACK_PEAK = Math.pow(10, -12 / 20);

function peak(a: Float32Array): number {
  let p = 0;
  if (a) for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

/**
 * Song transport for things that must follow the audio (MIDI Clock): 'frame' comes once per
 * 10 ms frame actually played, with the played position, so followers are locked to the sound card.
 */
export type TransportEvent =
  | {
      kind: 'start';
      songId: string;
      /** song length */
      frames: number;
      /** first frame played: > 0 when starting mid-song (resume after a crash) */
      fromFrames?: number;
    }
  | { kind: 'frame'; frames: number }
  | { kind: 'stop' };

export type PlayerStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error';

export interface PlayerState {
  status: PlayerStatus;
  songId: string | null;
  durationSec: number;
  positionSec: number;
  /** Which stems the loaded song has */
  stems: { base: boolean; click: boolean; cue: boolean };
  message: Txt | null;
}

interface Loaded extends Mixdown {
  key: string;
}

/** Decoded songs kept in memory: the one playing/prepared + the next one (~23 MB per stereo minute) */
export const MAX_CACHED_SONGS = 2;

/** Part of a queued chunk: which song it holds and where that song is once it has been played */
interface Segment {
  song: Loaded;
  songId: string;
  end: number;
}

/** The song that follows `songId` with no stop (medley), or null */
export type FollowOn = (songId: string) => { songId: string; stems: SongStems } | null;

/**
 * Backing-track player: mixes click + cue on the left (mixer channel 5, in-ears only) and the
 * backing track on the right (channel 6, in-ears + PA) in ONE stream, so they can never drift.
 * Keeps the current and the next song decoded in memory so Play starts at once.
 */
export class BackingPlayer extends EventEmitter {
  private cache = new Map<string, Loaded>();
  /** Decodes in progress: a second request for the same song + files waits for the same one */
  private inflight = new Map<string, { key: string; promise: Promise<Loaded> }>();
  private current: Loaded | null = null;
  /** Bumped by every stream start/stop: callbacks of an old stream are ignored */
  private session = 0;
  private followOn: FollowOn | null = null;
  /** Songs that must stay decoded (the one playing, the one coming next) */
  private pinned: (() => string[]) | null = null;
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

  /**
   * @param mix how stems are decoded and mixed: in production a worker thread, so reading a
   * song (seconds for MP3s) never stalls the one that is playing
   */
  constructor(
    private readonly sink: AudioSink,
    private readonly mix: (stems: SongStems) => Promise<Mixdown> = mixStems,
  ) {
    super();
  }

  public getState(): PlayerState {
    return { ...this.state, positionSec: this.playedFrames / OUTPUT_RATE };
  }

  public isOutputAvailable(): boolean {
    return this.sink.isAvailable();
  }

  /** Before starting the sound card: a fresh look at the device, not a cached answer */
  private outputReady(): boolean {
    return this.sink.refreshAvailable ? this.sink.refreshAvailable() : this.sink.isAvailable();
  }

  /**
   * Medleys: when a song ends, the player asks which song follows. If that song is already
   * decoded, its first frame is queued right after the last frame of this one, in the same open
   * stream (no stop/start of the sound card, no gap); 'advanced' is emitted when it is heard.
   */
  public setFollowOn(fn: FollowOn | null): void {
    this.followOn = fn;
  }

  /**
   * Songs never dropped from memory to make room for another (the one playing and the one coming
   * next: a medley's follow-on evicted by a stray prepare would mean a stop, a decode and a
   * stream reopen at the join). While playing, a prepare of any other song is skipped.
   */
  public setPinned(fn: (() => string[]) | null): void {
    this.pinned = fn;
  }

  private pinnedIds(): Set<string> {
    const ids = new Set<string>();
    try {
      for (const id of this.pinned?.() ?? []) ids.add(id);
    } catch {
      // a broken callback never stops the music
    }
    if (this.state.songId) ids.add(this.state.songId);
    return ids;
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
  public load(songId: string, stems: SongStems): Promise<Loaded> {
    const key = this.cacheKey(songId, stems);
    const hit = this.cache.get(songId);
    if (hit && hit.key === key) return Promise.resolve(hit);
    // Play pressed (again) while the song is still being read: wait for that read, never start
    // a second one (each MP3/44.1 kHz decode takes seconds and they would queue up)
    const running = this.inflight.get(songId);
    if (running && running.key === key) return running.promise;
    const promise = this.mix(stems).then(
      (m) => {
        const loaded: Loaded = { key, ...m };
        if (this.inflight.get(songId)?.promise === promise) this.inflight.delete(songId);
        this.cache.delete(songId);
        this.cache.set(songId, loaded);
        this.trimCache();
        return loaded;
      },
      (e: unknown) => {
        if (this.inflight.get(songId)?.promise === promise) this.inflight.delete(songId);
        throw e;
      },
    );
    this.inflight.set(songId, { key, promise });
    return promise;
  }

  /** Keep memory bounded: the oldest songs go, never the one playing/prepared nor a pinned one */
  private trimCache(): void {
    if (this.cache.size <= MAX_CACHED_SONGS) return;
    const keep = this.pinnedIds();
    for (const [id, l] of this.cache) {
      if (this.cache.size <= MAX_CACHED_SONGS) break;
      if (l !== this.current && !keep.has(id)) this.cache.delete(id);
    }
  }

  /** Songs decoded in memory and their PCM size (status, measurements) */
  public cacheInfo(): { songs: string[]; bytes: number } {
    let bytes = 0;
    for (const l of this.cache.values()) bytes += l.pcm.byteLength;
    return { songs: [...this.cache.keys()], bytes };
  }

  /**
   * Prepare a song so Play is immediate (decoding a 4-minute song takes ~1 s).
   * `fromSec` = where it will start (resume after a crash); the state shows that position.
   */
  public async prepare(songId: string, stems: SongStems, fromSec = 0): Promise<void> {
    if (this.state.status === 'playing') {
      // Preload the next one silently; any other song would only push out one that is needed
      if (this.pinned && !this.pinnedIds().has(songId)) return;
      await this.load(songId, stems).catch(() => undefined);
      return;
    }
    const token = ++this.requestToken;
    this.set({ status: 'loading', songId, message: null });
    try {
      const l = await this.load(songId, stems);
      if (token !== this.requestToken) return; // Play or another song came first
      this.current = l;
      this.framePos = this.playedFrames = startFrame(l, fromSec);
      this.set({ status: 'ready', songId, durationSec: l.frames / OUTPUT_RATE, stems: l.stems, message: null });
    } catch (e) {
      if (token !== this.requestToken) return;
      this.current = null;
      this.set({ status: 'error', songId, durationSec: 0, message: tx((e as Error).message) });
    }
  }

  /**
   * Play a song, from the start or from `fromSec` (resume after a crash). Click + cue (left) and
   * backing (right) are interleaved in ONE buffer: starting at frame N keeps them aligned.
   */
  public async play(songId: string, stems: SongStems, fromSec = 0): Promise<boolean> {
    if (!this.outputReady()) {
      this.set({ status: 'error', songId, message: tk('La scheda audio del mixer non è disponibile: controlla il cavo USB e il driver Behringer.') });
      return false;
    }
    this.stop();
    const token = ++this.requestToken;
    let loaded: Loaded;
    try {
      loaded = await this.load(songId, stems);
    } catch (e) {
      if (token === this.requestToken) this.set({ status: 'error', songId, message: tx((e as Error).message) });
      return false;
    }
    // Stop (or another Play) pressed while the song was being read: do nothing
    if (token !== this.requestToken) return false;
    try {
      this.startStream(loaded, songId, startFrame(loaded, fromSec));
    } catch (e) {
      // The sound card refused to open (unplugged between the check and the start)
      this.session++;
      this.sink.refreshAvailable?.();
      this.emit('transport', { kind: 'stop' } satisfies TransportEvent);
      this.set({ status: 'error', songId, message: tx((e as Error).message) });
      return false;
    }
    return true;
  }

  /** The decoded follow-on of `songId` (medley), or null: it plays only if it is already in memory */
  private takeFollowOn(songId: string): { song: Loaded; songId: string } | null {
    const n = this.followOn?.(songId);
    if (!n) return null;
    const hit = this.cache.get(n.songId);
    if (!hit || hit.frames <= 0 || hit.key !== this.cacheKey(n.songId, n.stems)) return null;
    return { song: hit, songId: n.songId };
  }

  private startStream(first: Loaded, songId: string, from: number): void {
    const session = ++this.session;
    this.current = first;
    this.framePos = this.playedFrames = from;
    /** What each queued chunk holds, oldest first: position and song follow what is heard */
    const queued: Segment[][] = [];
    let feedSong = first;
    let feedId = songId;
    let heard = first;
    /** Starting mid-song: a 10 ms fade-in so the PA gets no pop */
    let fadeIn = from > 0 ? FRAME : 0;
    this.set({ status: 'playing', songId, durationSec: first.frames / OUTPUT_RATE, stems: first.stems, message: null });
    this.emit('transport', { kind: 'start', songId, frames: first.frames, fromFrames: from } satisfies TransportEvent);
    this.sink.start(
      () => {
        if (session !== this.session) return null;
        const chunk = new Float32Array(FRAME * 2);
        const segs: Segment[] = [];
        let filled = 0;
        let advanced = false;
        while (filled < FRAME) {
          if (this.framePos >= feedSong.frames) {
            // End of this song: the next one of a medley goes on in the same chunk
            const nxt = advanced ? null : this.takeFollowOn(feedId);
            if (!nxt) break;
            advanced = true;
            feedSong = nxt.song;
            feedId = nxt.songId;
            this.framePos = 0;
          }
          const n = Math.min(FRAME - filled, feedSong.frames - this.framePos);
          chunk.set(feedSong.pcm.subarray(this.framePos * 2, (this.framePos + n) * 2), filled * 2);
          this.framePos += n;
          filled += n;
          segs.push({ song: feedSong, songId: feedId, end: this.framePos });
        }
        if (!filled) return null;
        if (fadeIn) {
          for (let f = 0; f < fadeIn; f++) {
            const g = f / fadeIn;
            chunk[f * 2] *= g;
            chunk[f * 2 + 1] *= g;
          }
          fadeIn = 0;
        }
        this.mixVoice(chunk);
        queued.push(segs);
        return chunk;
      },
      () => {
        if (session !== this.session) return;
        const segs = queued.shift();
        if (!segs) return;
        for (const seg of segs) {
          if (seg.song !== heard) {
            // The medley's next song is now being heard
            const prev = this.state.songId;
            heard = seg.song;
            this.current = seg.song;
            this.playedFrames = 0;
            this.set({ songId: seg.songId, durationSec: seg.song.frames / OUTPUT_RATE, stems: seg.song.stems, message: null });
            this.emit('transport', { kind: 'start', songId: seg.songId, frames: seg.song.frames, fromFrames: 0 } satisfies TransportEvent);
            this.emit('advanced', prev, seg.songId);
          }
          this.playedFrames = seg.end;
        }
        this.emit('transport', { kind: 'frame', frames: this.playedFrames } satisfies TransportEvent);
      },
      () => {
        if (session !== this.session || this.state.status !== 'playing') return;
        this.session++;
        this.playedFrames = heard.frames;
        this.emit('transport', { kind: 'stop' } satisfies TransportEvent);
        this.set({ status: 'ready', message: null });
        this.emit('ended', this.state.songId);
      },
    );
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
    if (this.state.status === 'playing') this.session++;
    this.voiceQueue = [];
    this.voicePos = 0;
    if (this.voiceOnly) {
      this.voiceOnly = false;
      this.sink.stop();
    }
    if (this.state.status === 'playing') {
      this.sink.stop();
      this.emit('transport', { kind: 'stop' } satisfies TransportEvent);
      this.framePos = 0;
      this.playedFrames = 0;
      this.set({ status: this.current ? 'ready' : 'idle', message: null });
    }
  }
}
