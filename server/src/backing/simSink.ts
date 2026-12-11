import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { QUEUED_FRAMES, type AudioSink } from './player.js';

/** Same queue depth as the real sink (rtSink.ts); AURA18_SIM_QUEUE overrides it for comparisons */
export const SIM_QUEUED_FRAMES = Number(process.env.AURA18_SIM_QUEUE) || QUEUED_FRAMES;

// Shared counters between the main thread and the "audio thread"
const Q = 0; // frames queued, written by the main thread, consumed by the audio thread
const UNDERRUNS = 1; // audio thread needed a frame and the queue was empty
const RUNNING = 2; // 1 = stream running
const MIN_Q = 3; // lowest queue depth seen while running (before consuming)
const TICKS = 4; // frames consumed
const GEN = 5; // stream generation: stale "played" messages are ignored
const FINISHED = 6; // 1 = the main thread has no more audio (draining is not an underrun)
const LATE = 7; // ticks the audio thread itself woke up > 2 ms late (harness self-check)
const SLOTS = 8;

/**
 * The audio thread, as RtAudio's: every 10 ms (absolute schedule, never drifting) it takes one
 * frame from the queue and tells the main thread (like audify's thread-safe callback).
 * Plain JS so it runs the same under tsx and from dist.
 */
const CLOCK_SRC = `
const { workerData, parentPort } = require('node:worker_threads');
const s = new Int32Array(workerData.sab);
const sleeper = new Int32Array(new SharedArrayBuffer(4));
const PERIOD = workerData.periodMs;
let next = performance.now() + PERIOD;
for (;;) {
  let wait = next - performance.now();
  if (wait > 1.5) Atomics.wait(sleeper, 0, 0, wait - 1);
  while (performance.now() < next) {}
  const now = performance.now();
  if (now - next > 2) Atomics.add(s, ${LATE}, 1);
  next += PERIOD;
  if (now - next > 50) next = now + PERIOD; // the process was suspended: resync
  if (Atomics.load(s, ${RUNNING}) !== 1) continue;
  const q = Atomics.load(s, ${Q});
  if (q < Atomics.load(s, ${MIN_Q})) Atomics.store(s, ${MIN_Q}, q);
  if (q > 0) {
    Atomics.sub(s, ${Q}, 1);
    Atomics.add(s, ${TICKS}, 1);
    parentPort.postMessage(Atomics.load(s, ${GEN}));
  } else if (Atomics.load(s, ${FINISHED}) !== 1) {
    Atomics.add(s, ${UNDERRUNS}, 1);
  }
}
`;

export interface SimAudioStats {
  queueFrames: number;
  underruns: number;
  minQueued: number;
  framesPlayed: number;
  clockLate: number;
  loopDelay: { maxMs: number; p99Ms: number; p999Ms: number; meanMs: number; count: number };
  at: number;
}

/**
 * Simulated sound card for tests and the stress harness (no XR18, no Windows): models the real
 * sink's 10 x 10 ms queue with a separate, precise audio clock and counts underruns, i.e. the
 * moments the main thread did not refill the queue in time and the band would hear a dropout.
 */
export class SimulatedAudioSink implements AudioSink {
  private readonly sab = new SharedArrayBuffer(SLOTS * 4);
  private readonly s = new Int32Array(this.sab);
  private readonly clock: Worker;
  private onPlayed: (() => void) | null = null;
  private histogram: IntervalHistogram = monitorEventLoopDelay({ resolution: 1 });

  constructor(periodMs = 10) {
    Atomics.store(this.s, MIN_Q, SIM_QUEUED_FRAMES);
    this.clock = new Worker(CLOCK_SRC, { eval: true, workerData: { sab: this.sab, periodMs } });
    this.clock.on('message', (gen: number) => {
      if (gen === Atomics.load(this.s, GEN)) this.onPlayed?.();
    });
    this.clock.unref();
    this.histogram.enable();
  }

  public isAvailable(): boolean {
    return true;
  }

  public start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void {
    this.stop();
    const gen = Atomics.add(this.s, GEN, 1) + 1;
    Atomics.store(this.s, Q, 0);
    Atomics.store(this.s, FINISHED, 0);
    let finished = false;
    let outstanding = 0;
    const feed = () => {
      if (finished || Atomics.load(this.s, GEN) !== gen) return;
      const chunk = next();
      if (!chunk) {
        finished = true;
        Atomics.store(this.s, FINISHED, 1);
        return;
      }
      outstanding++;
      Atomics.add(this.s, Q, 1);
    };
    this.onPlayed = () => {
      outstanding = Math.max(0, outstanding - 1);
      onFramePlayed();
      feed();
      if (finished && outstanding === 0) {
        this.stop();
        onDrained();
      }
    };
    for (let i = 0; i < SIM_QUEUED_FRAMES; i++) feed();
    Atomics.store(this.s, RUNNING, 1);
  }

  public stop(): void {
    Atomics.store(this.s, RUNNING, 0);
    Atomics.add(this.s, GEN, 1);
    Atomics.store(this.s, Q, 0);
    this.onPlayed = null;
  }

  public stats(): SimAudioStats {
    const h = this.histogram;
    const ms = (ns: number) => Math.round((ns / 1e6) * 10) / 10;
    return {
      queueFrames: SIM_QUEUED_FRAMES,
      underruns: Atomics.load(this.s, UNDERRUNS),
      minQueued: Atomics.load(this.s, MIN_Q),
      framesPlayed: Atomics.load(this.s, TICKS),
      clockLate: Atomics.load(this.s, LATE),
      loopDelay: {
        maxMs: ms(h.max),
        p99Ms: ms(h.percentile(99)),
        p999Ms: ms(h.percentile(99.9)),
        meanMs: ms(h.mean),
        count: h.count,
      },
      at: Date.now(),
    };
  }

  public resetStats(): void {
    Atomics.store(this.s, UNDERRUNS, 0);
    Atomics.store(this.s, MIN_Q, SIM_QUEUED_FRAMES);
    Atomics.store(this.s, TICKS, 0);
    Atomics.store(this.s, LATE, 0);
    this.histogram.reset();
  }

  /**
   * Stress harness hook: stats written to `file` on SIGUSR2 (reset after writing), so a
   * harness in another process can measure phase by phase.
   */
  public exposeStats(file: string, extra?: () => object): void {
    const write = () => {
      try {
        fs.writeFileSync(file, JSON.stringify({ ...this.stats(), ...extra?.() }));
      } catch {
        // harness gone
      }
      this.resetStats();
    };
    try {
      process.on('SIGUSR2', write);
    } catch {
      // no signals on this platform
    }
  }
}
