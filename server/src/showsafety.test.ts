import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HEARTBEAT_MS, LINK_SILENCE_MS, linkUsableForCommand, tr, tx, type ShowState } from '@aura18/shared';
import { BackingPlayer, FRAME, OUTPUT_RATE, MAX_CACHED_SONGS, type AudioSink, type TransportEvent } from './backing/player.js';
import { BackingService } from './backing/service.js';
import { CachedDeviceCheck } from './backing/deviceCheck.js';
import type { Mixdown } from './backing/mixdown.js';
import { JournalWriter, RecoveryManager, type RecoveryJournal } from './recovery.js';
import { isShowLocked, showLockDecision } from './showLock.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-safety-'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fake sound card with a real queue: `depth` chunks are taken before the first one is heard,
 * then one is taken each time one is heard (like RtAudio / the simulated card).
 */
function queuedSink(depth = 3) {
  let next: (() => Float32Array | null) | null = null;
  let onPlayed = () => {};
  let onDrained = () => {};
  let queue: Float32Array[] = [];
  let finished = false;
  const heard: Float32Array[] = [];
  const sink = {
    heard,
    starts: 0,
    stops: 0,
    available: true,
    isAvailable() {
      return this.available;
    },
    start(n: () => Float32Array | null, p: () => void, d: () => void) {
      this.starts++;
      next = n;
      onPlayed = p;
      onDrained = d;
      queue = [];
      finished = false;
      for (let i = 0; i < depth; i++) feed();
    },
    stop() {
      this.stops++;
      next = null;
      queue = [];
    },
    /** One chunk heard; false when the stream is over */
    tick(): boolean {
      if (!next) return false;
      const c = queue.shift();
      if (!c) {
        next = null;
        onDrained();
        return false;
      }
      heard.push(c);
      onPlayed();
      feed();
      if (finished && !queue.length) {
        next = null;
        onDrained();
      }
      return true;
    },
  };
  function feed() {
    if (!next || finished) return;
    const c = next();
    if (!c) finished = true;
    else queue.push(c);
  }
  return sink satisfies AudioSink & object;
}

/** Song whose samples say where they come from: left = song number + frame / 1e6, right = -left */
function taggedMix(lengths: Record<string, number>, calls: string[] = [], delayMs = 0) {
  return async (stems: { base?: string }): Promise<Mixdown> => {
    const id = stems.base!;
    calls.push(id);
    if (delayMs) await sleep(delayMs);
    const frames = lengths[id];
    const tag = Number(id.replace(/\D/g, '')) || 0;
    const pcm = new Float32Array(frames * 2);
    for (let f = 0; f < frames; f++) {
      pcm[f * 2] = tag + f / 1e6;
      pcm[f * 2 + 1] = -(tag + f / 1e6);
    }
    return { pcm, frames, stems: { base: true, click: true, cue: false }, clickPeak: 0.5, extraDb: 0 };
  };
}

test('Decode: Play pressed 3 times while the song is still loading decodes it once', async () => {
  const calls: string[] = [];
  const sink = queuedSink();
  const p = new BackingPlayer(sink, taggedMix({ s1: FRAME * 10 }, calls, 40));
  void p.prepare('s1', { base: 's1' });
  const plays = [p.play('s1', { base: 's1' }), p.play('s1', { base: 's1' }), p.play('s1', { base: 's1' })];
  const results = await Promise.all(plays);
  assert.deepEqual(calls, ['s1'], 'one decode for prepare + 3 Plays');
  assert.deepEqual(results, [false, false, true], 'the last Play wins, the song starts once');
  assert.equal(p.getState().status, 'playing');
  assert.equal(sink.starts, 1);
  // A failed decode is not remembered: the next request reads again
  const bad = new BackingPlayer(queuedSink(), async () => {
    calls.push('bad');
    throw new Error('file rotto');
  });
  await assert.rejects(bad.load('x', { base: 'x' }));
  await assert.rejects(bad.load('x', { base: 'x' }));
  assert.equal(calls.filter((c) => c === 'bad').length, 2);
});

test('Cache: at most current + next decoded; the song playing is never dropped', async () => {
  const sink = queuedSink();
  const lengths = { s1: FRAME * 4, s2: FRAME * 4, s3: FRAME * 4, s4: FRAME * 4 };
  const p = new BackingPlayer(sink, taggedMix(lengths));
  await p.play('s1', { base: 's1' });
  await p.load('s2', { base: 's2' });
  await p.load('s3', { base: 's3' });
  await p.load('s4', { base: 's4' });
  const info = p.cacheInfo();
  assert.equal(info.songs.length, MAX_CACHED_SONGS);
  assert.ok(info.songs.includes('s1'), 'the playing song stays');
  assert.ok(info.songs.includes('s4'));
  assert.equal(info.bytes, MAX_CACHED_SONGS * FRAME * 4 * 2 * 4);
});

test('Medley: the next song follows in the same open stream, sample after sample, no stop/start', async () => {
  const sink = queuedSink(4);
  const A = FRAME * 3 + 123; // ends inside a chunk: the rest of that chunk is the next song
  const B = FRAME * 2 + 7;
  const p = new BackingPlayer(sink, taggedMix({ s1: A, s2: B }));
  const events: string[] = [];
  const transport: TransportEvent[] = [];
  p.on('advanced', (from, to) => events.push(`advanced ${from}->${to} at heard chunk ${sink.heard.length}`));
  p.on('ended', (id) => events.push(`ended ${id}`));
  p.on('transport', (e: TransportEvent) => transport.push(e));
  p.setFollowOn((id) => (id === 's1' ? { songId: 's2', stems: { base: 's2' } } : null));
  await p.load('s2', { base: 's2' }); // decoded in advance (preloadNext does it while A plays)
  await p.play('s1', { base: 's1' });
  // With 4 chunks queued, s2 is already queued long before it is heard: the state still says s1
  sink.tick();
  assert.equal(p.getState().songId, 's1');
  while (sink.tick()) {
    /* to the end */
  }
  assert.equal(sink.starts, 1, 'the sound card was opened once');
  assert.equal(sink.stops, 0, 'never stopped between the songs');
  // Every sample: A then B, nothing in between
  const left: number[] = [];
  for (const c of sink.heard) for (let i = 0; i < c.length; i += 2) left.push(c[i]);
  for (let f = 0; f < A; f++) assert.equal(left[f], Math.fround(1 + f / 1e6), `A frame ${f}`);
  for (let f = 0; f < B; f++) assert.equal(left[A + f], Math.fround(2 + f / 1e6), `B frame ${f}`);
  assert.equal(sink.heard.length, Math.ceil((A + B) / FRAME), 'no padding chunk at the junction');
  // The switch is reported when B is heard (chunk 4 holds the junction), and the end only once
  assert.deepEqual(events, ['advanced s1->s2 at heard chunk 4', 'ended s2']);
  // MIDI: a start for each song, the frame positions of B count from its own start
  const starts = transport.filter((e) => e.kind === 'start');
  assert.deepEqual(
    starts.map((e) => e.kind === 'start' && [e.songId, e.fromFrames]),
    [
      ['s1', 0],
      ['s2', 0],
    ],
  );
  const lastFrame = transport.filter((e) => e.kind === 'frame').at(-1);
  assert.deepEqual(lastFrame, { kind: 'frame', frames: B });
  assert.equal(p.getState().status, 'ready');
  assert.equal(p.getState().songId, 's2');
});

test('Medley: a next song not decoded in time falls back to a normal start (no gapless)', async () => {
  const sink = queuedSink(2);
  const p = new BackingPlayer(sink, taggedMix({ s1: FRAME * 2, s2: FRAME * 2 }));
  const ended: string[] = [];
  p.on('ended', (id) => ended.push(id));
  p.setFollowOn(() => ({ songId: 's2', stems: { base: 's2' } }));
  await p.play('s1', { base: 's1' });
  while (sink.tick()) {
    /* to the end */
  }
  assert.deepEqual(ended, ['s1'], 's2 was not in memory: s1 simply ends');
});

function svcShow() {
  return {
    songs: [
      { id: 'a', title: 'Uno', continueToNext: true, bpm: 120, timeSig: '4/4' },
      { id: 'b', title: 'Due', continueToNext: true, bpm: 120, timeSig: '4/4' },
      { id: 'c', title: 'Tre', bpm: 120, timeSig: '4/4' },
    ],
    setlists: [{ id: 'sl', name: 'S', songIds: ['a', 'b', 'c'] }],
    activeSetlistId: 'sl' as string | null,
    activeSongId: 'a' as string | null,
  };
}

/** Services are disposed even when a test fails (their folder watcher would keep the run alive) */
const services: BackingService[] = [];
after(() => services.forEach((s) => s.dispose()));

async function makeSvc(opts: { lengths?: Record<string, number>; delayMs?: number; mainLrMs?: number; medley?: boolean; speech?: boolean } = {}) {
  const dir = tmp();
  for (const t of ['Uno', 'Due', 'Tre']) fs.writeFileSync(path.join(dir, `${t} - base.wav`), '');
  const show = svcShow();
  if (opts.medley === false) for (const s of show.songs) delete (s as { continueToNext?: boolean }).continueToNext;
  const spoken: string[] = [];
  const sink = queuedSink(3);
  const calls: string[] = [];
  const mixer = { lrCalls: 0 };
  const files: Record<string, string> = { [path.join(dir, 'Uno - base.wav')]: 's1', [path.join(dir, 'Due - base.wav')]: 's2', [path.join(dir, 'Tre - base.wav')]: 's3' };
  const mix = taggedMix(opts.lengths ?? { s1: FRAME * 5, s2: FRAME * 5, s3: FRAME * 5 }, calls, opts.delayMs ?? 0);
  const activations: string[] = [];
  const svc = new BackingService({
    dir,
    getShow: () => show as never,
    activateSong: (id, setlistId) => {
      activations.push(setlistId ? `${setlistId}/${id}` : id);
      show.activeSongId = id;
      if (setlistId) show.activeSetlistId = setlistId;
      return show.songs.find((s) => s.id === id) as never;
    },
    ...(opts.speech ? { speech: { render: async (t: string) => (spoken.push(t), new Float32Array([0.5])) }, announceDelayMs: 5 } : {}),
    mixer: {
      isLive: () => true,
      usbReturn: () => true,
      mainLr: async () => {
        mixer.lrCalls++;
        if (opts.mainLrMs) await sleep(opts.mainLrMs);
        return 0;
      },
    },
    createSink: async () => sink,
    stemMixer: (stems) => mix({ base: files[stems.base!] }),
  });
  services.push(svc);
  await svc.init();
  return { svc, sink, show, calls, mixer, activations, spoken };
}

test('Medley through the service: gapless, one mixer check for the whole medley, songs activated as heard', async () => {
  const { svc, sink, show, mixer, activations } = await makeSvc();
  await svc.play('a');
  assert.equal(mixer.lrCalls, 1, 'checked once at Play');
  await sleep(5); // the next song is decoded while the first plays
  let guard = 0;
  while (sink.tick() && guard++ < 1000) await sleep(0);
  await sleep(5);
  assert.equal(mixer.lrCalls, 1, 'no OSC round trip between medley songs');
  assert.equal(sink.starts, 1, 'a, b, c in one stream');
  assert.deepEqual(activations, ['b', 'c']);
  assert.equal(show.activeSongId, 'c');
  assert.equal(svc.getState().status, 'ready');
  svc.dispose();
});

test('Medley fallback (next song not decoded yet): starts without waiting for the mixer check', async () => {
  const { svc, sink, mixer } = await makeSvc({ delayMs: 30, mainLrMs: 200 });
  const t0 = Date.now();
  await svc.play('a');
  assert.ok(Date.now() - t0 >= 200, 'Play itself waits for the check');
  // "a" ends before "b" is decoded (b decode is 30 ms): the medley restarts the stream
  while (sink.tick()) {
    /* "a" to the end */
  }
  const tEnd = Date.now();
  await sleep(60);
  assert.equal(svc.getState().songId, 'b');
  assert.equal(svc.getState().status, 'playing');
  assert.equal(mixer.lrCalls, 1, 'no new check for the medley step');
  assert.ok(Date.now() - tEnd < 200, 'did not wait for the 200 ms mixer answer');
  svc.dispose();
});

test('Play while playing: ignored (already_playing) unless restart; duplicates while starting ignored', async () => {
  const { svc, sink, calls } = await makeSvc({ delayMs: 20 });
  // Two tablets press Play at the same moment, while the song is still being read
  const r1 = svc.playCommand({ songId: 'a' });
  const r2 = svc.playCommand({ songId: 'a' });
  assert.deepEqual(r1, { ok: true });
  assert.deepEqual(r2, { ok: false, reason: 'already_playing' });
  await sleep(60);
  assert.equal(svc.getState().status, 'playing');
  sink.tick();
  sink.tick();
  sink.tick();
  const pos = svc.getState().positionSec;
  assert.ok(pos > 0);
  assert.deepEqual(svc.playCommand({}), { ok: false, reason: 'already_playing' });
  assert.deepEqual(svc.playCommand({ songId: 'c' }), { ok: false, reason: 'already_playing' }, 'another song too');
  await sleep(5);
  assert.equal(svc.getState().positionSec, pos, 'the song was not restarted');
  assert.equal(sink.starts, 1);
  // restart: true restarts from 0
  assert.deepEqual(svc.playCommand({ songId: 'a', restart: true }), { ok: true });
  await sleep(10);
  assert.equal(svc.getState().positionSec, 0);
  assert.equal(sink.starts, 2);
  assert.equal(calls.filter((c) => c === 's1').length, 1, 'decoded once');
  svc.dispose();
});

test('Play while a crash resume waits: same song resumes from the resume point; another song plays normally', async () => {
  const { svc, sink } = await makeSvc({ lengths: { s1: OUTPUT_RATE * 20, s2: OUTPUT_RATE * 20, s3: OUTPUT_RATE * 20 } });
  const offer = { songId: 'a', title: 'Uno', setlistId: 'sl', positionSec: 10.5, fromSec: 8, savedAt: 1 };
  svc.setResumeOffer(offer);
  await sleep(10);
  assert.equal(svc.getState().positionSec, 8);
  // Plain Play on the green button: resumes, not from 0:00
  assert.deepEqual(svc.playCommand({ songId: 'a' }), { ok: true });
  await sleep(10);
  assert.equal(svc.getState().status, 'playing');
  assert.equal(svc.getState().positionSec, 8);
  assert.equal(svc.getState().resume, null, 'offer used');
  sink.tick();
  sink.tick();
  assert.equal(sink.heard[1][0], Math.fround(1 + (8 * OUTPUT_RATE + FRAME) / 1e6), 'audio from 8 s');
  svc.stop();

  // restart: true on the same song = from the top
  svc.setResumeOffer(offer);
  await sleep(10);
  svc.playCommand({ songId: 'a', restart: true });
  await sleep(10);
  assert.equal(svc.getState().positionSec, 0);
  assert.equal(svc.getState().resume, null);
  svc.stop();

  // Another song: plays from 0 and the offer is gone
  svc.setResumeOffer(offer);
  await sleep(10);
  svc.playCommand({ songId: 'c' });
  await sleep(10);
  assert.equal(svc.getState().songId, 'c');
  assert.equal(svc.getState().positionSec, 0);
  assert.equal(svc.getState().resume, null);
  svc.dispose();
});

test('Show lock: while playing, another song or setlist is refused unless confirm; the player is free', () => {
  const show = { activeSetlistId: 'sl', activeSongId: 'a' } as Pick<ShowState, 'activeSetlistId' | 'activeSongId'>;
  const playing = { status: 'playing' as const, songId: 'a' };
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'b' }), { kind: 'refuse', playingSongId: 'a' });
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'other' }), { kind: 'refuse', playingSongId: 'a' });
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'other', activeSongId: 'a' }), { kind: 'refuse', playingSongId: 'a' });
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'b', confirm: true }), { kind: 'cue', songId: 'b', setlistId: null });
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'b', confirm: 'yes' }), { kind: 'refuse', playingSongId: 'a' }, 'only a real true');
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'a' }), { kind: 'noop' }, 'the song playing: no scene recall');
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'sl', activeSongId: 'a' }), { kind: 'noop' });
  for (const status of ['idle', 'ready', 'loading', 'error'] as const)
    assert.deepEqual(showLockDecision(show, { status, songId: 'a' }, { activeSongId: 'b' }), { kind: 'allow' }, status);
});

test('Show lock: a confirmed choice while playing is QUEUED (cue), never applied now', () => {
  const show = { activeSetlistId: 'sl', activeSongId: 'a' } as Pick<ShowState, 'activeSetlistId' | 'activeSongId'>;
  const playing = { status: 'playing' as const, songId: 'a' };
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'b', confirm: true }), { kind: 'cue', songId: 'b', setlistId: null });
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'sl', activeSongId: 'b', confirm: true }), { kind: 'cue', songId: 'b', setlistId: null });
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'other', activeSongId: 'x', confirm: true }), { kind: 'cue', songId: 'x', setlistId: 'other' });
  assert.deepEqual(showLockDecision(show, playing, { activeSetlistId: 'other', confirm: true }), { kind: 'cue', songId: null, setlistId: 'other' });
  assert.deepEqual(showLockDecision(show, playing, { activeSongId: 'a', confirm: true }), { kind: 'noop' }, 'the song playing: nothing');
});

test('Show lock covers a Play being started (checks, decoding), not a plain prepare', () => {
  const show = { activeSetlistId: 'sl', activeSongId: 'a' } as Pick<ShowState, 'activeSetlistId' | 'activeSongId'>;
  // Play pressed on "c" (still decoding: the player is "loading" or still "ready" on the old song)
  for (const status of ['loading', 'ready', 'idle'] as const) {
    const starting = { status, songId: 'a', startingSongId: 'c' };
    assert.equal(isShowLocked(starting), true, status);
    assert.deepEqual(showLockDecision(show, starting, { activeSongId: 'b' }), { kind: 'refuse', playingSongId: 'c' }, status);
    assert.deepEqual(showLockDecision(show, starting, { activeSongId: 'b', confirm: true }), { kind: 'cue', songId: 'b', setlistId: null });
    assert.deepEqual(showLockDecision(show, starting, { activeSongId: 'c' }), { kind: 'noop' }, 'the song starting tapped again');
  }
  assert.equal(isShowLocked({ status: 'loading', startingSongId: null }), false, 'a prepare (tap when stopped) does not lock');
});

test('N3: from the Play command on, the backing state says the show is locked; Stop during the checks cancels the Play', async () => {
  const { svc, sink, mixer } = await makeSvc({ delayMs: 30, mainLrMs: 60 });
  const states: (string | null | undefined)[] = [];
  svc.on('state', (st: { startingSongId?: string | null }) => states.push(st.startingSongId));
  assert.deepEqual(svc.playCommand({ songId: 'c' }), { ok: true });
  // Synchronously, before any check or decode
  assert.equal(svc.getState().startingSongId, 'c');
  assert.equal(isShowLocked(svc.getState()), true);
  assert.equal(states[0], 'c', 'announced to the apps at once');
  await sleep(150);
  assert.equal(svc.getState().status, 'playing');
  assert.equal(svc.getState().startingSongId, null, 'lock now held by "playing"');
  assert.equal(isShowLocked(svc.getState()), true);
  svc.stop();
  // Stop pressed while the mixer is still being checked: the song never starts
  const startsBefore = sink.starts;
  svc.playCommand({ songId: 'a' });
  await sleep(10);
  assert.equal(mixer.lrCalls, 2);
  svc.stop();
  assert.equal(svc.getState().startingSongId, null);
  await sleep(150);
  assert.notEqual(svc.getState().status, 'playing', 'Stop during the checks wins');
  assert.equal(sink.starts, startsBefore);
  svc.dispose();
});

test('N2: a song cued while one plays: no recall now; at the end it becomes active (not the setlist next) and is announced', async () => {
  const { svc, sink, show, activations, spoken, calls } = await makeSvc({ medley: false, speech: true });
  await svc.play('a');
  activations.length = 0;
  assert.equal(svc.cueNext('c'), true);
  assert.equal(svc.getState().cuedNextSongId, 'c');
  assert.deepEqual(activations, [], 'nothing activated: no scene, no Program Change, no tempo');
  assert.equal(show.activeSongId, 'a');
  assert.equal(svc.getState().songId, 'a', 'the audio is still "a"');
  await sleep(5);
  assert.ok(calls.includes('s3'), 'the cued song is decoded while "a" plays');
  let guard = 0;
  while (sink.tick() && guard++ < 1000) await sleep(0);
  await sleep(40);
  assert.deepEqual(activations, ['c'], '"c" (cued) follows, not "b"');
  assert.equal(show.activeSongId, 'c');
  assert.equal(svc.getState().cuedNextSongId, null, 'cue used up');
  assert.equal(svc.getState().status, 'ready');
  assert.equal(spoken.length, 1);
  assert.match(spoken[0], /Tre/, 'the in-ear announcement names the cued song');
  svc.dispose();
});

test('N2: Stop with a cued song makes it active (with its automations) and announces it; cancel = back to the setlist order', async () => {
  const { svc, show, activations, spoken } = await makeSvc({ medley: false, speech: true });
  await svc.play('a');
  activations.length = 0;
  svc.cueNext('c');
  svc.stop();
  await sleep(30);
  assert.deepEqual(activations, ['c']);
  assert.equal(show.activeSongId, 'c');
  assert.equal(svc.getState().cuedNextSongId, null);
  assert.match(spoken.at(-1) ?? '', /Tre/);
  // Stop with no cue changes nothing
  await svc.play('a');
  activations.length = 0;
  svc.stop();
  assert.deepEqual(activations, []);
  // Cancel: the setlist order again
  await svc.play('a');
  svc.cueNext('c');
  svc.cueNext(null);
  assert.equal(svc.getState().cuedNextSongId, null);
  svc.stop();
  assert.deepEqual(activations, [], 'cancelled: nothing activated by Stop');
  svc.dispose();
});

test('N2: a cued song from another setlist becomes active with that setlist', async () => {
  const { svc, sink, show, activations } = await makeSvc({ medley: false });
  show.setlists.push({ id: 'sl2', name: 'Bis', songIds: ['c'] });
  await svc.play('a');
  activations.length = 0;
  svc.cueNext('c', 'sl2');
  assert.equal(svc.getState().cuedNextSetlistId, 'sl2');
  let guard = 0;
  while (sink.tick() && guard++ < 1000) await sleep(0);
  await sleep(10);
  assert.deepEqual(activations, ['sl2/c']);
  assert.equal(show.activeSetlistId, 'sl2');
  svc.dispose();
});

test('N2 + medley: continueToNext goes gapless into the cued song, not the setlist next', async () => {
  const { svc, sink, show, activations } = await makeSvc();
  await svc.play('a'); // a -> b is a medley in the setlist
  activations.length = 0;
  svc.cueNext('c');
  await sleep(10); // "c" decoded while "a" plays
  let guard = 0;
  while (sink.tick() && guard++ < 1000) await sleep(0);
  await sleep(10);
  assert.equal(sink.starts, 1, 'one stream: gapless into the cued song');
  assert.deepEqual(activations, ['c']);
  assert.equal(show.activeSongId, 'c');
  assert.equal(svc.getState().cuedNextSongId, null);
  svc.dispose();
});

test('N4: a prepare during a medley never evicts the follow-on; the join stays gapless', async () => {
  const { svc, sink, calls } = await makeSvc();
  await svc.play('a');
  await sleep(10); // "b" (follow-on) decoded
  // Someone taps "c" (e.g. an activation that reaches prepare while playing)
  svc.prepare('c');
  await sleep(10);
  assert.ok(!calls.includes('s3'), '"c" is not decoded at all while "a" plays (it is not next)');
  // Even a direct load of another song cannot push out the pinned ones
  const player = (svc as unknown as { player: BackingPlayer }).player;
  await player.load('c', svc.stemsFor('c'));
  assert.deepEqual(player.cacheInfo().songs.sort(), ['a', 'b'], 'current + follow-on kept');
  const startsBefore = sink.starts;
  let guard = 0;
  while (svc.getState().songId === 'a' && sink.tick() && guard++ < 30) await sleep(0);
  assert.equal(svc.getState().songId, 'b');
  assert.equal(svc.getState().status, 'playing');
  assert.equal(sink.starts, startsBefore, 'no stop/load/play at the join');
  svc.dispose();
});

test('Link: Play refused at once on a socket not open; up to 2.5 heartbeats of silence tolerated on an open one', () => {
  const now = 1_000_000;
  assert.equal(HEARTBEAT_MS, 5000);
  assert.ok(LINK_SILENCE_MS >= 2 * HEARTBEAT_MS + 2000, 'two lost heartbeats are tolerated');
  assert.equal(linkUsableForCommand(true, now - 6000, now), true, '6 s of silence (one lost heartbeat): still fine');
  assert.equal(linkUsableForCommand(true, now - 11_000, now), true, 'two lost heartbeats: still fine');
  assert.equal(linkUsableForCommand(true, now - 13_000, now), false, 'more than 2.5 heartbeats: dead');
  assert.equal(linkUsableForCommand(false, now, now), false, 'socket not open: refused at once');
});

test('Sound card check: cached, at most every 2 s, never while playing, fresh before Play', async () => {
  let now = 0;
  let present = true;
  const deferred: Array<() => void> = [];
  let busy = false;
  const c = new CachedDeviceCheck(() => present, { maxAgeMs: 2000, now: () => now, defer: (fn) => deferred.push(fn), busy: () => busy });
  // The backing state asks ~8 times a second: 10 s = 80 asks
  for (let i = 0; i < 80; i++) {
    assert.equal(c.get(), true);
    now += 125;
    while (deferred.length) deferred.shift()!();
  }
  assert.ok(c.probes >= 4 && c.probes <= 6, `device list read ${c.probes} times in 10 s (was 80)`);
  // A stale answer is served at once; the refresh runs in its own task
  present = false;
  now += 2500;
  assert.equal(c.get(), true, 'cached answer, no listing inside get()');
  const before = c.probes;
  deferred.shift()!();
  assert.equal(c.probes, before + 1);
  assert.equal(c.get(), false);
  // Playing: the stream proves the device is there, nothing is listed
  present = true;
  c.set(true);
  busy = true;
  const p0 = c.probes;
  for (let i = 0; i < 200; i++) {
    c.get();
    now += 125;
    while (deferred.length) deferred.shift()!();
  }
  assert.equal(c.probes, p0, 'no device listing during a song');
  // Before Play / after an error: checked now
  present = false;
  assert.equal(c.refresh(), false);
  assert.equal(c.probes, p0 + 1);
});

test('Player asks the sink for a fresh check before Play, and a cached one otherwise', async () => {
  let refreshes = 0;
  let asks = 0;
  const base = queuedSink();
  const sink = Object.assign(base, {
    isAvailable() {
      asks++;
      return true;
    },
    refreshAvailable() {
      refreshes++;
      return true;
    },
  });
  const p = new BackingPlayer(sink, taggedMix({ s1: FRAME * 2 }));
  for (let i = 0; i < 10; i++) p.isOutputAvailable();
  assert.equal(refreshes, 0);
  assert.equal(asks, 10);
  await p.play('s1', { base: 's1' });
  assert.equal(refreshes, 1);
});

test('Journal on a full disk: one warning in the backing state (not one per write), cleared when it works again', async () => {
  const dir = tmp();
  const sub = path.join(dir, 'gone');
  const file = path.join(sub, 'recovery-journal.json'); // folder missing: every write fails
  const health: Array<[boolean, string | undefined]> = [];
  const w = new JournalWriter(file, (ok, err) => health.push([ok, err]));
  const j = { v: 1, activeSetlistId: null, activeSongId: null, songId: null, playing: true, positionSec: 0, at: 0, clean: false, resume: null } satisfies RecoveryJournal;
  for (let i = 0; i < 8; i++) {
    w.write({ ...j, positionSec: i });
    await w.idle();
  }
  assert.equal(w.stats.failures, 8);
  assert.deepEqual(health, [[false, 'ENOENT']], 'reported once');
  assert.equal(w.isHealthy(), false);
  fs.mkdirSync(sub);
  w.write(j);
  await w.idle();
  assert.deepEqual(health.at(-1), [true, undefined]);

  // Through the RecoveryManager into the backing state, as index.ts wires it
  const { svc } = await makeSvc();
  let states = 0;
  svc.on('state', () => states++);
  const file2 = path.join(dir, 'nope', 'j.json');
  const m = new RecoveryManager({
    file: file2,
    getShow: () => svcShow() as never,
    getBacking: () => ({ status: 'playing', songId: 'a', positionSec: 1, resume: null }),
    onWriteHealth: (ok, err) => svc.setSystemWarning('journal', ok ? null : tx('Non riesco a salvare il punto di ripresa sul disco ({err}): se AURA si chiude, la ripresa del brano non sarà disponibile. Libera spazio sul disco.', { err: err ?? '?' })),
    intervalMs: 0,
  });
  m.start();
  for (let i = 0; i < 6; i++) {
    m.update(true);
    await m.idle();
  }
  assert.equal(states, 1, 'one state message for 7 failed writes');
  const warn = svc.getState().warnings.map((x) => tr(x)).join(' ');
  assert.match(warn, /punto di ripresa/);
  assert.match(warn, /ENOENT/);
  // A new song clears the song warnings, not this one
  svc.prepare('b');
  assert.match(svc.getState().warnings.map((x) => tr(x)).join(' '), /punto di ripresa/);
  fs.mkdirSync(path.join(dir, 'nope'));
  m.update(true);
  await m.idle();
  assert.equal(svc.getState().warnings.length, 0);
  svc.dispose();
});
