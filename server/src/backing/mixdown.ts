import { tk } from '@aura18/shared';
import fs from 'node:fs';
import { decodeWav, resample, type MonoAudio } from './wav.js';
import { decodeMp3 } from './mp3.js';
import type { SongStems } from './library.js';

export const OUTPUT_RATE = 48000;
export const FRAME = 480; // 10 ms

/**
 * Every stem is lowered by this much: MP3s exported "to the max" peak above 0 dBFS (the user's
 * reach +3.6) and click + cue are summed. Same for every song, so levels stay consistent; the
 * mixer channels 5 and 6 make it up once.
 */
export const HEADROOM_DB = 6;
const HEADROOM = Math.pow(10, -HEADROOM_DB / 20);

export interface Mixdown {
  /** Interleaved stereo: L = click + cue (channel 5), R = base (channel 6) */
  pcm: Float32Array;
  frames: number;
  stems: { base: boolean; click: boolean; cue: boolean };
  /** Loudest click/cue sample as played: the in-ear voice is matched to it */
  clickPeak: number;
  /** dB lowered beyond the fixed headroom because the song was still too hot */
  extraDb: number;
}

function peak(a: Float32Array | null): number {
  let p = 0;
  if (a) for (let i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
}

/** Read the stems (WAV or MP3), convert them to 48 kHz and mix them into the two USB channels */
export async function mixStems(stems: SongStems): Promise<Mixdown> {
  const read = async (f?: string) => {
    if (!f) return null;
    const buf = await fs.promises.readFile(f);
    const audio: MonoAudio = f.toLowerCase().endsWith('.mp3') ? await decodeMp3(buf) : decodeWav(buf);
    return resample(audio, OUTPUT_RATE);
  };
  const [base, click, cue] = await Promise.all([read(stems.base), read(stems.click), read(stems.cue)]);
  if (!base && !click && !cue) throw new Error(tk('Nessuna traccia trovata per questo brano'));
  const frames = Math.max(base?.length ?? 0, click?.length ?? 0, cue?.length ?? 0);
  const pcm = new Float32Array(frames * 2);
  let top = 0;
  for (let i = 0; i < frames; i++) {
    const l = (click?.[i] ?? 0) + (cue?.[i] ?? 0);
    const r = base?.[i] ?? 0;
    pcm[i * 2] = l;
    pcm[i * 2 + 1] = r;
    top = Math.max(top, Math.abs(l), Math.abs(r));
  }
  // Fixed headroom; a song still too hot is lowered a bit more (never clipped)
  const gain = top * HEADROOM > 0.98 ? 0.98 / top : HEADROOM;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  return {
    pcm,
    frames,
    stems: { base: !!base, click: !!click, cue: !!cue },
    clickPeak: (peak(click) || peak(cue)) * gain,
    extraDb: gain < HEADROOM ? 20 * Math.log10(HEADROOM / gain) : 0,
  };
}
