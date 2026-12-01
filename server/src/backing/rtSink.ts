import { tk } from '@aura18/shared';
import audify from 'audify';
import { FRAME, OUTPUT_RATE, type AudioSink } from './player.js';

const { RtAudio, RtAudioApi, RtAudioFormat } = audify;

/** The XR18's USB outputs 5-6 as Windows sees them with the Behringer driver */
export const DEFAULT_OUTPUT_NAME = 'OUT 5-6 (BEHRINGER X-AIR)';

/** Audio kept queued ahead of what is playing: enough to never starve, little enough for an instant Stop */
const QUEUED_FRAMES = 10; // 10 x 10 ms

/**
 * Writes the backing tracks to the mixer through WASAPI (Windows' standard audio system).
 * One stereo stream: left -> USB 5 -> mixer channel 5, right -> USB 6 -> channel 6.
 */
export class RtAudioSink implements AudioSink {
  private rt: InstanceType<typeof RtAudio> | null = null;
  private outstanding = 0;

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
    return this.findDevice() !== null;
  }

  public start(next: () => Float32Array | null, onFramePlayed: () => void, onDrained: () => void): void {
    this.stop();
    const dev = this.findDevice();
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

    rt.openStream(
      { deviceId: dev.id, nChannels: 2, firstChannel: 0 },
      null,
      RtAudioFormat.RTAUDIO_FLOAT32,
      OUTPUT_RATE,
      FRAME,
      'AURA 18 basi',
      null,
      () => {
        // One 10 ms frame has been played
        if (this.rt !== rt) return;
        this.outstanding = Math.max(0, this.outstanding - 1);
        onFramePlayed();
        feed();
        if (finished && this.outstanding === 0) {
          this.stop();
          onDrained();
        }
      },
    );
    for (let i = 0; i < QUEUED_FRAMES; i++) feed();
    rt.start();
  }

  public stop(): void {
    const rt = this.rt;
    this.rt = null;
    if (!rt) return;
    try {
      if (rt.isStreamRunning()) rt.stop();
      if (rt.isStreamOpen()) rt.closeStream();
    } catch {
      // already closed
    }
  }
}
