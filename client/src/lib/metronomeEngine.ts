/**
 * Sample-accurate metronome. Clicks are scheduled ahead on the AudioContext clock (the sound
 * card's), not fired by JavaScript timers, so the beat never drifts or stutters even when the
 * page is busy. When the window is in the background (timers throttled to ~1 s) it schedules
 * further ahead so the click keeps going.
 */
export class MetronomeEngine {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private nextTime = 0;
  private beat = 0;
  private stopAfterBeats: number | null = null;
  private scheduled = 0;
  private visualTimers = new Set<number>();

  bpm = 120;
  beatsPerBar = 4;
  volume = 0.5;
  audioOn = true;
  /** Called (close to) when each beat sounds: beat index in the bar, 0 = downbeat */
  onBeat: (beat: number) => void = () => {};
  /** Called when a count-in ends by itself */
  onStop: () => void = () => {};

  get running(): boolean {
    return this.timer !== null;
  }

  /** Start; with `bars` it plays that many bars and stops (count-in) */
  async start(bars?: number): Promise<void> {
    this.stop();
    if (!this.ctx) this.ctx = new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.beat = 0;
    this.scheduled = 0;
    this.stopAfterBeats = bars ? bars * this.beatsPerBar : null;
    this.nextTime = this.ctx.currentTime + 0.06;
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    for (const t of this.visualTimers) window.clearTimeout(t);
    this.visualTimers.clear();
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const lookahead = document.hidden ? 1.6 : 0.12; // seconds
    while (this.nextTime < ctx.currentTime + lookahead) {
      if (this.stopAfterBeats !== null && this.scheduled >= this.stopAfterBeats) {
        const endIn = Math.max(0, (this.nextTime - ctx.currentTime) * 1000);
        this.stop();
        window.setTimeout(() => this.onStop(), endIn);
        return;
      }
      this.click(this.beat, this.nextTime);
      this.nextTime += 60 / Math.max(20, Math.min(400, this.bpm));
      this.beat = (this.beat + 1) % Math.max(1, this.beatsPerBar);
      this.scheduled++;
    }
  }

  private click(beat: number, at: number): void {
    const ctx = this.ctx!;
    const accent = beat === 0;
    if (this.audioOn && this.volume > 0) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(accent ? 1320 : 880, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(this.volume * (accent ? 0.55 : 0.32), at + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.06);
    }
    // Light the beat on screen when it actually sounds
    const delay = Math.max(0, (at - ctx.currentTime) * 1000);
    const t = window.setTimeout(() => {
      this.visualTimers.delete(t);
      this.onBeat(beat);
    }, delay);
    this.visualTimers.add(t);
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
