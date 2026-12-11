import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Each test file runs in its own process: point the data folder to a temp dir BEFORE loading
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-setlist-'));
process.env.AURA18_DATA_DIR = dataDir;

const pdfBytes = Buffer.from('%PDF-1.4\n% test\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n', 'latin1');

test('Old PDFs embedded in setlists.json are moved to separate files on start', async () => {
  fs.writeFileSync(
    path.join(dataDir, 'setlists.json'),
    JSON.stringify({
      songs: [
        {
          id: 'song-old',
          title: 'Vecchio',
          artist: '',
          key: 'C',
          bpm: 100,
          timeSig: '4/4',
          durationSec: 200,
          lyricsChords: '',
          pdfDataUrl: `data:application/pdf;base64,${pdfBytes.toString('base64')}`,
        },
      ],
      setlists: [],
      activeSetlistId: null,
      activeSongId: null,
    }),
  );
  const { SetlistStore } = await import('./setlistStore.js');
  const store = new SetlistStore();
  const song = store.getState().songs[0];
  assert.equal(song.pdfDataUrl, undefined, 'no more base64 in the setlist');
  assert.ok(song.pdfVersion);
  const file = store.pdfPath('song-old');
  assert.ok(file && fs.readFileSync(file).equals(pdfBytes));
  assert.ok(!fs.readFileSync(path.join(dataDir, 'setlists.json'), 'utf8').includes('base64'));
});

test('Upload only real PDFs, replace, remove; deleting the song deletes its PDF', async () => {
  const { SetlistStore } = await import('./setlistStore.js');
  const store = new SetlistStore();
  const s = store.upsertSong({ title: 'Nuovo', pdfVersion: 123, pdfDataUrl: 'x' } as never);
  assert.equal(s.pdfVersion, undefined, 'the client cannot set the PDF through the song form');

  const bad = store.setPdf(s.id, Buffer.from('<html>non sono un pdf</html>'));
  assert.equal(bad.ok, false);
  const ok = store.setPdf(s.id, pdfBytes);
  assert.ok(ok.ok);
  const v1 = store.getState().songs.find((x) => x.id === s.id)!.pdfVersion;
  await new Promise((r) => setTimeout(r, 5));
  store.setPdf(s.id, pdfBytes);
  assert.notEqual(store.getState().songs.find((x) => x.id === s.id)!.pdfVersion, v1, 'new version on replace');

  // Editing the song text keeps its PDF
  store.upsertSong({ id: s.id, title: 'Nuovo (rev)' });
  assert.ok(store.pdfPath(s.id));

  store.removePdf(s.id);
  assert.equal(store.pdfPath(s.id), null);
  store.setPdf(s.id, pdfBytes);
  const f = store.pdfPath(s.id)!;
  store.deleteSong(s.id);
  assert.equal(fs.existsSync(f), false);
});

test('Setlist dividers (Set/Pausa/Bis) are validated and kept in range', async () => {
  const { SetlistStore } = await import('./setlistStore.js');
  const store = new SetlistStore();
  const a = store.upsertSong({ title: 'A' });
  const b = store.upsertSong({ title: 'B' });
  const sl = store.upsertSetlist({ name: '  Festa  ', songIds: [a.id, b.id] });
  assert.equal(sl.name, 'Festa');
  const saved = store.upsertSetlist({
    id: sl.id,
    markers: [
      { id: 'm1', index: 0, label: 'Set 1' },
      { id: 'm2', index: 99, label: 'Bis' }, // beyond the end -> clamped to the end
      { id: 'm3', index: 1.5, label: 'rotto' } as never, // invalid -> dropped
      { id: 'm4', index: 1, label: '   ' }, // empty label -> default
    ],
  });
  assert.deepEqual(
    saved.markers!.map((m) => [m.id, m.index, m.label]),
    [['m1', 0, 'Set 1'], ['m2', 2, 'Bis'], ['m4', 1, 'Set']],
  );
  store.deleteSetlist(sl.id);
  assert.ok(!store.getState().setlists.some((s) => s.id === sl.id));
  assert.ok(store.getState().songs.some((s) => s.id === a.id), 'songs stay in the repertoire');
});

test('PDF upload streamed to disk: only real PDFs, no half-written leftovers', async () => {
  const { Readable } = await import('node:stream');
  const { SetlistStore } = await import('./setlistStore.js');
  const store = new SetlistStore();
  const s = store.upsertSong({ title: 'Streamed' });
  // Arrives in small pieces, as from the network
  const pieces = (b: Buffer) => Readable.from([b.subarray(0, 2), b.subarray(2, 3), b.subarray(3)]);
  const bad = await store.setPdfFromStream(s.id, pieces(Buffer.from('<html>no</html>')));
  assert.equal(bad.ok, false);
  assert.equal(store.pdfPath(s.id), null);
  const ok = await store.setPdfFromStream(s.id, pieces(pdfBytes));
  assert.ok(ok.ok);
  assert.ok(fs.readFileSync(store.pdfPath(s.id)!).equals(pdfBytes));
  assert.deepEqual(fs.readdirSync(path.dirname(store.pdfPath(s.id)!)).filter((f) => f.endsWith('.part')), []);
  assert.equal((await store.setPdfFromStream('nope', pieces(pdfBytes))).ok, false);
});
