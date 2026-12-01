import { tk } from '@aura18/shared';
/**
 * Minimal WAV reader for backing tracks: PCM 16/24/32-bit integer or 32-bit float, any
 * channel count (mixed down to mono), any sample rate (converted to the output rate).
 */
export interface MonoAudio {
  sampleRate: number;
  samples: Float32Array;
}

export class WavError extends Error {}

export function decodeWav(buf: Buffer): MonoAudio {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new WavError(tk('Non è un file WAV'));
  }
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let data: Buffer | null = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      let format = buf.readUInt16LE(body);
      if (format === 0xfffe && size >= 26) format = buf.readUInt16LE(body + 24); // WAVE_FORMAT_EXTENSIBLE
      fmt = { format, channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(buf.length, body + size));
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new WavError(tk('WAV incompleto (mancano formato o dati)'));
  const { format, channels, rate, bits } = fmt;
  const isFloat = format === 3;
  if (!(format === 1 || isFloat) || channels < 1) throw new WavError(tk('Formato WAV non supportato (usa PCM o float)'));
  const bytes = bits / 8;
  if (![2, 3, 4].includes(bytes) || (isFloat && bytes !== 4)) throw new WavError(tk('Profondità non supportata: usa file a 16, 24 o 32 bit'));
  const frames = Math.floor(data.length / (bytes * channels));
  const out = new Float32Array(frames);
  const read = (p: number): number => {
    if (isFloat) return data!.readFloatLE(p);
    if (bytes === 2) return data!.readInt16LE(p) / 32768;
    if (bytes === 3) return data!.readIntLE(p, 3) / 8388608;
    return data!.readInt32LE(p) / 2147483648;
  };
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read((f * channels + c) * bytes);
    out[f] = sum / channels;
  }
  return { sampleRate: rate, samples: out };
}

/** Taps on each side of the windowed-sinc kernel and fractional positions in the table */
const HALF = 16;
const PHASES = 1024;
const kernels = new Map<number, Float32Array>();

/** Blackman-windowed sinc, one row per fractional position, each row summing to 1 */
function kernelTable(cutoff: number): Float32Array {
  const hit = kernels.get(cutoff);
  if (hit) return hit;
  const width = 2 * HALF;
  const t = new Float32Array((PHASES + 1) * width);
  for (let ph = 0; ph <= PHASES; ph++) {
    const frac = ph / PHASES;
    let sum = 0;
    for (let j = 0; j < width; j++) {
      const x = j - HALF + 1 - frac; // distance from the wanted position
      const s = x === 0 ? 1 : Math.sin(Math.PI * x * cutoff) / (Math.PI * x * cutoff);
      const w = 0.42 + 0.5 * Math.cos((Math.PI * x) / HALF) + 0.08 * Math.cos((2 * Math.PI * x) / HALF);
      const v = Math.abs(x) >= HALF ? 0 : s * w;
      t[ph * width + j] = v;
      sum += v;
    }
    for (let j = 0; j < width; j++) t[ph * width + j] /= sum;
  }
  kernels.set(cutoff, t);
  return t;
}

/**
 * Sample-rate conversion with a windowed-sinc filter (e.g. 44.1 kHz MP3s -> the mixer's 48 kHz),
 * clean enough for the backing track that goes to the PA. A no-op when rates already match.
 */
export function resample(audio: MonoAudio, rate: number): Float32Array {
  if (audio.sampleRate === rate) return audio.samples;
  const ratio = audio.sampleRate / rate;
  // Going down in rate: cut below the new Nyquist; going up: keep the full band (small margin)
  const cutoff = ratio > 1 ? 0.95 / ratio : 0.95;
  const table = kernelTable(cutoff);
  const width = 2 * HALF;
  const src = audio.samples;
  const last = src.length - 1;
  const n = Math.floor(src.length / ratio);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * ratio;
    const k = Math.floor(p);
    const row = Math.round((p - k) * PHASES) * width;
    let acc = 0;
    const first = k - HALF + 1;
    if (first >= 0 && first + width - 1 <= last) {
      for (let j = 0; j < width; j++) acc += src[first + j] * table[row + j];
    } else {
      for (let j = 0; j < width; j++) {
        const idx = first + j;
        if (idx >= 0 && idx <= last) acc += src[idx] * table[row + j];
      }
    }
    out[i] = acc;
  }
  return out;
}
