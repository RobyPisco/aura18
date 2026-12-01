import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DICTIONARIES, nextSongText, pickLang, setLang, spokenKey, tr, tx } from '@aura18/shared';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('Every visible text has its English and Spanish translation', () => {
  const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'i18n.mjs'), 'missing'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const missing = JSON.parse(out) as Record<string, string[]>;
  const list = Object.entries(missing).flatMap(([f, keys]) => keys.map((k) => `${f}: ${k}`));
  assert.deepEqual(list, [], `frasi senza traduzione (node scripts/i18n.mjs todo ...):\n${list.join('\n')}`);
});

test('Translations keep the same {placeholders}', () => {
  const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [lang, dict] of Object.entries(DICTIONARIES))
    for (const [it, t] of Object.entries(dict)) assert.equal(ph(t), ph(it), `${lang}: ${it}`);
});

test('tr: language, placeholders, nested server texts, fallback to Italian', () => {
  try {
    setLang('en');
    assert.equal(tr('Salva'), 'Save');
    assert.equal(tr('Troppi PIN sbagliati. Riprova tra {s} secondi.', { s: 30 }), 'Too many wrong PINs. Try again in 30 seconds.');
    // server message with a nested translatable value
    assert.equal(tr(tx('Annuncio non riuscito: {err}.', { err: tx('MP3 illeggibile') })), 'Announcement failed: Unreadable MP3.');
    // plain values (song titles) are never translated
    assert.equal(tr(tx('Per “{title}” non ci sono basi nella cartella.', { title: 'Salva' })), 'There are no backing tracks for “Salva” in the folder.');
    assert.equal(tr('Una frase che non esiste'), 'Una frase che non esiste');
    setLang('es');
    assert.equal(tr('Salva'), 'Guardar');
  } finally {
    setLang('it');
  }
  assert.equal(tr('Salva'), 'Salva');
  assert.equal(pickLang(['es-AR', 'en']), 'es');
  assert.equal(pickLang(['de-DE', 'fr']), 'it');
});

test('In-ear announcement of the next song in the three languages', () => {
  const song = { title: 'Hotel California', key: 'F#m', whoStarts: 'chitarra' } as never;
  assert.equal(nextSongText(song, 'it'), 'Prossimo: Hotel California, Fa diesis minore, attacca chitarra.');
  assert.equal(nextSongText(song, 'en'), 'Next: Hotel California, F sharp minor, chitarra starts.');
  assert.equal(nextSongText(song, 'es'), 'Siguiente: Hotel California, Fa sostenido menor, empieza chitarra.');
  assert.equal(spokenKey('Bb', 'en'), 'B flat major');
});
