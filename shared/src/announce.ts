import type { Song } from './types.js';
import type { Lang } from './i18n/index.js';

/** Words the in-ear voice uses between songs, in the language chosen for the band's in-ears */
const WORDS: Record<Lang, { notes: Record<string, string>; sharp: string; flat: string; major: string; minor: string; next: string; starts: (who: string) => string }> = {
  it: {
    notes: { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' },
    sharp: 'diesis',
    flat: 'bemolle',
    major: 'maggiore',
    minor: 'minore',
    next: 'Prossimo',
    starts: (who) => `attacca ${who}`,
  },
  en: {
    notes: { C: 'C', D: 'D', E: 'E', F: 'F', G: 'G', A: 'A', B: 'B' },
    sharp: 'sharp',
    flat: 'flat',
    major: 'major',
    minor: 'minor',
    next: 'Next',
    starts: (who) => `${who} starts`,
  },
  es: {
    notes: { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' },
    sharp: 'sostenido',
    flat: 'bemol',
    major: 'mayor',
    minor: 'menor',
    next: 'Siguiente',
    starts: (who) => `empieza ${who}`,
  },
};

/** "F#m" -> "Fa diesis minore" (it), "F sharp minor" (en), "Fa sostenido menor" (es); null when not a key */
export function spokenKey(key: string | undefined, lang: Lang = 'it'): string | null {
  const m = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(m|min|minor|-)?\s*$/.exec(key ?? '');
  if (!m) return null;
  const w = WORDS[lang] ?? WORDS.it;
  const note = w.notes[m[1].toUpperCase()];
  const acc = m[2] === '#' || m[2] === '♯' ? ` ${w.sharp}` : m[2] === 'b' || m[2] === '♭' ? ` ${w.flat}` : '';
  return `${note}${acc} ${m[3] ? w.minor : w.major}`;
}

/** What the in-ear voice says before a song: "Prossimo: Hotel California, Si minore, attacca chitarra. <extra>" */
export function nextSongText(song: Song, lang: Lang = 'it'): string {
  const w = WORDS[lang] ?? WORDS.it;
  const parts = [`${w.next}: ${song.title}`];
  const k = spokenKey(song.key, lang);
  if (k) parts.push(k);
  if (song.whoStarts?.trim()) parts.push(w.starts(song.whoStarts.trim()));
  let text = parts.join(', ') + '.';
  if (song.introAnnouncement?.trim()) text += ` ${song.introAnnouncement.trim()}`;
  return text;
}
