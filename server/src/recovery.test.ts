import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackingState, ShowState } from '@aura18/shared';
import {
  JournalWriter,
  PRE_ROLL_SEC,
  RESUME_MAX_AGE_MS,
  RecoveryManager,
  barSeconds,
  parseJournal,
  readJournal,
  restoreTarget,
  resumeFrom,
  resumeOfferAfter,
  type RecoveryJournal,
} from './recovery.js';
import { BackingPlayer, FRAME, OUTPUT_RATE } from './backing/player.js';
import type { Mixdown } from './backing/mixdown.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-recovery-'));

const show = (): ShowState =>
  ({
    songs: [
      { id: 's1', title: 'Alba Chiara', bpm: 120, timeSig: '4/4' },
      { id: 's2', title: 'Senza tempo', bpm: 0, timeSig: '' },
    ],
    setlists: [{ id: 'sl', name: 'Sabato', songIds: ['s1', 's2'] }],
    activeSetlistId: 'sl',
    activeSongId: 's1',
  }) as never;

const journal = (p: Partial<RecoveryJournal> = {}): RecoveryJournal => ({
  v: 1,
  activeSetlistId: 'sl',
  activeSongId: 's1',
  songId: 's1',
  playing: true,
  positionSec: 65.3,
  at: 1_000_000,
  clean: false,
  resume: null,
  ...p,
});

test('Journal: truncated or damaged JSON is ignored safely', () => {
  const good = JSON.stringify(journal());
  assert.deepEqual(parseJournal(good), journal());
  for (let cut = 0; cut < good.length; cut += 7) assert.equal(parseJournal(good.slice(0, cut)), null, `cut at ${cut}`);
  assert.equal(parseJournal(''), null);
  assert.equal(parseJournal('null'), null);
  assert.equal(parseJournal('{"v":2}'), null, 'unknown version');
  assert.equal(parseJournal(JSON.stringify({ ...journal(), positionSec: 'x' })), null);
  assert.equal(parseJournal(JSON.stringify({ ...journal(), positionSec: -1 })), null);
  assert.equal(parseJournal(JSON.stringify({ ...journal(), clean: 'no' })), null);
  // A bad resume offer inside an otherwise good journal is dropped, the rest kept
  assert.equal(parseJournal(JSON.stringify({ ...journal(), resume: { songId: 3 } }))?.resume, null);

  const dir = tmp();
  const f = path.join(dir, 'recovery-journal.json');
  assert.equal(readJournal(f), null, 'no file');
  fs.writeFileSync(f, good.slice(0, good.length / 2));
  assert.equal(readJournal(f), null, 'truncated file');
  // ...and a manager started on it offers nothing and does not throw
  const m = new RecoveryManager({ file: f, getShow: show, getBacking: () => ({ status: 'idle', songId: null, positionSec: 0, resume: null }) });
  assert.equal(m.previous, null);
  assert.equal(m.offer(), null);
  assert.equal(m.wasUnclean(), false);
});

test('Resume point: 2 s pre-roll, back to the start of the bar when the tempo is known', () => {
  assert.equal(barSeconds({ bpm: 120, timeSig: '4/4' }), 2);
  assert.equal(barSeconds({ bpm: 90, timeSig: '3/4' }), 2);
  assert.equal(barSeconds({ bpm: 60, timeSig: '6/8' }), 2, 'compound meter: dotted beats');
  assert.equal(barSeconds({ bpm: 0, timeSig: '4/4' }), null);
  assert.equal(barSeconds({ bpm: 120, timeSig: 'libero' }), null);
  assert.equal(barSeconds({ bpm: 25, timeSig: '7/4' }), null, 'absurd bar length: no rounding');

  // 120 bpm 4/4 (2 s bars): crash at 65.3 -> 63.3 -> bar starting at 62.0
  assert.equal(resumeFrom(65.3, { bpm: 120, timeSig: '4/4' }), 62);
  // exactly on a bar line after the pre-roll stays there
  assert.equal(resumeFrom(66, { bpm: 120, timeSig: '4/4' }), 64);
  // 100 bpm 4/4 = 2.4 s bars: 50 -> 48 -> bar 20 starts at 48.0
  assert.equal(resumeFrom(50, { bpm: 100, timeSig: '4/4' }), 48);
  // no tempo: just the pre-roll
  assert.equal(resumeFrom(65.3), 65.3 - PRE_ROLL_SEC);
  // at the very start: from 0
  assert.equal(resumeFrom(1.2, { bpm: 120, timeSig: '4/4' }), 0);
  // the resume point is never after the crash point, and at most pre-roll + one bar before it
  for (let p = 0; p < 300; p += 0.37) {
    const r = resumeFrom(p, { bpm: 97, timeSig: '4/4' });
    assert.ok(r <= p && p - r <= PRE_ROLL_SEC + (4 * 60) / 97 + 1e-6, `${p} -> ${r}`);
  }
});

test('Clean vs unclean exit: only an interrupted song is offered', () => {
  const s = show();
  const now = 1_000_000 + 5000;
  // Died while playing
  assert.deepEqual(resumeOfferAfter(journal(), s, now), {
    songId: 's1',
    title: 'Alba Chiara',
    setlistId: 'sl',
    positionSec: 65.3,
    fromSec: 62,
    savedAt: 1_000_000,
  });
  // Closed properly (Ctrl+C / Ferma AURA): nothing
  assert.equal(resumeOfferAfter(journal({ clean: true }), s, now), null);
  // Died between songs: nothing to resume
  assert.equal(resumeOfferAfter(journal({ playing: false, positionSec: 0 }), s, now), null);
  // Too old
  assert.equal(resumeOfferAfter(journal(), s, 1_000_000 + RESUME_MAX_AGE_MS + 1), null);
  // Song deleted meanwhile
  assert.equal(resumeOfferAfter(journal({ songId: 'gone' }), s, now), null);
  // Died AGAIN before the band tapped Riprendi: the same offer comes back
  const offer = resumeOfferAfter(journal(), s, now)!;
  assert.deepEqual(resumeOfferAfter(journal({ playing: false, positionSec: 62, resume: offer }), s, now + 1000), offer);

  // Active song restored without automations only when it differs
  assert.equal(restoreTarget(journal(), offer, s), null, 'already active');
  assert.deepEqual(restoreTarget(journal({ songId: 's2' }), { ...offer, songId: 's2' }, s), { setlistId: 'sl', songId: 's2' });
  assert.equal(restoreTarget(journal({ clean: true, activeSongId: 's2' }), null, s), null);
});

test('Journal manager: writes on changes, ~1/s while playing, atomically; clean shutdown', async () => {
  const dir = tmp();
  const file = path.join(dir, 'recovery-journal.json');
  fs.writeFileSync(file, JSON.stringify(journal({ positionSec: 100 })));
  let now = 2_000_000;
  const s = show();
  const b: Pick<BackingState, 'status' | 'songId' | 'positionSec' | 'resume'> = { status: 'ready', songId: 's1', positionSec: 0, resume: null };
  const m = new RecoveryManager({ file, getShow: () => s, getBacking: () => b, now: () => now });
  assert.equal(m.wasUnclean(), true);
  assert.equal(m.offer()?.fromSec, 98); // 100 - 2 s, on a bar line (2 s bars)

  // Not armed yet: the previous journal is untouched (a crash during start-up loses nothing)
  m.update(true);
  await m.idle();
  assert.equal(readJournal(file)?.positionSec, 100);

  m.start();
  await m.idle();
  assert.equal(m.stats.writes, 1);
  assert.equal(readJournal(file)?.playing, false);

  b.status = 'playing';
  m.update();
  await m.idle();
  assert.equal(m.stats.writes, 2, 'play: written at once');
  // 4 updates a second (the player ticker) for 10 s -> about 10 writes
  for (let i = 0; i < 40; i++) {
    now += 250;
    b.positionSec += 0.25;
    m.update();
    await m.idle();
  }
  assert.ok(m.stats.writes >= 11 && m.stats.writes <= 12, `writes: ${m.stats.writes}`);
  const j = readJournal(file)!;
  assert.equal(j.playing, true);
  assert.ok(Math.abs(j.positionSec - 10) <= 1, 'position at most ~1 s old');
  assert.equal(j.clean, false);
  assert.deepEqual(fs.readdirSync(dir), ['recovery-journal.json'], 'no temp file left');

  await m.shutdown();
  assert.equal(readJournal(file)?.clean, true);
  m.update(true);
  await m.idle();
  assert.equal(readJournal(file)?.clean, true, 'nothing written after shutdown');
  assert.deepEqual(fs.readdirSync(dir), ['recovery-journal.json']);
});

test('Journal writes cost almost nothing on the main thread (the one feeding the sound card)', async () => {
  const dir = tmp();
  const w = new JournalWriter(path.join(dir, 'j.json'));
  const N = 300;
  const calls: number[] = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    w.write(journal({ positionSec: i, at: Date.now() }));
    calls.push(performance.now() - t0);
    await new Promise((r) => setTimeout(r, 2));
  }
  await w.idle();
  const warm = calls.slice(5).sort((a, b) => a - b);
  const q = (x: number) => warm[Math.min(warm.length - 1, Math.floor(x * warm.length))];
  console.log(
    `journal: ${w.stats.writes} disk writes for ${N} requests; main thread per request: first ${calls[0].toFixed(3)} ms, ` +
      `then median ${q(0.5).toFixed(3)} ms, p99 ${q(0.99).toFixed(3)} ms, max ${q(1).toFixed(3)} ms; ` +
      `disk (thread pool, write+fsync+rename) avg ${(w.stats.totalDiskMs / w.stats.writes).toFixed(2)} ms, max ${w.stats.maxDiskMs.toFixed(2)} ms`,
  );
  // The sound card has 100 ms of audio queued: a request must stay far below that
  assert.ok(q(0.99) < 10, `main thread blocked ${q(0.99)} ms`);
  assert.equal(w.stats.failures, 0);
  assert.equal(readJournal(path.join(dir, 'j.json'))?.positionSec, N - 1, 'the newest content wins');
});

/** Sink that plays on demand */
function fakeSink() {
  const played: Float32Array[] = [];
  let next: (() => Float32Array | null) | null = null;
  let onPlayed = () => {};
  return {
    played,
    isAvailable: () => true,
    start(n: () => Float32Array | null, p: () => void) {
      next = n;
      onPlayed = p;
    },
    stop() {
      next = null;
    },
    tick(n = 1) {
      for (let i = 0; i < n && next; i++) {
        const c = next();
        if (!c) return;
        played.push(c);
        onPlayed();
      }
    },
  };
}

/** 10 s song: left (click+cue) = frame/1e6, right (backing) = -frame/1e6: any shift is visible */
function rampMix(frames = OUTPUT_RATE * 10): () => Promise<Mixdown> {
  return async () => {
    const pcm = new Float32Array(frames * 2);
    for (let f = 0; f < frames; f++) {
      pcm[f * 2] = f / 1e6;
      pcm[f * 2 + 1] = -f / 1e6;
    }
    return { pcm, frames, stems: { base: true, click: true, cue: false }, clickPeak: 0.5, extraDb: 0 };
  };
}

test('Seek: play from a position keeps click+cue and backing sample-aligned', async () => {
  const sink = fakeSink();
  const p = new BackingPlayer(sink, rampMix());
  const from = 3.21;
  const N = Math.round(from * OUTPUT_RATE);

  await p.prepare('s1', { base: 'x' }, from);
  assert.equal(p.getState().status, 'ready');
  assert.ok(Math.abs(p.getState().positionSec - from) < 1e-4, 'prepared at the resume point');

  assert.equal(await p.play('s1', { base: 'x' }, from), true);
  assert.ok(Math.abs(p.getState().positionSec - from) < 1e-4);
  sink.tick(3);
  // First 10 ms: short fade-in, same gain on both sides
  const first = sink.played[0];
  for (let k = 1; k < FRAME; k++) {
    const g = k / FRAME;
    assert.ok(Math.abs(first[k * 2] - (g * (N + k)) / 1e6) < 1e-6, `left ${k}`);
    assert.ok(Math.abs(first[k * 2 + 1] + (g * (N + k)) / 1e6) < 1e-6, `right ${k}`);
  }
  // Then exactly the song from frame N, left and right on the same frame
  for (const [i, chunk] of sink.played.slice(1).entries()) {
    for (let k = 0; k < FRAME; k++) {
      const f = N + (i + 1) * FRAME + k;
      assert.equal(chunk[k * 2], Math.fround(f / 1e6));
      assert.equal(chunk[k * 2 + 1], Math.fround(-f / 1e6));
    }
  }
  assert.ok(Math.abs(p.getState().positionSec - (N + 3 * FRAME) / OUTPUT_RATE) < 1e-9, 'position counts from the resume point');

  // Past the end: clamped inside the song, no crash
  p.stop();
  assert.equal(await p.play('s1', { base: 'x' }, 999), true);
  assert.ok(p.getState().positionSec < 10);
  // Normal play still starts at 0 with no fade
  p.stop();
  sink.played.length = 0;
  await p.play('s1', { base: 'x' });
  sink.tick(1);
  assert.equal(sink.played[0][2 * 100], Math.fround(100 / 1e6));
});

test('Backing service: resume offer prepares the song there; Riprendi plays from it and clears it', async () => {
  const { BackingService } = await import('./backing/service.js');
  const dir = tmp();
  for (const r of ['base', 'click']) fs.writeFileSync(path.join(dir, `Alba Chiara - ${r}.wav`), '');
  const s = show();
  const sink = fakeSink();
  const svc = new BackingService({
    dir,
    getShow: () => s,
    activateSong: (id) => ((s.activeSongId = id), s.songs.find((x) => x.id === id) ?? null),
    mixer: { isLive: () => false, usbReturn: () => null, mainLr: async () => null },
    createSink: async () => sink,
    stemMixer: rampMix(),
  });
  await svc.init();
  const offer = { songId: 's1', title: 'Alba Chiara', setlistId: 'sl', positionSec: 65.3, fromSec: 6, savedAt: 1 };
  svc.setResumeOffer(offer);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(svc.getState().resume, offer);
  assert.equal(svc.getState().status, 'ready');
  assert.equal(svc.getState().positionSec, 6);
  assert.equal(sink.played.length, 0, 'nothing plays by itself');

  await svc.resume();
  assert.equal(svc.getState().status, 'playing');
  assert.equal(svc.getState().resume, null, 'offer used');
  sink.tick(2);
  assert.equal(sink.played[1][0], Math.fround((6 * OUTPUT_RATE + FRAME) / 1e6));

  // Dismiss
  svc.stop();
  svc.setResumeOffer(offer);
  svc.setResumeOffer(null);
  assert.equal(svc.getState().resume, null);
  svc.dispose();
});
