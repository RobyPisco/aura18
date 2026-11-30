import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BackingAnnouncement, Setlist, ShowState, Song } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const SETLISTS_FILE = path.join(DATA_DIR, 'setlists.json');
/** One PDF file per song (no longer embedded in setlists.json: it was resent to every phone) */
const PDF_DIR = path.join(DATA_DIR, 'pdfs');
const MAX_PDF_BYTES = 40 * 1024 * 1024;
const pdfFile = (songId: string) => path.join(PDF_DIR, `${songId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);

function createSeedShow(): ShowState {
  const songs: Song[] = [
    {
      id: 'song-1',
      title: 'Alba Chiara',
      artist: 'Vasco Rossi',
      key: 'G',
      startNote: 'G3',
      whoStarts: 'Piano + Voce',
      countIn: 'Libero (ad lib)',
      bpm: 78,
      timeSig: '4/4',
      durationSec: 245,
      notes: 'Attacca piano + voce. Batteria entra al 2° ritornello.',
      syncDelayBpm: true,
      lyricsChords: `{Intro}
[G]   [D/F#]   [Em]   [D]   [C]   [G/B]   [Am7]   [D7]

{Strofa 1}
[G]Respiri piano per [D/F#]non far rumore
[Em]Ti addormenti di [D]sera ti risvegli col sole
[C]Sei chiara come un'al[G/B]ba
Sei fresca come l'a[Am7]ria [D7]

{Ritornello}
[G]E quando guardi con quegli [D/F#]occhi grandi
[Em]Forse un po' troppo [D]sinceri, sinceri
[C]Si vede quello che [G/B]pensi
Quello che [Am7]sogni [D7]`,
    },
    {
      id: 'song-2',
      title: 'Hotel California',
      artist: 'Eagles',
      key: 'Bm',
      startNote: 'B2',
      whoStarts: 'Chitarra 12 corde',
      countIn: '1-2-3-4',
      bpm: 75,
      timeSig: '4/4',
      durationSec: 390,
      notes: 'Chitarra acustica 12 corde intro. Delay stereo a tempo!',
      syncDelayBpm: true,
      lyricsChords: `{Intro}
[Bm]  [F#7]  [A]  [E]  [G]  [D]  [Em]  [F#7]

{Strofa 1}
[Bm]On a dark desert highway, [F#7]cool wind in my hair
[A]Warm smell of colitas, [E]rising up through the air
[G]Up ahead in the distance, [D]I saw a shimmering light
[Em]My head grew heavy and my sight grew dim
[F#7]I had to stop for the night

{Ritornello}
[G]Welcome to the Hotel Cali[D]fornia
Such a [F#7]lovely place (such a lovely place), such a [Bm]lovely face`,
    },
    {
      id: 'song-3',
      title: 'Don’t Stop Believin’',
      artist: 'Journey',
      key: 'E',
      startNote: 'E3',
      whoStarts: 'Tastiera',
      countIn: '4 battute piano',
      bpm: 119,
      timeSig: '4/4',
      durationSec: 251,
      notes: 'Tastiera apre da sola. Basso entra a battuta 5.',
      syncDelayBpm: true,
      lyricsChords: `{Intro Piano}
[E]   [B]   [C#m]   [A]   [E]   [B]   [G#m]   [A]

{Strofa 1}
[E]Just a small town [B]girl
[C#m]Livin' in a [A]lonely world
[E]She took the midnight [B]train goin' [G#m]anywhere [A]

{Ritornello}
[E]Don't stop be[B]lievin'
[C#m]Hold on to that [A]feelin'`,
    },
    {
      id: 'song-4',
      title: 'Superstition',
      artist: 'Stevie Wonder',
      key: 'Em',
      startNote: 'E2',
      whoStarts: 'Batteria',
      countIn: '4 battute groove',
      bpm: 100,
      timeSig: '4/4',
      durationSec: 266,
      notes: 'Batteria 4 battute dry, poi Clavinet + Sax!',
      syncDelayBpm: false,
      lyricsChords: `{Groove Funk}
[Em7]  (riff costante)

{Strofa 1}
[Em7]Very superstitious, writing's on the wall
[Em7]Very superstitious, ladders bout' to fall

{Bridge}
[B7]When you believe in [C7]things that you don't [B7]understand
Then you [A7]suffer, [B7]superstition ain't the [Em7]way`,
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

/** Announcements come from the apps: keep only well-formed ones, sorted by time */
export function sanitizeAnnouncements(input: unknown): BackingAnnouncement[] {
  if (!Array.isArray(input)) return [];
  const out: BackingAnnouncement[] = [];
  for (const a of input.slice(0, 200)) {
    if (!a || typeof a !== 'object') continue;
    const { id, timeSec, text } = a as Record<string, unknown>;
    const t = Number(timeSec);
    const s = typeof text === 'string' ? text.trim().slice(0, 200) : '';
    if (!Number.isFinite(t) || t < 0 || t > 3600 || !s) continue;
    out.push({ id: typeof id === 'string' && id ? id.slice(0, 64) : `ann-${out.length}-${Date.now()}`, timeSec: Math.round(t * 10) / 10, text: s });
  }
  return out.sort((x, y) => x.timeSec - y.timeSec);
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
    if (!s) return { ok: false, error: 'Brano non trovato' };
    if (data.length > MAX_PDF_BYTES) return { ok: false, error: 'Il PDF supera i 40 MB.' };
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, error: 'Il file non è un PDF.' };
    fs.mkdirSync(PDF_DIR, { recursive: true });
    fs.writeFileSync(pdfFile(songId), data);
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
    if ('announcements' in song) song.announcements = sanitizeAnnouncements(song.announcements);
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
      announcements: song.announcements ?? [],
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
