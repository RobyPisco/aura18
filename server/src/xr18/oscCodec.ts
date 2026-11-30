export type OscArg =
  | { type: 'i'; value: number }
  | { type: 'f'; value: number }
  | { type: 's'; value: string }
  | { type: 'b'; value: Buffer };

export interface OscMessage {
  address: string;
  args: OscArg[];
}

function pad4(len: number): number {
  return (len + 4) & ~3;
}

function writeOscString(str: string): Buffer {
  const strBuf = Buffer.from(str, 'utf8');
  const paddedLen = pad4(strBuf.length);
  const out = Buffer.alloc(paddedLen, 0);
  strBuf.copy(out, 0);
  return out;
}

function readOscString(buf: Buffer, offset: number): { value: string; nextOffset: number } {
  let end = offset;
  while (end < buf.length && buf[end] !== 0) end++;
  const value = buf.toString('utf8', offset, end);
  const nextOffset = pad4(end - offset) + offset;
  return { value, nextOffset };
}

export function encodeOsc(address: string, args: OscArg[] = []): Buffer {
  const parts: Buffer[] = [writeOscString(address)];
  const typeTags = ',' + args.map((a) => a.type).join('');
  parts.push(writeOscString(typeTags));

  for (const arg of args) {
    if (arg.type === 'i') {
      const b = Buffer.alloc(4);
      b.writeInt32BE(Math.round(arg.value), 0);
      parts.push(b);
    } else if (arg.type === 'f') {
      const b = Buffer.alloc(4);
      b.writeFloatBE(arg.value, 0);
      parts.push(b);
    } else if (arg.type === 's') {
      parts.push(writeOscString(arg.value));
    } else if (arg.type === 'b') {
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeInt32BE(arg.value.length, 0);
      const paddedLen = (arg.value.length + 3) & ~3;
      const blobBuf = Buffer.alloc(paddedLen, 0);
      arg.value.copy(blobBuf, 0);
      parts.push(lenBuf, blobBuf);
    }
  }

  return Buffer.concat(parts);
}

export function decodeOsc(buf: Buffer): OscMessage | null {
  if (buf.length < 4 || buf[0] !== 0x2f /* '/' */) return null;
  const addr = readOscString(buf, 0);
  if (addr.nextOffset >= buf.length) {
    return { address: addr.value, args: [] };
  }

  const tags = readOscString(buf, addr.nextOffset);
  if (!tags.value.startsWith(',')) {
    return { address: addr.value, args: [] };
  }

  const args: OscArg[] = [];
  let offset = tags.nextOffset;

  for (let i = 1; i < tags.value.length; i++) {
    const t = tags.value[i];
    if (t === 'i' && offset + 4 <= buf.length) {
      args.push({ type: 'i', value: buf.readInt32BE(offset) });
      offset += 4;
    } else if (t === 'f' && offset + 4 <= buf.length) {
      args.push({ type: 'f', value: buf.readFloatBE(offset) });
      offset += 4;
    } else if (t === 's' && offset < buf.length) {
      const s = readOscString(buf, offset);
      args.push({ type: 's', value: s.value });
      offset = s.nextOffset;
    } else if (t === 'b' && offset + 4 <= buf.length) {
      const len = buf.readInt32BE(offset);
      offset += 4;
      const slice = buf.subarray(offset, Math.min(buf.length, offset + len));
      args.push({ type: 'b', value: Buffer.from(slice) });
      offset += (len + 3) & ~3;
    }
  }

  return { address: addr.value, args };
}

/**
 * Parse Behringer X-Air /meters/1 or /meters/4 binary blob.
 * Format: 4-byte little-endian count of int16 values, followed by N int16 LE signed fixed-point values
 * (where 0 = 0 dBFS, -32768 = -128 dBFS; scale = val / 256.0 dB).
 */
export function parseXr18MeterBlob(blob: Buffer): number[] {
  if (blob.length < 4) return [];
  const count = blob.readInt32LE(0);
  const maxCount = Math.min(count, Math.floor((blob.length - 4) / 2));
  const out: number[] = new Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const raw = blob.readInt16LE(4 + i * 2);
    const db = raw / 256.0; // -128 .. 0 dB
    // Map -60dB..0dB -> 0..1 smoothly for UI meters
    out[i] = Math.max(0, Math.min(1, (db + 60) / 60));
  }
  return out;
}

/**
 * Parse Behringer X-Air /meters/4 (100-band RTA) binary blob.
 * Narrow 1/10-octave RTA bins naturally sit between -90 dBFS and -18 dBFS,
 * so we map -90 dB .. -18 dB -> 0..1 for a crisp, responsive live spectrum.
 */
export function parseXr18RtaBlob(blob: Buffer): number[] {
  if (blob.length < 4) return [];
  const count = blob.readInt32LE(0);
  const maxCount = Math.min(count, Math.floor((blob.length - 4) / 2));
  const out: number[] = new Array(maxCount);
  for (let i = 0; i < maxCount; i++) {
    const raw = blob.readInt16LE(4 + i * 2);
    const db = raw / 256.0;
    out[i] = Math.max(0, Math.min(1, (db + 90) / 72));
  }
  return out;
}

/**
 * Parse Behringer X-Air /meters/6 (ALL DYN) binary blob (39 signed int16LE values in 1/256 dB):
 * - 0..15: 16 Channel Gate attenuations (0 dB = open, negative dB = attenuated)
 * - 16..31: 16 Channel Compressor gain reductions (0 dB = no GR, -24 dB = full GR)
 * - 32..37: 6 Bus Compressor gain reductions
 * - 38: Main LR Compressor gain reduction
 */
export function parseXr18DynBlob(blob: Buffer): {
  gateOpen: number[];
  gr: number[];
  busGr: number[];
  lrGr: number;
} {
  const gateOpen = new Array(16).fill(1);
  const gr = new Array(16).fill(0);
  const busGr = new Array(6).fill(0);
  let lrGr = 0;

  if (blob.length < 4) return { gateOpen, gr, busGr, lrGr };
  const count = Math.min(blob.readInt32LE(0), Math.floor((blob.length - 4) / 2));

  const readReductionDb = (idx: number): number => {
    if (idx >= count) return 0;
    const db = blob.readInt16LE(4 + idx * 2) / 256.0;
    return Math.max(0, -db);
  };

  for (let i = 0; i < 16; i++) {
    gateOpen[i] = Math.max(0, Math.min(1, 1 - readReductionDb(i) / 40));
    gr[i] = Math.max(0, Math.min(1, readReductionDb(16 + i) / 24));
  }
  for (let b = 0; b < 6; b++) {
    busGr[b] = Math.max(0, Math.min(1, readReductionDb(32 + b) / 24));
  }
  lrGr = Math.max(0, Math.min(1, readReductionDb(38) / 24));

  return { gateOpen, gr, busGr, lrGr };
}

/**
 * Parse Behringer X-Air /meters/7 (AUTOMIX GAINS) binary blob (16 signed int16LE values in 1/256 dB).
 */
export function parseXr18AutomixBlob(blob: Buffer): number[] {
  const out = new Array(16).fill(0);
  if (blob.length < 4) return out;
  const count = Math.min(16, blob.readInt32LE(0), Math.floor((blob.length - 4) / 2));
  for (let i = 0; i < count; i++) {
    out[i] = Number((blob.readInt16LE(4 + i * 2) / 256.0).toFixed(1));
  }
  return out;
}
