import fs from 'node:fs';
import path from 'node:path';
import type { Song } from '@aura18/shared';
import { readGapless } from './mp3.js';

export type StemRole = 'base' | 'click' | 'cue';
export const STEM_ROLES: StemRole[] = ['base', 'click', 'cue'];

/** "Don’t Stop Believin'" and "dont stop believin" match: case, accents, quotes, punctuation ignored */
export function normalizeTitle(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’‘`´"“”]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "Alba Chiara - base.wav" (or .mp3) -> { title: "Alba Chiara", role: "base" } (as Reaper's "$region - $track") */
export function parseStemFile(fileName: string): { title: string; role: StemRole } | null {
  const m = /^(.+?)\s*-\s*(base|click|cue)\.(wav|mp3)$/i.exec(fileName.trim());
  return m ? { title: m[1].trim(), role: m[2].toLowerCase() as StemRole } : null;
}

export interface SongStems {
  base?: string;
  click?: string;
  cue?: string;
}

export interface BackingScan {
  /** songId -> stem files found */
  bySong: Map<string, SongStems>;
  /** Audio files whose title matches no song (shown to the user to fix the name) */
  unmatched: string[];
}

/** Match the WAV files of the backing folder to the repertoire by title */
export function scanBackingDir(dir: string, songs: Pick<Song, 'id' | 'title'>[]): BackingScan {
  const bySong = new Map<string, SongStems>();
  const unmatched: string[] = [];
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((f) => /\.(wav|mp3)$/i.test(f));
  } catch {
    return { bySong, unmatched };
  }
  const byTitle = new Map(songs.map((s) => [normalizeTitle(s.title), s.id]));
  for (const f of files) {
    const parsed = parseStemFile(f);
    const songId = parsed ? byTitle.get(normalizeTitle(parsed.title)) : undefined;
    if (!parsed || !songId) {
      unmatched.push(f);
      continue;
    }
    const entry = bySong.get(songId) ?? {};
    // WAV and MP3 of the same stem: the WAV wins (lossless)
    const prev = entry[parsed.role];
    if (!prev || (prev.toLowerCase().endsWith('.mp3') && f.toLowerCase().endsWith('.wav'))) entry[parsed.role] = path.join(dir, f);
    bySong.set(songId, entry);
  }
  return { bySong, unmatched };
}

/** Bytes read from the start of a file to find its length (headers only, never the audio) */
const HEADER_BYTES = 64 * 1024;

function readHead(file: string): { head: Buffer; size: number } | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(Math.min(HEADER_BYTES, size));
    const n = fs.readSync(fd, head, 0, head.length, 0);
    return { head: head.subarray(0, n), size };
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** MPEG audio frame header -> sample rate and samples per frame (Layer III) */
function mp3FrameInfo(b: Buffer, off: number): { rate: number; samplesPerFrame: number } | null {
  if (off + 4 > b.length || b[off] !== 0xff || (b[off + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[off + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layer = (b[off + 1] >> 1) & 3; // 1 = Layer III
  const rateIdx = (b[off + 2] >> 2) & 3;
  if (version === 1 || layer !== 1 || rateIdx === 3) return null;
  const base = [44100, 48000, 32000][rateIdx];
  const rate = version === 3 ? base : version === 2 ? base / 2 : base / 4;
  return { rate, samplesPerFrame: version === 3 ? 1152 : 576 };
}

/**
 * Length in seconds of a stem, from its header only (cheap: no decoding). WAV: data size; MP3:
 * the Xing/Info frame count written by LAME/Reaper. null = unknown (e.g. MP3 without that tag).
 */
export function stemDurationSec(file: string): number | null {
  const r = readHead(file);
  if (!r) return null;
  const { head, size } = r;
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') {
    let off = 12;
    let byteRate = 0;
    while (off + 8 <= head.length) {
      const id = head.toString('ascii', off, off + 4);
      const chunk = head.readUInt32LE(off + 4);
      const body = off + 8;
      if (id === 'fmt ' && body + 16 <= head.length) byteRate = head.readUInt16LE(body + 2) * head.readUInt32LE(body + 4) * (head.readUInt16LE(body + 14) / 8);
      else if (id === 'data') {
        if (!byteRate) return null;
        // A file still being written / cut short: what is really there
        const bytes = Math.min(chunk, Math.max(0, size - body));
        return bytes / byteRate;
      }
      off = body + chunk + (chunk % 2);
    }
    return null;
  }
  if (!/\.mp3$/i.test(file)) return null;
  const g = readGapless(head);
  if (!g || g.frames === null) return null;
  let off = 0;
  if (head.toString('ascii', 0, 3) === 'ID3' && head.length > 10) off = 10 + ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9]);
  while (off + 4 < head.length && !(head[off] === 0xff && (head[off + 1] & 0xe0) === 0xe0)) off++;
  const info = mp3FrameInfo(head, off);
  if (!info) return null;
  const samples = g.frames * info.samplesPerFrame - g.encoderDelay - g.padding;
  return samples > 0 ? samples / info.rate : null;
}
