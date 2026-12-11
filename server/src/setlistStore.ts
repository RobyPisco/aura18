import { tk } from '@aura18/shared';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { Setlist, ShowState, Song } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const SETLISTS_FILE = path.join(DATA_DIR, 'setlists.json');
/** One PDF file per song (no longer embedded in setlists.json: it was resent to every phone) */
const PDF_DIR = path.join(DATA_DIR, 'pdfs');
const MAX_PDF_BYTES = 40 * 1024 * 1024;
const pdfFile = (songId: string) => path.join(PDF_DIR, `${songId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);

function createSeedShow(): ShowState {
  // Example songs written for AURA 18 (titles, lyrics and chords are original: no third-party lyrics)
  const songs: Song[] = [
    {
      id: 'song-1',
      title: 'Midnight Highway',
      artist: 'The Example Band',
      key: 'Am',
      startNote: 'A3',
      whoStarts: 'Piano + Voce',
      countIn: '1-2-3-4',
      bpm: 92,
      timeSig: '4/4',
      durationSec: 236,
      notes: 'Piano e voce da soli. Batteria entra al 2° ritornello.',
      syncDelayBpm: true,
      lyricsChords: `{Intro}
[Am]   [F]   [C]   [G]

{Strofa 1}
[Am]Headlights on the [F]empty road
[C]Every mile a [G]story told
[Am]Radio is [F]playing low
[C]Somewhere only [G]we can go

{Ritornello}
[F]Ride the midnight [C]highway
[G]Till the morning [Am]light
[F]Leave the city [C]sleeping
[G]We are young to[Am]night`,
    },
    {
      id: 'song-2',
      title: 'Neon Rain',
      artist: 'The Example Band',
      key: 'E',
      startNote: 'E3',
      whoStarts: 'Chitarra',
      countIn: '1-2-3-4',
      bpm: 120,
      timeSig: '4/4',
      durationSec: 214,
      notes: 'Chitarra apre con il riff. Delay a tempo sulla voce.',
      syncDelayBpm: true,
      lyricsChords: `{Intro}
[E]   [B]   [C#m]   [A]

{Strofa 1}
[E]Colours on the [B]window pane
[C#m]Dancing in the [A]neon rain
[E]Every light a [B]different name
[C#m]Nothing ever [A]looks the same

{Ritornello}
[A]Let it fall, let it [E]shine
[B]Every drop is a [C#m]sign`,
    },
    {
      id: 'song-3',
      title: 'Paper Boats',
      artist: 'The Example Band',
      key: 'G',
      startNote: 'G3',
      whoStarts: 'Chitarra acustica',
      countIn: 'Libero (ad lib)',
      bpm: 78,
      timeSig: '4/4',
      durationSec: 245,
      notes: 'Acustica e voce. Tutti dentro alla seconda strofa.',
      syncDelayBpm: false,
      lyricsChords: `{Strofa 1}
[G]We made paper [D]boats in May
[Em]Let the river [C]take them away
[G]Every one a [D]wish we made
[Em]Floating where the [C]children played

{Ritornello}
[C]Sail away, [G]sail away
[D]Bring them home some [Em]other day`,
    },
    {
      id: 'song-4',
      title: 'Last Train Home',
      artist: 'The Example Band',
      key: 'Dm',
      startNote: 'D2',
      whoStarts: 'Batteria',
      countIn: '2 battute groove',
      bpm: 104,
      timeSig: '4/4',
      durationSec: 228,
      notes: 'Batteria 2 battute da sola, poi basso e tastiere.',
      syncDelayBpm: false,
      lyricsChords: `{Groove}
[Dm7]  (riff di basso)

{Strofa 1}
[Dm7]Station clock is running late
[Dm7]Coffee cold and nothing on my plate

{Ritornello}
[Bb]Last train [C]home, don't leave without [Dm7]me
[Bb]Last train [C]home, it's where I want to [Dm7]be`,
    },
  ];
  const setlists: Setlist[] = [
    {
      id: 'set-1',
      name: 'Live Club Serata',
      venue: 'Main Stage',
      date: new Date().toISOString().slice(0, 10),
      songIds: ['song-1', 'song-2', 'song-3', 'song-4'],
    },
  ];

  return {
    songs,
    setlists,
    activeSetlistId: 'set-1',
    activeSongId: 'song-1',
  };
}

export class SetlistStore {
  private show: ShowState;

  constructor() {
    this.show = this.load();
    this.migrateEmbeddedPdfs();
  }

  /** Old data: PDFs embedded as base64 in the song -> separate files */
  private migrateEmbeddedPdfs(): void {
    let changed = false;
    for (const s of this.show.songs) {
      if (!s.pdfDataUrl) continue;
      const m = /^data:application\/pdf;base64,(.+)$/s.exec(s.pdfDataUrl);
      if (m) {
        fs.mkdirSync(PDF_DIR, { recursive: true });
        fs.writeFileSync(pdfFile(s.id), Buffer.from(m[1], 'base64'));
        s.pdfVersion = Date.now();
      }
      delete s.pdfDataUrl;
      changed = true;
    }
    if (changed) this.save();
  }

  /** Path of a song's PDF, if it has one */
  public pdfPath(songId: string): string | null {
    const s = this.show.songs.find((x) => x.id === songId);
    const f = pdfFile(songId);
    return s?.pdfVersion && fs.existsSync(f) ? f : null;
  }

  /** Store a song's PDF (must really be a PDF, max 40 MB) */
  public setPdf(songId: string, data: Buffer): { ok: true; song: Song } | { ok: false; error: string } {
    const s = this.show.songs.find((x) => x.id === songId);
    if (!s) return { ok: false, error: tk('Brano non trovato') };
    if (data.length > MAX_PDF_BYTES) return { ok: false, error: tk('Il PDF supera i 40 MB.') };
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, error: tk('Il file non è un PDF.') };
    fs.mkdirSync(PDF_DIR, { recursive: true });
    fs.writeFileSync(pdfFile(songId), data);
    s.pdfVersion = Date.now();
    this.save();
    return { ok: true, song: s };
  }

  /**
   * Same as setPdf, streamed straight to disk: a 40 MB score never sits in memory nor blocks
   * the thread that feeds the backing tracks (collecting + writing it in one go took ~50 ms).
   */
  public async setPdfFromStream(songId: string, src: Readable): Promise<{ ok: true; song: Song } | { ok: false; error: string }> {
    if (!this.show.songs.some((x) => x.id === songId)) {
      src.resume();
      return { ok: false, error: tk('Brano non trovato') };
    }
    await fs.promises.mkdir(PDF_DIR, { recursive: true });
    const final = pdfFile(songId);
    const tmp = `${final}.${process.pid}-${Date.now()}.part`;
    let size = 0;
    let head = Buffer.alloc(0);
    let tooBig = false;
    const check = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (head.length < 5) head = Buffer.concat([head, chunk.subarray(0, 5 - head.length)]);
        if (size > MAX_PDF_BYTES) {
          tooBig = true;
          cb(new Error('too big'));
        } else cb(null, chunk);
      },
    });
    try {
      await pipeline(src, check, fs.createWriteStream(tmp));
      if (head.toString('latin1') !== '%PDF-') throw new Error('not a pdf');
      try {
        await fs.promises.rename(tmp, final);
      } catch {
        // Windows: the old file is being downloaded right now
        await fs.promises.copyFile(tmp, final);
      }
    } catch {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
      src.resume(); // let the rest of the upload drain so the client gets the answer
      return { ok: false, error: tooBig ? tk('Il PDF supera i 40 MB.') : tk('Il file non è un PDF.') };
    }
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    const s = this.show.songs.find((x) => x.id === songId);
    if (!s) {
      await fs.promises.rm(final, { force: true }).catch(() => undefined);
      return { ok: false, error: tk('Brano non trovato') };
    }
    s.pdfVersion = Date.now();
    this.save();
    return { ok: true, song: s };
  }

  public removePdf(songId: string): Song | null {
    const s = this.show.songs.find((x) => x.id === songId);
    if (!s) return null;
    fs.rmSync(pdfFile(songId), { force: true });
    delete s.pdfVersion;
    this.save();
    return s;
  }

  private load(): ShowState {
    try {
      if (fs.existsSync(SETLISTS_FILE)) {
        return JSON.parse(fs.readFileSync(SETLISTS_FILE, 'utf8')) as ShowState;
      }
    } catch {
      // fallback to seed
    }
    const seed = createSeedShow();
    this.save(seed);
    return seed;
  }

  private save(data: ShowState = this.show): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETLISTS_FILE, JSON.stringify(data, null, 2), 'utf8');
  }

  public getState(): ShowState {
    return this.show;
  }

  public upsertSong(input: Partial<Song> & { id?: string }): Song {
    // The PDF is managed only through its own upload route
    const { pdfDataUrl: _legacy, pdfVersion: _v, ...song } = input;
    if ('introAnnouncement' in song) song.introAnnouncement = typeof song.introAnnouncement === 'string' ? song.introAnnouncement.trim().slice(0, 200) : '';
    const existing = song.id ? this.show.songs.find((s) => s.id === song.id) : undefined;
    if (existing) {
      Object.assign(existing, song);
      this.save();
      return existing;
    }
    const created: Song = {
      id: `song-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: song.title?.trim() || 'Nuovo Brano',
      artist: song.artist?.trim() || '',
      key: song.key?.trim() || 'C',
      startNote: song.startNote ?? '',
      whoStarts: song.whoStarts ?? '',
      countIn: song.countIn ?? '',
      bpm: Number(song.bpm) || 120,
      timeSig: song.timeSig || '4/4',
      durationSec: Number(song.durationSec) || 210,
      notes: song.notes ?? '',
      lyricsChords: song.lyricsChords ?? '',
      prompterText: song.prompterText ?? '',
      annotations: song.annotations ?? [],
      snapshotId: song.snapshotId,
      syncDelayBpm: song.syncDelayBpm ?? true,
      continueToNext: song.continueToNext === true,
      introAnnouncement: song.introAnnouncement ?? '',
      ...(song.midiCues ? { midiCues: song.midiCues } : {}),
      ...(song.midiClock !== undefined ? { midiClock: song.midiClock === true } : {}),
    };
    this.show.songs.push(created);
    this.save();
    return created;
  }

  public deleteSong(id: string): void {
    fs.rmSync(pdfFile(id), { force: true });
    this.show.songs = this.show.songs.filter((s) => s.id !== id);
    this.show.setlists.forEach((sl) => {
      sl.songIds = sl.songIds.filter((sid) => sid !== id);
    });
    if (this.show.activeSongId === id) {
      this.show.activeSongId = this.show.songs[0]?.id ?? null;
    }
    this.save();
  }

  public upsertSetlist(input: Partial<Setlist> & { id?: string }): Setlist {
    const setlist = { ...input };
    if (setlist.markers !== undefined) {
      const max = (setlist.songIds ?? this.show.setlists.find((s) => s.id === setlist.id)?.songIds ?? []).length;
      setlist.markers = (Array.isArray(setlist.markers) ? setlist.markers : [])
        .filter((m) => m && typeof m.label === 'string' && Number.isInteger(m.index))
        .slice(0, 30)
        .map((m) => ({
          id: typeof m.id === 'string' ? m.id.slice(0, 32) : `mk-${Math.random().toString(36).slice(2, 8)}`,
          index: Math.max(0, Math.min(max, m.index)),
          label: m.label.trim().slice(0, 30) || 'Set',
        }));
    }
    if (typeof setlist.name === 'string') setlist.name = setlist.name.trim().slice(0, 60) || 'Scaletta';
    const existing = setlist.id ? this.show.setlists.find((s) => s.id === setlist.id) : undefined;
    if (existing) {
      Object.assign(existing, setlist);
      this.save();
      return existing;
    }
    const created: Setlist = {
      id: `set-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: setlist.name?.trim() || 'Nuova Scaletta',
      venue: setlist.venue ?? '',
      date: setlist.date ?? new Date().toISOString().slice(0, 10),
      songIds: setlist.songIds ?? [],
    };
    this.show.setlists.push(created);
    this.show.activeSetlistId = created.id;
    this.save();
    return created;
  }

  public deleteSetlist(id: string): void {
    this.show.setlists = this.show.setlists.filter((s) => s.id !== id);
    if (this.show.activeSetlistId === id) {
      this.show.activeSetlistId = this.show.setlists[0]?.id ?? null;
    }
    this.save();
  }

  public updateAnnotations(songId: string, annotations: Song['annotations']): Song | null {
    const s = this.show.songs.find((x) => x.id === songId);
    if (!s) return null;
    s.annotations = annotations ?? [];
    this.save();
    return s;
  }

  public setActive(activeSetlistId?: string | null, activeSongId?: string | null): Song | null {
    if (activeSetlistId !== undefined) this.show.activeSetlistId = activeSetlistId;
    if (activeSongId !== undefined) this.show.activeSongId = activeSongId;
    this.save();
    return this.show.songs.find((s) => s.id === this.show.activeSongId) ?? null;
  }
}
