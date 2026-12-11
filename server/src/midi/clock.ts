import { MIDI_CLOCK, MIDI_CONTINUE, MIDI_SONG_POSITION, MIDI_START, MIDI_STOP } from './port.js';

/** Time source and timers (ms). Real: performance.now + setTimeout; tests: a virtual clock */
export interface ClockTimer {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realTimer: ClockTimer = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/**
 * - 'frame': ticks are sent from the audio callback when the played position has passed them
 *   (late by 0..1 frame = 0..10 ms).
 * - 'scheduled': each callback maps the audio position to the system clock and schedules the
 *   ticks of the next ~2 frames with a timer at their exact time. Ticks are still bounded by the
 *   played position, so the clock can never run away from the audio; a late timer is flushed by
 *   the next callback, so it is never worse than 'frame'.
 */
export type ClockMode = 'frame' | 'scheduled';

export interface MidiClockOptions {
  mode?: ClockMode;
  timer?: ClockTimer;
  /** Duration of one audio callback frame, seconds */
  frameSec: number;
  /** 'scheduled': how far ahead of the played position ticks are planned, in frames */
  horizonFrames?: number;
  /** 'scheduled': callbacks used to anchor the audio position to the system clock */
  anchorWindow?: number;
}

export const PPQN = 24;
/** Song Position Pointer counts 16th notes: 6 clock ticks each; 14 bits */
export const TICKS_PER_SPP = 6;
const MAX_SPP = 0x3fff;

/**
 * MIDI Clock (24 per quarter note) + Start/Stop, driven by the backing track's played position.
 * Tick k belongs at audio time k * 60 / (bpm * 24): the tick count over a song depends only on
 * the audio played, so it cannot drift from the track however long the song is.
 */
export class MidiClock {
  private running = false;
  private tickSec = 0;
  /** Next tick to be sent */
  private next = 0;
  /** Next tick to be planned ('scheduled') */
  private planned = 0;
  private timers = new Map<number, unknown>();
  /** Recent (system ms - audio ms) of the callbacks: their median maps audio time to system time */
  private offsets: number[] = [];
  /** Ticks at or after this audio time are not sent (the song is over) */
  private endSec = Infinity;
  private readonly mode: ClockMode;
  private readonly timer: ClockTimer;
  private readonly horizonSec: number;
  private readonly anchorWindow: number;

  constructor(
    private readonly send: (bytes: number[]) => void,
    opts: MidiClockOptions,
  ) {
    this.mode = opts.mode ?? 'scheduled';
    this.timer = opts.timer ?? realTimer;
    this.horizonSec = (opts.horizonFrames ?? 2) * opts.frameSec;
    this.anchorWindow = opts.anchorWindow ?? 100;
  }

  public isRunning(): boolean {
    return this.running;
  }

  /**
   * Start at audio position `fromSec` (0 = top of the song): Start, then the first tick (the downbeat).
   * Mid-song (resume after a crash): Song Position Pointer + Continue, then the clock from there.
   * The ticks before the start point are never sent (a burst of thousands of them would take
   * about a second on a 31.25 kbaud DIN cable and could block the thread feeding the audio).
   * @param durationSec length of the song: no tick at or after its end
   */
  public start(bpm: number, durationSec = Infinity, fromSec = 0): boolean {
    this.cancel();
    if (!(bpm >= 20 && bpm <= 400)) return false;
    this.tickSec = 60 / (bpm * PPQN);
    this.endSec = durationSec;
    this.running = true;
    this.offsets = [];
    this.sentCount = 0;
    if (!(fromSec > 0)) {
      this.send([MIDI_START]);
      this.sendClock();
      this.next = 1;
      this.planned = 1;
      return true;
    }
    // First 16th note at or after the start point: the devices wait for its tick, which is
    // sent when the audio gets there (at most one 16th note later), and play from there
    const firstTick = Math.ceil(fromSec / this.tickSec - 1e-6);
    const spp = Math.min(MAX_SPP, Math.ceil(firstTick / TICKS_PER_SPP));
    this.send([MIDI_SONG_POSITION, spp & 0x7f, (spp >> 7) & 0x7f]);
    this.send([MIDI_CONTINUE]);
    this.next = spp * TICKS_PER_SPP;
    this.planned = this.next;
    return true;
  }

  /** Audio callback: `playedSec` of the song have been played */
  public position(playedSec: number): void {
    if (!this.running) return;
    if (this.mode === 'frame') {
      // tiny epsilon: a tick exactly on a frame boundary belongs to that frame
      while (this.next * this.tickSec <= playedSec + 1e-9 && this.inSong(this.next)) this.sendThrough(this.next);
      return;
    }
    const now = this.timer.now();
    this.offsets.push(now - playedSec * 1000);
    if (this.offsets.length > this.anchorWindow) this.offsets.shift();
    // Median: robust to callbacks that come late (busy machine) or in bursts
    const sorted = [...this.offsets].sort((x, y) => x - y);
    const anchor = sorted[sorted.length >> 1];
    // Ticks whose timer is late: now
    for (const [k] of this.timers) if (anchor + k * this.tickSec * 1000 <= now) this.sendThrough(k);
    const limit = playedSec + this.horizonSec;
    while (this.planned * this.tickSec <= limit + 1e-9 && this.inSong(this.planned)) {
      const k = this.planned++;
      const due = anchor + k * this.tickSec * 1000;
      if (due <= now) this.sendThrough(k);
      else this.timers.set(k, this.timer.setTimeout(() => this.sendThrough(k), due - now));
    }
  }

  private inSong(k: number): boolean {
    return k * this.tickSec < this.endSec - 1e-9;
  }

  /** Send every tick up to k, in order (a timer may fire after a flush already sent its tick) */
  private sendThrough(k: number): void {
    while (this.running && this.next <= k) {
      const h = this.timers.get(this.next);
      if (h !== undefined) {
        this.timer.clearTimeout(h);
        this.timers.delete(this.next);
      }
      this.next++;
      this.sendClock();
    }
    if (this.planned < this.next) this.planned = this.next;
  }

  private sentCount = 0;

  private sendClock(): void {
    this.sentCount++;
    this.send([MIDI_CLOCK]);
  }

  /** Clock bytes actually sent since the last start */
  public get clocksSent(): number {
    return this.sentCount;
  }

  private cancel(): void {
    for (const h of this.timers.values()) this.timer.clearTimeout(h);
    this.timers.clear();
  }

  public stop(): void {
    this.cancel();
    if (!this.running) return;
    this.running = false;
    this.send([MIDI_STOP]);
  }

  /** Song position of the next tick (= ticks sent, when started from the top) */
  public get ticksSent(): number {
    return this.next;
  }
}
