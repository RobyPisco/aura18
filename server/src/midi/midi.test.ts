import test from 'node:test';
import assert from 'node:assert/strict';
import { pcSendsMidiFor, type MidiDeviceProfile, type Song } from '@aura18/shared';
import { cueMessages, matchPort, MIDI_CLOCK, MIDI_START, MIDI_STOP, type MidiBackend } from './port.js';
import { MidiClock, type ClockMode, type ClockTimer } from './clock.js';
import { MidiService } from './service.js';
import { BackingPlayer, FRAME, OUTPUT_RATE, type AudioSink } from '../backing/player.js';
import type { Mixdown } from '../backing/mixdown.js';

/** Virtual time: callbacks and timers run in time order, instantly */
function virtualTimer(timerGranularityMs = 0) {
  let now = 0;
  let seq = 0;
  const queue: Array<{ due: number; seq: number; fn: () => void }> = [];
  const timer: ClockTimer = {
    now: () => now,
    setTimeout(fn, ms) {
      let due = now + Math.max(0, ms);
      // Windows without a high-resolution timer: timers fire only on 15.6 ms system ticks
      if (timerGranularityMs) due = Math.ceil(due / timerGranularityMs) * timerGranularityMs;
      const t = { due, seq: seq++, fn };
      queue.push(t);
      return t;
    },
    clearTimeout(h) {
      const i = queue.indexOf(h as (typeof queue)[number]);
      if (i >= 0) queue.splice(i, 1);
    },
  };
  /** Run the timers due up to `t`, then set the time to `t` */
  const advanceTo = (t: number) => {
    for (;;) {
      queue.sort((a, b) => a.due - b.due || a.seq - b.seq);
      const first = queue[0];
      if (!first || first.due > t) break;
      queue.shift();
      now = Math.max(now, first.due);
      first.fn();
    }
    now = Math.max(now, t);
  };
  return { timer, advanceTo, pending: () => queue.length };
}

/** Fake sound card: the test decides when each 10 ms frame has been played */
function fakeSink() {
  let next: (() => Float32Array | null) | null = null;
  let onPlayed = () => {};
  let onDrained = () => {};
  const sink: AudioSink & { tick(): boolean } = {
    isAvailable: () => true,
    start(n, p, d) {
      next = n;
      onPlayed = p;
      onDrained = d;
    },
    stop() {
      next = null;
    },
    tick() {
      if (!next) return false;
      if (!next()) {
        next = null;
        onDrained();
        return false;
      }
      onPlayed();
      return true;
    },
  };
  return sink;
}

/** Fake MIDI outputs recording what is sent, with the (virtual or real) time */
function fakeBackend(names: string[], now: () => number) {
  const sent: Array<{ port: string; bytes: number[]; t: number }> = [];
  const opened: string[] = [];
  const backend: MidiBackend = {
    listOutputs: () => [...names],
    open(_i, name) {
      opened.push(name);
      return { send: (bytes) => sent.push({ port: name, bytes, t: now() }), close() {} };
    },
  };
  return { backend, sent, opened, names };
}

const DEVICES: MidiDeviceProfile[] = [
  { id: 'helix', name: 'Line 6 Helix', outputName: 'Helix', channel: 1, kind: 'helix', sendClock: true },
  { id: 'keys', name: 'Tastiera', outputName: 'MIO', channel: 2, kind: 'standard' },
  { id: 'nord', name: 'Nord (non collegato)', outputName: 'Nord', channel: 3, kind: 'standard', sendClock: true },
];
const PORTS = ['Microsoft GS Wavetable Synth', 'Helix 1', 'MIO 2'];

function song(over: Partial<Song> = {}): Song {
  return {
    id: 's1',
    title: 'Uno',
    artist: '',
    key: 'C',
    bpm: 120,
    timeSig: '4/4',
    durationSec: 240,
    lyricsChords: '',
    midiClock: true,
    midiCues: [
      { id: 'c1', deviceId: 'helix', program: 5, helixSnapshot: 2 },
      { id: 'c2', deviceId: 'keys', program: 12, bankMsb: 1 },
      { id: 'c3', deviceId: 'nord', program: 7 },
    ],
    ...over,
  };
}

async function makeService(songs: Song[], timer: ClockTimer, mode: ClockMode = 'scheduled') {
  const fb = fakeBackend(PORTS, () => timer.now());
  const midi = new MidiService({
    createBackend: async () => ({ backend: fb.backend, error: null }),
    getDevices: () => DEVICES,
    getSong: (id) => songs.find((s) => s.id === id),
    clockMode: mode,
    clockTimer: timer,
    rescanMs: 0,
  });
  await midi.init();
  return { midi, ...fb };
}

test('MIDI: port matching and the bytes of a cue (same as the browser sends)', () => {
  assert.equal(matchPort(PORTS, 'helix'), 1, 'substring, case-insensitive');
  assert.equal(matchPort(PORTS, ''), -1, 'not configured: never a random port');
  assert.equal(matchPort(PORTS, 'Kemper'), -1);
  assert.deepEqual(cueMessages(DEVICES[0], { id: 'x', deviceId: 'helix', program: 5, helixSnapshot: 2 }), [
    [0xc0, 5],
    [0xb0, 69, 1],
  ]);
  assert.deepEqual(cueMessages(DEVICES[1], { id: 'x', deviceId: 'keys', program: 130, bankMsb: 1, bankLsb: 3 }), [
    [0xb1, 0, 1],
    [0xb1, 32, 3],
    [0xc1, 130 & 0x7f],
  ]);
});

test('MIDI from the PC: Program Change sent exactly once per activation; browser fallback only for unmatched devices', async () => {
  const { timer } = virtualTimer();
  const s = song();
  const { midi, sent } = await makeService([s], timer);
  const st = midi.getStatus();
  assert.equal(st.available, true);
  assert.equal(st.active, true, '"MIDI dal PC" defaults to on');
  assert.deepEqual(st.devices, { helix: 'Helix 1', keys: 'MIO 2', nord: null });

  midi.songActivated(s);
  const byPort = (p: string) => sent.filter((m) => m.port === p).map((m) => m.bytes);
  assert.deepEqual(byPort('Helix 1'), [[0xc0, 5], [0xb0, 69, 1]], 'Helix: PC + snapshot, once');
  assert.deepEqual(byPort('MIO 2'), [[0xb1, 0, 1], [0xc1, 12]], 'keys: bank + PC, once');
  assert.equal(sent.length, 4, 'nothing else (no clock: the song is not playing)');

  // The browser (ControlPanelView) skips what the PC sends, and keeps sending the rest
  assert.equal(pcSendsMidiFor(st, 'helix'), true);
  assert.equal(pcSendsMidiFor(st, 'keys'), true);
  assert.equal(pcSendsMidiFor(st, 'nord'), false, 'PC cannot reach it: browser fallback');
  midi.setEnabled(false);
  assert.equal(pcSendsMidiFor(midi.getStatus(), 'helix'), false, '"MIDI dal PC" off: browser sends');
  midi.songActivated(s);
  assert.equal(sent.length, 4, 'off: the PC sends nothing');
  midi.setEnabled(true);

  // No MIDI on this computer: degrade, the browsers keep working
  const none = new MidiService({
    createBackend: async () => ({ backend: null, error: 'Failed to initialise RtMidi' }),
    getDevices: () => DEVICES,
    getSong: () => s,
    rescanMs: 0,
  });
  await none.init();
  assert.equal(none.getStatus().active, false);
  assert.equal(none.songActivated(s), 0);
  assert.equal(pcSendsMidiFor(none.getStatus(), 'helix'), false);
  midi.dispose();
});

test('MIDI from the PC: an output unplugged during the show is reopened when it comes back', async () => {
  const { timer } = virtualTimer();
  const s = song({ midiCues: [{ id: 'c1', deviceId: 'keys', program: 1 }] });
  const fb = fakeBackend(PORTS, () => timer.now());
  let fail = false;
  const backend: MidiBackend = {
    listOutputs: () => [...fb.names],
    open: (i, name) => {
      const p = fb.backend.open(i, name);
      return { send: (b) => (fail ? (() => { throw new Error('device removed'); })() : p.send(b)), close() {} };
    },
  };
  const midi = new MidiService({ createBackend: async () => ({ backend, error: null }), getDevices: () => DEVICES, getSong: () => s, rescanMs: 0 });
  await midi.init();
  assert.equal(midi.songActivated(s), 1);
  fail = true;
  assert.equal(midi.songActivated(s), 0, 'send error: no crash');
  assert.ok(midi.getStatus().message);
  fail = false;
  fb.names.splice(2, 1); // unplugged
  midi.refresh();
  assert.equal(midi.getStatus().devices.keys, null);
  fb.names.push('MIO 2'); // plugged back
  assert.equal(midi.songActivated(s), 1);
  assert.equal(fb.opened.filter((n) => n === 'MIO 2').length, 2, 'reopened');
  midi.dispose();
});

test('MIDI from the PC: a port held by another program is left to the browser', async () => {
  const { timer } = virtualTimer();
  const s = song({ midiCues: [{ id: 'c1', deviceId: 'keys', program: 1 }] });
  const fb = fakeBackend(PORTS, () => timer.now());
  let busy = true;
  const backend: MidiBackend = {
    listOutputs: fb.backend.listOutputs,
    open: (i, name) => {
      if (busy && name === 'MIO 2') throw new Error('MMSYSERR_ALLOCATED');
      return fb.backend.open(i, name);
    },
  };
  const midi = new MidiService({ createBackend: async () => ({ backend, error: null }), getDevices: () => DEVICES, getSong: () => s, rescanMs: 0 });
  await midi.init();
  assert.equal(midi.getStatus().devices.keys, null, 'cannot open: not claimed by the PC');
  assert.equal(midi.getStatus().devices.helix, 'Helix 1');
  assert.equal(pcSendsMidiFor(midi.getStatus(), 'keys'), false, 'browser sends it');
  busy = false;
  assert.equal(midi.songActivated(s), 1, 'retried when a song is sent');
  assert.equal(midi.getStatus().devices.keys, 'MIO 2');
  midi.dispose();
});

/** Jitter model of the sound-card callbacks (ms late), seeded: mostly <1 ms, sometimes 3-6 ms */
function callbackLateness(seed = 42) {
  let x = seed;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return () => (rnd() < 0.05 ? 3 + rnd() * 3 : rnd());
}

/** Play a whole song through BackingPlayer + fake sink with virtual time; returns clock sends */
async function simulateSong(mode: ClockMode, seconds: number, bpm: number, lateness: () => number, timerGranularityMs = 0) {
  const vt = virtualTimer(timerGranularityMs);
  const s = song({ bpm, durationSec: seconds });
  const { midi, sent } = await makeService([s], vt.timer, mode);
  const frames = seconds * OUTPUT_RATE;
  const mixdown: Mixdown = { pcm: new Float32Array(frames * 2), frames, stems: { base: true, click: false, cue: false }, clickPeak: 0, extraDb: 0 };
  const sink = fakeSink();
  const player = new BackingPlayer(sink, async () => mixdown);
  player.on('transport', (e) => midi.onTransport(e));
  await player.play(s.id, { base: 'x.wav' });
  // The frame k has truly been played at k*10 ms (sound-card time); its callback comes a bit later
  for (let k = 1; ; k++) {
    vt.advanceTo((k * FRAME * 1000) / OUTPUT_RATE + lateness());
    if (!sink.tick()) break;
  }
  vt.advanceTo(Infinity);
  const clock = sent.filter((m) => m.port === 'Helix 1');
  midi.dispose();
  return { clock, nordSent: sent.filter((m) => m.port.startsWith('Nord')).length, keys: sent.filter((m) => m.port === 'MIO 2') };
}

function jitterStats(ticksAt: number[], bpm: number) {
  const tickMs = 60000 / (bpm * 24);
  const err = ticksAt.map((t, k) => t - k * tickMs);
  const abs = err.map(Math.abs);
  const sorted = [...abs].sort((a, b) => a - b);
  return {
    p99Ms: sorted[Math.floor(sorted.length * 0.99)],
    maxMs: Math.max(...abs),
    meanMs: abs.reduce((a, b) => a + b, 0) / abs.length,
    // interval jitter: how much consecutive tick spacing varies
    maxIntervalDevMs: Math.max(...ticksAt.slice(1).map((t, i) => Math.abs(t - ticksAt[i] - tickMs))),
  };
}

for (const mode of ['frame', 'scheduled'] as const) {
  test(`MIDI Clock (${mode}): 4 minutes at 120 bpm locked to the played audio`, async (t) => {
    const r = await simulateSong(mode, 240, 120, callbackLateness());
    const bytes = r.clock.map((m) => m.bytes[0]);
    assert.equal(bytes[0], MIDI_START);
    assert.equal(bytes[bytes.length - 1], MIDI_STOP);
    assert.equal(bytes.filter((b) => b === MIDI_START).length, 1);
    assert.equal(bytes.filter((b) => b === MIDI_STOP).length, 1);
    const ticks = r.clock.filter((m) => m.bytes[0] === MIDI_CLOCK);
    const expected = 24 * 480; // 240 s * 2 beats/s
    assert.ok(Math.abs(ticks.length - expected) <= 1, `ticks ${ticks.length} vs ${expected}`);
    assert.equal(ticks.length, expected, 'exactly 24 per beat, none after the end');
    assert.equal(r.keys.filter((m) => m.bytes[0] === MIDI_CLOCK).length, 0, 'clock only to devices with sendClock');
    assert.equal(r.nordSent, 0);
    const st = jitterStats(ticks.map((m) => m.t), 120);
    t.diagnostic(`${mode}: ticks=${ticks.length}/${expected} max=${st.maxMs.toFixed(3)} ms p99=${st.p99Ms.toFixed(3)} ms mean=${st.meanMs.toFixed(3)} ms interval dev max=${st.maxIntervalDevMs.toFixed(3)} ms`);
    if (mode === 'frame') assert.ok(st.maxMs < 10 + 6.01, 'at most one frame + callback lateness');
    else assert.ok(st.maxMs < 1.01, 'scheduled within the frame: callback lateness filtered out');
  });
}

test('MIDI Clock (scheduled) with coarse 15.6 ms timers (Windows worst case): never worse than frame mode', async (t) => {
  const r = await simulateSong('scheduled', 240, 120, callbackLateness(), 15.625);
  const ticks = r.clock.filter((m) => m.bytes[0] === MIDI_CLOCK);
  assert.equal(ticks.length, 24 * 480);
  const st = jitterStats(ticks.map((m) => m.t), 120);
  t.diagnostic(`scheduled, 15.6 ms timers: max=${st.maxMs.toFixed(3)} ms p99=${st.p99Ms.toFixed(3)} ms mean=${st.meanMs.toFixed(3)} ms`);
  assert.ok(st.maxMs < 10 + 6.01, 'late timers are flushed by the next audio callback');
});

test('MIDI Clock: no drift over a long song at odd tempos, the count follows the audio only', async () => {
  for (const bpm of [97, 133.5]) {
    const r = await simulateSong('scheduled', 300, bpm, callbackLateness(7));
    const ticks = r.clock.filter((m) => m.bytes[0] === MIDI_CLOCK).length;
    const expected = Math.ceil((300 * bpm * 24) / 60); // ticks at t = 0 .. < 300 s
    assert.ok(Math.abs(ticks - expected) <= 1, `${bpm} bpm: ${ticks} vs ${expected}`);
  }
});

test('MIDI Clock: Stop mid-song stops the clock at once; songs without midiClock send none', async () => {
  const vt = virtualTimer();
  const s = song({ midiClock: false });
  const c = song({ id: 's2' });
  const { midi, sent } = await makeService([s, c], vt.timer);
  midi.onTransport({ kind: 'start', songId: 's1', frames: OUTPUT_RATE * 60 });
  for (let k = 1; k <= 100; k++) midi.onTransport({ kind: 'frame', frames: k * FRAME });
  assert.equal(sent.length, 0, 'song without clock');
  midi.onTransport({ kind: 'start', songId: 's2', frames: OUTPUT_RATE * 60 });
  for (let k = 1; k <= 100; k++) {
    vt.advanceTo(k * 10);
    midi.onTransport({ kind: 'frame', frames: k * FRAME });
  }
  assert.equal(midi.getStatus().clockRunning, true);
  midi.onTransport({ kind: 'stop' });
  assert.equal(vt.pending(), 0, 'no tick left scheduled after Stop');
  vt.advanceTo(10_000);
  assert.equal(sent[sent.length - 1].bytes[0], MIDI_STOP);
  assert.equal(midi.getStatus().clockRunning, false);
  midi.dispose();
});

/** Real timers on this machine: the fake sound card calls back every 10 ms of real time */
async function realTimeRun(mode: ClockMode, seconds: number, bpm: number) {
  const sent: number[] = [];
  const clock = new MidiClock((b) => b[0] === MIDI_CLOCK && sent.push(performance.now()), { mode, frameSec: FRAME / OUTPUT_RATE });
  const t0 = performance.now();
  clock.start(bpm, seconds);
  const frames = (seconds * 1000) / 10;
  await new Promise<void>((resolve) => {
    let k = 1;
    const step = () => {
      clock.position((k * FRAME) / OUTPUT_RATE);
      if (++k > frames) {
        clock.stop();
        resolve();
        return;
      }
      setTimeout(step, Math.max(0, t0 + k * 10 - performance.now()));
    };
    setTimeout(step, 10);
  });
  return jitterStats(sent.map((t) => t - t0), bpm);
}

test('MIDI Clock with real timers (5 s each): frame callback vs scheduled within the frame', async (t) => {
  const f = await realTimeRun('frame', 5, 120);
  const s = await realTimeRun('scheduled', 5, 120);
  t.diagnostic(`real frame: max=${f.maxMs.toFixed(3)} p99=${f.p99Ms.toFixed(3)} mean=${f.meanMs.toFixed(3)} interval dev max=${f.maxIntervalDevMs.toFixed(3)} ms`);
  t.diagnostic(`real scheduled: max=${s.maxMs.toFixed(3)} p99=${s.p99Ms.toFixed(3)} mean=${s.meanMs.toFixed(3)} interval dev max=${s.maxIntervalDevMs.toFixed(3)} ms`);
  assert.ok(s.meanMs < f.meanMs, 'scheduling within the frame is more accurate on average');
});

/** Resume mid-song through BackingPlayer: returns what the clock port got, with the audio time */
async function simulateResume(mode: ClockMode, seconds: number, bpm: number, fromSec: number) {
  const vt = virtualTimer();
  const s = song({ bpm, durationSec: seconds });
  const { midi, sent } = await makeService([s], vt.timer, mode);
  const frames = seconds * OUTPUT_RATE;
  const mixdown: Mixdown = { pcm: new Float32Array(frames * 2), frames, stems: { base: true, click: false, cue: false }, clickPeak: 0, extraDb: 0 };
  const sink = fakeSink();
  const player = new BackingPlayer(sink, async () => mixdown);
  player.on('transport', (e) => midi.onTransport(e));
  await player.play(s.id, { base: 'x.wav' }, fromSec);
  const startFrame = Math.round(fromSec * OUTPUT_RATE);
  const sentAtFirstCallback: number[] = [];
  for (let k = 1; ; k++) {
    vt.advanceTo((k * FRAME * 1000) / OUTPUT_RATE);
    if (!sink.tick()) break;
    if (k === 1) sentAtFirstCallback.push(sent.filter((m) => m.port === 'Helix 1').length);
  }
  vt.advanceTo(Infinity);
  const clock = sent.filter((m) => m.port === 'Helix 1').map((m) => ({ ...m, audioSec: startFrame / OUTPUT_RATE + m.t / 1000 }));
  midi.dispose();
  return { clock, sentAtFirstCallback: sentAtFirstCallback[0] };
}

for (const mode of ['frame', 'scheduled'] as const) {
  test(`MIDI Clock (${mode}) on resume mid-song: Song Position Pointer + Continue, no burst of past ticks`, async () => {
    for (const [bpm, fromSec] of [
      [120, 60],
      [133, 60.013],
      [97, 181.4],
    ] as const) {
      const r = await simulateResume(mode, 200, bpm, fromSec);
      const tickSec = 60 / (bpm * 24);
      const firstTick = Math.ceil(fromSec / tickSec - 1e-6);
      const spp = Math.ceil(firstTick / 6);
      // SPP (16th notes, 14 bits LSB first) then Continue, never Start
      assert.deepEqual(r.clock[0].bytes, [0xf2, spp & 0x7f, (spp >> 7) & 0x7f], `${bpm}: SPP`);
      assert.deepEqual(r.clock[1].bytes, [0xfb], 'Continue');
      assert.equal(r.clock.filter((m) => m.bytes[0] === MIDI_START).length, 0, 'no Start on resume');
      // The first audio callback sends at most the ticks of one frame (+ horizon): no flood
      assert.ok(r.sentAtFirstCallback <= 2 + 3, `${bpm}: ${r.sentAtFirstCallback} bytes after the first 10 ms`);
      const ticks = r.clock.filter((m) => m.bytes[0] === MIDI_CLOCK);
      // The first tick is the 16th the SPP points at, sent when the audio gets there
      const firstAt = ticks[0].audioSec;
      const due = spp * 6 * tickSec;
      assert.ok(firstAt >= due - 0.0011 && firstAt <= due + 0.0101 + 0.0011, `${bpm}: first tick at ${firstAt.toFixed(4)} s, due ${due.toFixed(4)} s`);
      assert.ok(due - fromSec < 6 * tickSec + 1e-9, 'at most one 16th note after the start point');
      // Then exactly the rest of the song, 24 per beat
      const expected = Math.ceil((200 * bpm * 24) / 60) - spp * 6;
      assert.ok(Math.abs(ticks.length - expected) <= 1, `${bpm}: ${ticks.length} ticks vs ${expected}`);
      assert.equal(r.clock.at(-1)!.bytes[0], MIDI_STOP);
    }
  });
}

test('MIDI Clock: a start from 0 still sends Start + the downbeat (not SPP)', () => {
  const out: number[][] = [];
  const c = new MidiClock((b) => out.push(b), { mode: 'frame', frameSec: 0.01 });
  c.start(120, 10, 0);
  assert.deepEqual(out, [[MIDI_START], [MIDI_CLOCK]]);
  out.length = 0;
  c.start(120, 1000, 600); // 600 s = 1200 beats = 4800 16ths: fits in 14 bits
  assert.deepEqual(out[0], [0xf2, 4800 & 0x7f, 4800 >> 7]);
  assert.equal(c.clocksSent, 0);
});
