import { FRAME, OUTPUT_RATE, type AudioSink } from './player.js';

/**
 * A sound card that plays to nowhere, in real time (10 ms frames on a timer). Only for testing
 * AURA on a computer without the XR18 (AURA18_FAKE_AUDIO=1): the player, its position, the
 * crash journal and the stage apps behave as with the real mixer.
 */
export class NullSink implements AudioSink {
  private timer: NodeJS.Timeout | null = null;

  public isAvailable(): boolean {
    return true;
  }

  public start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void {
    this.stop();
    const t0 = performance.now();
    let played = 0;
    const frameMs = (FRAME / OUTPUT_RATE) * 1000;
    const timer = setInterval(() => {
      // Catch up with the clock, like a sound card pulling frames
      const due = Math.floor((performance.now() - t0) / frameMs);
      while (played < due) {
        if (this.timer !== timer) return;
        if (!next()) {
          this.stop();
          onDrained();
          return;
        }
        played++;
        onFramePlayed();
      }
    }, frameMs);
    this.timer = timer;
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
