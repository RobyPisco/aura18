import { tk } from '@aura18/shared';
import { MPEGDecoder } from 'mpg123-decoder';
import { WavError, type MonoAudio } from './wav.js';

/** Delay every MP3 decoder adds (mpg123 here does not remove it) */
const DECODER_DELAY = 529;
/** Encoder delay of LAME when the file does not say it (no LAME tag) */
const DEFAULT_ENCODER_DELAY = 576;

export interface Mp3Gapless {
  /** Silence added by the encoder at the start, in samples */
  encoderDelay: number;
  /** Silence added at the end */
  padding: number;
  /** Audio frames in the file, without the Xing/Info header frame (null = unknown) */
  frames: number | null;
}

/** Reads the Xing/Info + LAME tag that Reaper (LAME) writes: exact start delay and end padding */
export function readGapless(buf: Buffer): Mp3Gapless | null {
  let off = 0;
  if (buf.toString('ascii', 0, 3) === 'ID3' && buf.length > 10) {
    // ID3v2 size is "syncsafe": 7 bits per byte
    off = 10 + ((buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9]);
  }
  // First frame sync
  while (off + 4 < buf.length && !(buf[off] === 0xff && (buf[off + 1] & 0xe0) === 0xe0)) off++;
  if (off + 4 >= buf.length) return null;
  const window = buf.subarray(off, Math.min(buf.length, off + 200));
  let tag = window.indexOf('Xing');
  if (tag < 0) tag = window.indexOf('Info');
  if (tag < 0) return null;
  let p = off + tag + 4;
  const flags = buf.readUInt32BE(p);
  p += 4;
  let frames: number | null = null;
  if (flags & 1) {
    frames = buf.readUInt32BE(p);
    p += 4;
  }
  if (flags & 2) p += 4; // bytes
  if (flags & 4) p += 100; // TOC
  if (flags & 8) p += 4; // quality
  if (p + 24 > buf.length) return null;
  const enc = buf.toString('ascii', p, p + 4);
  if (!/^(LAME|Lavc|Lavf|L3.9|GOGO)/.test(enc)) return { encoderDelay: DEFAULT_ENCODER_DELAY, padding: 0, frames };
  const b0 = buf[p + 21];
  const b1 = buf[p + 22];
  const b2 = buf[p + 23];
  return { encoderDelay: (b0 << 4) | (b1 >> 4), padding: ((b1 & 0x0f) << 8) | b2, frames };
}

/** Decode an MP3 to mono, with the encoder/decoder silence removed so stems stay sample-aligned */
export async function decodeMp3(buf: Buffer): Promise<MonoAudio> {
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    const r = decoder.decode(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    if (!r.samplesDecoded || !r.channelData.length) throw new WavError(tk('MP3 illeggibile'));
    const ch = r.channelData;
    const total = r.samplesDecoded;
    const mono = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      let s = 0;
      for (let c = 0; c < ch.length; c++) s += ch[c][i];
      mono[i] = s / ch.length;
    }
    const g = readGapless(buf);
    const spf = r.sampleRate >= 32000 ? 1152 : 576; // samples per frame (MPEG-1 vs MPEG-2/2.5)
    // Some decoders output the Xing/Info frame as silence: skip it too when that happened
    const infoFrameAsAudio = g?.frames != null && total === (g.frames + 1) * spf ? spf : 0;
    const start = infoFrameAsAudio + (g ? g.encoderDelay : DEFAULT_ENCODER_DELAY) + DECODER_DELAY;
    const end = g?.frames != null ? infoFrameAsAudio + g.frames * spf - g.padding + DECODER_DELAY : total;
    return { sampleRate: r.sampleRate, samples: mono.slice(Math.min(start, total), Math.max(start, Math.min(end, total))) };
  } finally {
    decoder.free();
  }
}
