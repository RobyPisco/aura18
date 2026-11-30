import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Where AURA 18 keeps its data (PIN, devices, mixes, profiles, setlists...).
 * - Development: <project>/data, as always.
 * - Installed: the launcher sets AURA18_DATA_DIR to the user's AppData folder, because the
 *   program folder (Program Files) is read-only and updates must never touch the data.
 */
export const DATA_DIR = process.env.AURA18_DATA_DIR || path.resolve(__dirname, '../../data');

/** Multitrack recordings (installed: Documents\AURA 18\Registrazioni) */
export const RECORDINGS_DIR = process.env.AURA18_RECORDINGS_DIR || path.resolve(__dirname, '../../../recordings');

/**
 * Backing tracks exported from Reaper (WAV or MP3): "<Titolo> - base.wav", "<Titolo> - click.wav",
 * "<Titolo> - cue.wav" (installed: Documents\AURA 18\Basi, set by the launcher).
 */
export const BACKING_DIR =
  process.env.AURA18_BACKING_DIR || path.join(process.env.USERPROFILE || process.env.HOME || '.', 'Documents', 'AURA 18', 'Basi');

/** Crash-safe autosave of the mixer state */
export const AUTOSAVE_FILE = process.env.AURA18_DATA_DIR
  ? path.join(DATA_DIR, 'autosave-latest.json')
  : path.resolve(__dirname, '../data/autosave-latest.json');

export const dataFile = (name: string) => path.join(DATA_DIR, name);
