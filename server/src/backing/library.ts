import fs from 'node:fs';
import path from 'node:path';
import type { Song } from '@aura18/shared';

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
