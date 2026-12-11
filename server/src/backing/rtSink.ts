import { tk } from '@aura18/shared';
import audify from 'audify';
import { FRAME, OUTPUT_RATE, QUEUED_FRAMES, type AudioSink } from './player.js';
import { CachedDeviceCheck } from './deviceCheck.js';

const { RtAudio, RtAudioApi, RtAudioFormat } = audify;

/** The XR18's USB outputs 5-6 as Windows sees them with the Behringer driver */
export const DEFAULT_OUTPUT_NAME = 'OUT 5-6 (BEHRINGER X-AIR)';

/**
 * Writes the backing tracks to the mixer through WASAPI (Windows' standard audio system).
 * One stereo stream: left -> USB 5 -> mixer channel 5, right -> USB 6 -> channel 6.
 */
export class RtAudioSink implements AudioSink {
  private rt: InstanceType<typeof RtAudio> | null = null;
  private outstanding = 0;
  /** Listing the devices is not free: done at most every 2 s, never while the stream plays */
  private readonly availability = new CachedDeviceCheck(() => this.findDevice() !== null, {
    maxAgeMs: 2000,
    busy: () => this.rt !== null,
  });

  constructor(private readonly outputName: string = DEFAULT_OUTPUT_NAME) {}

  private findDevice() {
    try {
      const probe = new RtAudio(RtAudioApi.WINDOWS_WASAPI);
      return probe.getDevices().find((d) => d.outputChannels >= 2 && d.name === this.outputName) ?? null;
    } catch {
      return null;
    }
  }

  public isAvailable(): boolean {
    return this.availability.get();
  }

  public refreshAvailable(): boolean {
    return this.availability.refresh();
  }

  public start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void {
    this.stop();
    const dev = this.findDevice();
    this.availability.set(dev !== null);
    if (!dev) throw new Error(tk('Uscita del mixer non trovata'));
    const rt = new RtAudio(RtAudioApi.WINDOWS_WASAPI);
    this.rt = rt;
    this.outstanding = 0;
    let finished = false;

    const feed = () => {
      if (finished || this.rt !== rt) return;
      const chunk = next();
      if (!chunk) {
        finished = true;
        return;
      }
      rt.write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      this.outstanding++;
    };

    try {
      this.openAndStart(rt, dev.id, feed, () => {
        // One 10 ms frame has been played
        if (this.rt !== rt) return;
        this.outstanding = Math.max(0, this.outstanding - 1);
        onFramePlayed();
        feed();
        if (finished && this.outstanding === 0) {
          this.stop();
          onDrained();
        }
      });
    } catch (e) {
      this.rt = null;
      try {
        if (rt.isStreamOpen()) rt.closeStream();
      } catch {
        // never opened
      }
      this.availability.refresh();
      throw e;
    }
  }

  private openAndStart(rt: InstanceType<typeof RtAudio>, deviceId: number, feed: () => void, onFrame: () => void): void {
    rt.openStream(
      { deviceId, nChannels: 2, firstChannel: 0 },
      null,
      RtAudioFormat.RTAUDIO_FLOAT32,
      OUTPUT_RATE,
      FRAME,
      'AURA 18 basi',
      null,
      onFrame,
    );
    for (let i = 0; i < QUEUED_FRAMES; i++) feed();
    rt.start();
  }

  public stop(): void {
    const rt = this.rt;
    this.rt = null;
    if (!rt) return;
    try {
      rt.clearOutputQueue?.(); // queued audio is dropped, never played out: Stop is instant
      if (rt.isStreamRunning()) rt.stop();
      if (rt.isStreamOpen()) rt.closeStream();
    } catch {
      // already closed
    }
  }
}
