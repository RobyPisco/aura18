const SHARP_SCALE = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_SCALE = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

function noteIndex(note: string): number {
  const s = SHARP_SCALE.indexOf(note);
  if (s >= 0) return s;
  return FLAT_SCALE.indexOf(note);
}

/** Transpose a single chord symbol (e.g. "Am7/G", "F#m", "Bbadd9") by `semitones` */
export function transposeChord(chord: string, semitones: number, preferFlats = false): string {
  if (semitones === 0) return chord;
  const scale = preferFlats ? FLAT_SCALE : SHARP_SCALE;
  return chord.replace(/([A-G][#b]?)/g, (match) => {
    const idx = noteIndex(match);
    if (idx < 0) return match;
    const next = (((idx + semitones) % 12) + 12) % 12;
    return scale[next];
  });
}

export interface ChordSegment {
  chord?: string;
  text: string;
}

/** Parse a single ChordPro line like "[Am]Hello [G]world" into segments */
export function parseChordProLine(line: string, semitones = 0): ChordSegment[] {
  const segments: ChordSegment[] = [];
  const regex = /\[([^\]]+)\]/g;
  let lastIdx = 0;
  let pendingChord: string | undefined;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(line)) !== null) {
    const chunk = line.slice(lastIdx, match.index);
    if (chunk.length > 0 || pendingChord !== undefined) {
      segments.push({ chord: pendingChord, text: chunk });
    }
    pendingChord = transposeChord(match[1], semitones);
    lastIdx = regex.lastIndex;
  }

  const tail = line.slice(lastIdx);
  if (tail.length > 0 || pendingChord !== undefined) {
    segments.push({ chord: pendingChord, text: tail });
  }
  return segments;
}

const CHORD_TOKEN_RE =
  /^[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|M)?(?:\d{0,2})(?:(?:sus|add|maj|dim|aug|#|\+|b|-)\d{0,2})*(?:\/[A-G][#b]?)?$/;

function isLikelySectionHeader(trimmed: string): string | null {
  const m = /^\[([A-Za-zÀ-ÿ0-9\s\-#:]+)\]$/.exec(trimmed);
  if (!m) return null;
  const inner = m[1].trim();
  // If it's a pure chord like [Am] or [G7], it's already ChordPro, NOT a section header!
  if (CHORD_TOKEN_RE.test(inner)) return null;
  return inner;
}

function extractChordPositions(line: string): Array<{ chord: string; col: number }> | null {
  if (!line.trim() || line.includes('[') || line.includes('{')) return null;
  const tokenRe = /\S+/g;
  const tokens: Array<{ text: string; col: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    tokens.push({ text: m[0], col: m.index });
  }
  if (tokens.length === 0) return null;

  // Allow bar lines "|" or "x2" markers alongside chords
  const musical = tokens.filter((t) => t.text !== '|' && !/^x\d+$/i.test(t.text));
  if (musical.length === 0) return null;

  const validChords = musical.filter((t) => CHORD_TOKEN_RE.test(t.text));
  // Require at least 75% of tokens (or 100% if single token with leading spaces or short chord) to be valid chords
  if (validChords.length / musical.length < 0.75) return null;
  // Guard against normal Italian/English words like "A" or "E" alone at start of a prose sentence
  if (
    validChords.length === 1 &&
    (validChords[0].text === 'A' || validChords[0].text === 'E') &&
    line.trim().length === 1 &&
    !line.startsWith('  ')
  ) {
    return null;
  }

  return validChords.map((c) => ({ chord: c.text, col: c.col }));
}

/**
 * Smart converter from "chords-above-lyrics" plain text (Ultimate Guitar / Songbook style)
 * into clean transposable ChordPro (`[Am]Testo [G]qui` and `{Ritornello}`).
 */
export function convertUltimateGuitarToChordPro(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const sec = isLikelySectionHeader(trimmed);
    if (sec) {
      out.push(`{${sec}}`);
      i++;
      continue;
    }

    const chords = extractChordPositions(line);
    if (chords) {
      const nextLine = i + 1 < lines.length ? lines[i + 1] : '';
      const nextTrimmed = nextLine.trim();
      const nextIsChords = Boolean(extractChordPositions(nextLine));
      const nextIsSection = Boolean(isLikelySectionHeader(nextTrimmed));

      // Pair chord line with the lyric line right underneath it!
      if (nextTrimmed.length > 0 && !nextIsChords && !nextIsSection && !nextLine.includes('[')) {
        let merged = nextLine;
        // Pad lyric line if chords extend past the end of the lyric text
        const maxCol = chords[chords.length - 1].col;
        if (merged.length < maxCol) {
          merged = merged.padEnd(maxCol, ' ');
        }
        // Insert chords from right to left so column indices stay intact
        for (let k = chords.length - 1; k >= 0; k--) {
          const { chord, col } = chords[k];
          merged = `${merged.slice(0, col)}[${chord}]${merged.slice(col)}`;
        }
        out.push(merged.trimEnd());
        i += 2;
        continue;
      }

      // Standalone instrumental chord bar (e.g. Intro: Am  F  C  G)
      out.push(chords.map((c) => `[${c.chord}]`).join('  '));
      i++;
      continue;
    }

    out.push(line);
    i++;
  }

  return out.join('\n');
}
