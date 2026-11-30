import type { Song } from './types.js';

/** Words the in-ear voice uses between songs (Italian) */
const NOTE_NAMES: Record<string, string> = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };

/** "F#m" -> "Fa diesis minore", "Bb" -> "Si bemolle maggiore"; null when not a key */
export function spokenKey(key: string | undefined): string | null {
  const m = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(m|min|minor|-)?\s*$/.exec(key ?? '');
  if (!m) return null;
  const note = NOTE_NAMES[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? ' diesis' : m[2] === 'b' || m[2] === '♭' ? ' bemolle' : '';
  return `${note}${acc} ${m[3] ? 'minore' : 'maggiore'}`;
}

/** What the in-ear voice says before a song: "Prossimo: Hotel California, Si minore, attacca chitarra. <extra>" */
export function nextSongText(song: Song): string {
  const parts = [`Prossimo: ${song.title}`];
  const k = spokenKey(song.key);
  if (k) parts.push(k);
  if (song.whoStarts?.trim()) parts.push(`attacca ${song.whoStarts.trim()}`);
  let text = parts.join(', ') + '.';
  if (song.introAnnouncement?.trim()) text += ` ${song.introAnnouncement.trim()}`;
  return text;
}
