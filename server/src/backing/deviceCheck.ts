/**
 * Answer of an expensive device check (listing the WASAPI devices creates a native RtAudio
 * instance), kept for a while. The backing state asks "is the sound card there?" several times
 * a second while a song plays, on the thread that feeds the sound card: it gets the cached answer
 * and a stale one is refreshed later in its own task, at most every `maxAgeMs`. While `busy()`
 * (the stream is playing) the device is evidently there and is not listed at all.
 */
export class CachedDeviceCheck {
  private value: boolean | null = null;
  private at = 0;
  private scheduled = false;
  /** Times the device list was actually read (tests, measurements) */
  public probes = 0;

  constructor(
    private readonly probe: () => boolean,
    private readonly opts: {
      maxAgeMs?: number;
      now?: () => number;
      defer?: (fn: () => void) => void;
      busy?: () => boolean;
    } = {},
  ) {}

  private now(): number {
    return this.opts.now?.() ?? performance.now();
  }

  /** Cached answer (the very first call checks at once) */
  public get(): boolean {
    if (this.value === null) return this.refresh();
    if (this.opts.busy?.()) {
      this.at = this.now();
      return this.value;
    }
    if (!this.scheduled && this.now() - this.at >= (this.opts.maxAgeMs ?? 2000)) {
      this.scheduled = true;
      const run = () => {
        this.scheduled = false;
        if (!this.opts.busy?.()) this.refresh();
      };
      if (this.opts.defer) this.opts.defer(run);
      else setTimeout(run, 0).unref?.();
    }
    return this.value;
  }

  /** Check now (before Play, after an error) */
  public refresh(): boolean {
    this.probes++;
    let ok = false;
    try {
      ok = this.probe();
    } catch {
      ok = false;
    }
    this.set(ok);
    return ok;
  }

  /** The answer is known from elsewhere (the stream opened, or failed) */
  public set(ok: boolean): void {
    this.value = ok;
    this.at = this.now();
  }
}
