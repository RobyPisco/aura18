import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { BackingResumeOffer, BackingState, ShowState, Song } from '@aura18/shared';

/**
 * Crash recovery. A small journal in the data folder says what was going on (setlist, song,
 * playing or not, position) and whether AURA was closed properly. If the server dies in the
 * middle of a song (crash, killed, window closed), the next start gets that song ready a couple
 * of seconds before where it stopped, and the stage shows "Riprendi <titolo> da m:ss".
 * Audio never starts by itself: a person taps Riprendi.
 */

export interface RecoveryJournal {
  v: 1;
  activeSetlistId: string | null;
  activeSongId: string | null;
  /** Song in the backing player (playing or prepared) */
  songId: string | null;
  playing: boolean;
  positionSec: number;
  /** When this was written (ms since epoch) */
  at: number;
  /** True only after a proper shutdown (Ctrl+C, "Ferma AURA 18", service stop) */
  clean: boolean;
  /** Resume point still waiting for a tap: kept if AURA dies again before it is used */
  resume: BackingResumeOffer | null;
}

/** Seconds played again before the crash point, so the band can hear where they are */
export const PRE_ROLL_SEC = 2;
/** An older crash is not offered any more (the next day it would only be confusing) */
export const RESUME_MAX_AGE_MS = 6 * 3600 * 1000;

const isStrOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseOffer(o: unknown): BackingResumeOffer | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (typeof r.songId !== 'string' || typeof r.title !== 'string' || !isStrOrNull(r.setlistId)) return null;
  if (!isNum(r.positionSec) || !isNum(r.fromSec) || !isNum(r.savedAt) || r.fromSec < 0) return null;
  return { songId: r.songId, title: r.title, setlistId: r.setlistId, positionSec: r.positionSec, fromSec: r.fromSec, savedAt: r.savedAt };
}

/** A damaged or truncated journal (or anything unexpected in it) counts as no journal */
export function parseJournal(text: string): RecoveryJournal | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const r = j as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (!isStrOrNull(r.activeSetlistId) || !isStrOrNull(r.activeSongId) || !isStrOrNull(r.songId)) return null;
  if (typeof r.playing !== 'boolean' || typeof r.clean !== 'boolean') return null;
  if (!isNum(r.positionSec) || r.positionSec < 0 || !isNum(r.at)) return null;
  return {
    v: 1,
    activeSetlistId: r.activeSetlistId,
    activeSongId: r.activeSongId,
    songId: r.songId,
    playing: r.playing,
    positionSec: r.positionSec,
    at: r.at,
    clean: r.clean,
    resume: parseOffer(r.resume),
  };
}

export function readJournal(file: string): RecoveryJournal | null {
  try {
    return parseJournal(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // no journal yet
  }
}

/** Length of one bar, if the song's tempo and time signature say it (else null) */
export function barSeconds(song: Pick<Song, 'bpm' | 'timeSig'> | undefined): number | null {
  if (!song || !(song.bpm > 20 && song.bpm < 400)) return null;
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(song.timeSig ?? '');
  if (!m) return null;
  const num = Number(m[1]);
  const den = Number(m[2]);
  if (!num) return null;
  // Compound meters (6/8, 9/8, 12/8): the bpm counts the dotted beats
  const beats = den === 8 && num % 3 === 0 ? num / 3 : num;
  const sec = (beats * 60) / song.bpm;
  return sec > 0 && sec <= 8 ? sec : null;
}

/**
 * Where to restart: PRE_ROLL_SEC before the crash point, moved back to the start of its bar
 * when the tempo is known (the click track is taken to start on bar 1 at 0:00).
 */
export function resumeFrom(positionSec: number, song?: Pick<Song, 'bpm' | 'timeSig'>, preRoll = PRE_ROLL_SEC): number {
  const t = Math.max(0, positionSec - preRoll);
  const bar = barSeconds(song);
  if (!bar) return Math.floor(t * 1000) / 1000;
  // A hair of tolerance so 7.9999999 is still bar 4
  const n = Math.floor(t / bar + 1e-6);
  return Math.max(0, Math.round(n * bar * 1000) / 1000);
}

/** What the previous run left behind: a song to resume, or nothing */
export function resumeOfferAfter(prev: RecoveryJournal | null, show: ShowState, now = Date.now()): BackingResumeOffer | null {
  if (!prev || prev.clean) return null;
  if (now - prev.at > RESUME_MAX_AGE_MS) return null;
  if (prev.playing && prev.songId) {
    const song = show.songs.find((s) => s.id === prev.songId);
    if (!song) return null;
    return {
      songId: song.id,
      title: song.title,
      setlistId: prev.activeSetlistId,
      positionSec: prev.positionSec,
      fromSec: resumeFrom(prev.positionSec, song),
      savedAt: prev.at,
    };
  }
  // Died again before the band tapped Riprendi: the same offer is still valid
  if (prev.resume && show.songs.some((s) => s.id === prev.resume!.songId)) return prev.resume;
  return null;
}

/** Setlist + song to make active again after an unclean exit (null = leave as is) */
export function restoreTarget(
  prev: RecoveryJournal | null,
  offer: BackingResumeOffer | null,
  show: ShowState,
): { setlistId: string | null; songId: string } | null {
  if (!prev || prev.clean) return null;
  const songId = offer?.songId ?? prev.activeSongId;
  if (!songId || !show.songs.some((s) => s.id === songId)) return null;
  const setlistId = offer?.setlistId ?? prev.activeSetlistId;
  const validSetlist = setlistId === null || show.setlists.some((s) => s.id === setlistId) ? setlistId : show.activeSetlistId;
  if (validSetlist === show.activeSetlistId && songId === show.activeSongId) return null;
  return { setlistId: validSetlist, songId };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Antivirus/indexers on Windows may hold the file for a moment: retry the rename briefly */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 4 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw e;
      await sleep(20 * (i + 1));
    }
  }
}

/** Write temp + flush to disk + rename: the journal is always either the old or the new one */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(text, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await renameRetry(tmp, file);
}

export function writeAtomicSync(file: string, text: string): void {
  const tmp = `${file}.tmp-final`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch {
    fs.renameSync(tmp, file); // once more (file briefly held on Windows)
  }
}

/**
 * Asynchronous journal writer: the disk work runs off the main thread (which feeds the sound
 * card), one write at a time; while one is in progress only the newest content waits.
 */
export class JournalWriter {
  private pending: string | null = null;
  private inFlight: Promise<void> | null = null;
  private closed = false;
  /** Disk time of the writes (thread pool) and time spent on the main thread to request them */
  public readonly stats = { writes: 0, failures: 0, lastDiskMs: 0, maxDiskMs: 0, totalDiskMs: 0, maxMainThreadMs: 0 };

  /** False after a write failed, until one succeeds again */
  private healthy = true;

  /**
   * @param onHealth called only when writing starts failing (disk full, drive removed) or works
   * again: a failure repeated at every write is reported once
   */
  constructor(
    private readonly file: string,
    private readonly onHealth?: (ok: boolean, error?: string) => void,
  ) {}

  private setHealthy(ok: boolean, error?: string): void {
    if (ok === this.healthy) return;
    this.healthy = ok;
    try {
      this.onHealth?.(ok, error);
    } catch {
      // a broken listener never stops the journal
    }
  }

  public isHealthy(): boolean {
    return this.healthy;
  }

  public write(j: RecoveryJournal): void {
    if (this.closed) return;
    const t0 = performance.now();
    this.pending = JSON.stringify(j);
    if (!this.inFlight) this.inFlight = this.drain();
    this.stats.maxMainThreadMs = Math.max(this.stats.maxMainThreadMs, performance.now() - t0);
  }

  private async drain(): Promise<void> {
    while (this.pending !== null && !this.closed) {
      const text = this.pending;
      this.pending = null;
      const t0 = performance.now();
      try {
        await writeAtomic(this.file, text);
        const ms = performance.now() - t0;
        this.stats.writes++;
        this.stats.lastDiskMs = ms;
        this.stats.totalDiskMs += ms;
        this.stats.maxDiskMs = Math.max(this.stats.maxDiskMs, ms);
        this.setHealthy(true);
      } catch (e) {
        this.stats.failures++; // next change writes again
        this.setHealthy(false, (e as NodeJS.ErrnoException).code ?? (e as Error).message);
      }
    }
    this.inFlight = null;
  }

  public async idle(): Promise<void> {
    while (this.inFlight) await this.inFlight;
  }

  /** Last word, written synchronously once the write in progress (if any) is done */
  public async close(last: RecoveryJournal, timeoutMs = 500): Promise<void> {
    this.closed = true;
    this.pending = null;
    await Promise.race([this.idle(), sleep(timeoutMs)]);
    try {
      writeAtomicSync(this.file, JSON.stringify(last));
    } catch {
      // read-only disk: next start just offers a resume it did not need
    }
  }
}

export interface RecoveryDeps {
  file: string;
  getShow(): ShowState;
  getBacking(): Pick<BackingState, 'status' | 'songId' | 'positionSec' | 'resume'>;
  now?: () => number;
  /** While playing, the position is saved about this often */
  intervalMs?: number;
  /** The journal cannot be written (false, with the error code) / can again (true); once per change */
  onWriteHealth?(ok: boolean, error?: string): void;
}

export class RecoveryManager {
  /** The journal of the previous run (null = first run or unreadable) */
  public readonly previous: RecoveryJournal | null;
  private readonly writer: JournalWriter;
  private armed = false;
  private lastKey = '';
  private lastWrite = 0;

  constructor(private readonly deps: RecoveryDeps) {
    this.previous = readJournal(deps.file);
    this.writer = new JournalWriter(deps.file, deps.onWriteHealth);
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** The previous run ended without a proper shutdown */
  public wasUnclean(): boolean {
    return this.previous !== null && !this.previous.clean;
  }

  public offer(): BackingResumeOffer | null {
    return resumeOfferAfter(this.previous, this.deps.getShow(), this.now());
  }

  public get stats() {
    return this.writer.stats;
  }

  public snapshot(clean = false): RecoveryJournal {
    const show = this.deps.getShow();
    const b = this.deps.getBacking();
    return {
      v: 1,
      activeSetlistId: show.activeSetlistId,
      activeSongId: show.activeSongId,
      songId: b.songId,
      playing: b.status === 'playing',
      positionSec: Math.max(0, Math.round(b.positionSec * 1000) / 1000),
      at: this.now(),
      clean,
      resume: clean ? null : (b.resume ?? null),
    };
  }

  /**
   * Start journaling. Until then the previous journal is left untouched, so dying again while
   * starting up never loses the resume point.
   */
  public start(): void {
    this.armed = true;
    this.update(true);
  }

  /**
   * Called on every change of the show or of the backing player (4x/s while playing): written
   * at once when something meaningful changed, otherwise about once a second while playing.
   */
  public update(force = false): void {
    if (!this.armed) return;
    const j = this.snapshot();
    const key = [j.activeSetlistId, j.activeSongId, j.songId, j.playing, j.resume?.songId, j.resume?.fromSec].join('|');
    const t = this.now();
    if (!force && key === this.lastKey && !(j.playing && t - this.lastWrite >= (this.deps.intervalMs ?? 1000))) return;
    this.lastKey = key;
    this.lastWrite = t;
    this.writer.write(j);
  }

  /** Proper shutdown: the next start offers nothing */
  public async shutdown(): Promise<void> {
    this.armed = false;
    await this.writer.close(this.snapshot(true));
  }

  public idle(): Promise<void> {
    return this.writer.idle();
  }
}
