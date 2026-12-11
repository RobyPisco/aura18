import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tr } from '@aura18/shared';
import { decodeWav, resample } from './backing/wav.js';
import { normalizeTitle, parseStemFile, scanBackingDir } from './backing/library.js';

/** Builds a WAV file: format 1 = PCM int, 3 = float */
export function makeWav(samples: number[][], rate: number, bits: 16 | 24 | 32, format: 1 | 3 = 1): Buffer {
  const ch = samples.length;
  const frames = samples[0].length;
  const bytes = bits / 8;
  const data = Buffer.alloc(frames * ch * bytes);
  for (let f = 0; f < frames; f++)
    for (let c = 0; c < ch; c++) {
      const v = samples[c][f];
      const p = (f * ch + c) * bytes;
      if (format === 3) data.writeFloatLE(v, p);
      else if (bits === 16) data.writeInt16LE(Math.round(v * 32767), p);
      else if (bits === 24) data.writeIntLE(Math.round(v * 8388607), p, 3);
      else data.writeInt32LE(Math.round(v * 2147483647), p);
    }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(format, 20);
  h.writeUInt16LE(ch, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * ch * bytes, 28);
  h.writeUInt16LE(ch * bytes, 32);
  h.writeUInt16LE(bits, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test('WAV: 16/24/32-bit, float, stereo mixed to mono', () => {
  const ramp = [0, 0.25, -0.5, 0.75];
  for (const bits of [16, 24, 32] as const) {
    const a = decodeWav(makeWav([ramp], 48000, bits));
    assert.equal(a.sampleRate, 48000);
    a.samples.forEach((v, i) => assert.ok(Math.abs(v - ramp[i]) < 1e-3, `${bits} bit sample ${i}`));
  }
  const f = decodeWav(makeWav([ramp], 48000, 32, 3));
  assert.ok(Math.abs(f.samples[2] + 0.5) < 1e-6);
  const st = decodeWav(makeWav([[0.5, 0.5], [0.1, -0.5]], 44100, 24));
  assert.ok(Math.abs(st.samples[0] - 0.3) < 1e-3 && Math.abs(st.samples[1]) < 1e-3, 'stereo averaged to mono');
  assert.throws(() => decodeWav(Buffer.from('ID3 non sono un wav'.padEnd(60, ' '))));
});

test('44.1 kHz files are converted to 48 kHz keeping their duration', () => {
  const sec = 2;
  const src = { sampleRate: 44100, samples: new Float32Array(44100 * sec).fill(0.2) };
  const out = resample(src, 48000);
  assert.equal(out.length, 48000 * sec);
  assert.ok(Math.abs(out[1000] - 0.2) < 1e-6);
});

test('Backing files are matched to songs by title, ignoring case/accents/quotes', () => {
  assert.equal(normalizeTitle('Don’t Stop Believin’'), normalizeTitle("dont stop BELIEVIN'"));
  assert.equal(normalizeTitle('Perché no'), 'perche no');
  assert.deepEqual(parseStemFile('Alba Chiara - click.WAV'), { title: 'Alba Chiara', role: 'click' });
  assert.equal(parseStemFile('Alba Chiara - chitarra.wav'), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-basi-'));
  for (const f of ['Alba Chiara - base.wav', 'Alba Chiara - click.wav', 'Alba Chiara - cue.wav', 'Dont Stop Believin - base.wav', 'Brano sconosciuto - base.wav', 'note.txt'])
    fs.writeFileSync(path.join(dir, f), '');
  const scan = scanBackingDir(dir, [
    { id: 's1', title: 'Alba Chiara' },
    { id: 's2', title: 'Don’t Stop Believin’' },
  ]);
  assert.deepEqual(Object.keys(scan.bySong.get('s1')!).sort(), ['base', 'click', 'cue']);
  assert.deepEqual(Object.keys(scan.bySong.get('s2')!), ['base']);
  assert.deepEqual(scan.unmatched, ['Brano sconosciuto - base.wav']);
  assert.equal(scanBackingDir(path.join(dir, 'non-esiste'), []).bySong.size, 0);
});

/** Fake sound card: plays instantly, frame by frame, when tick() is called */
function fakeSink() {
  const played: Float32Array[] = [];
  let next: (() => Float32Array | null) | null = null;
  let onPlayed = () => {};
  let onDrained = () => {};
  return {
    played,
    available: true,
    isAvailable() {
      return this.available;
    },
    start(n: () => Float32Array | null, p: () => void, d: () => void) {
      next = n;
      onPlayed = p;
      onDrained = d;
    },
    stop() {
      next = null;
    },
    /** play up to `frames` chunks; returns false when the song is over */
    tick(frames = 1) {
      for (let i = 0; i < frames; i++) {
        if (!next) return false;
        const c = next();
        if (!c) {
          next = null;
          onDrained();
          return false;
        }
        played.push(c);
        onPlayed();
      }
      return true;
    },
  };
}

test('Player: click + cue on the left (ch5), backing on the right (ch6), in one stream', async () => {
  const { BackingPlayer, FRAME, OUTPUT_RATE, HEADROOM_DB } = await import('./backing/player.js');
  const H = Math.pow(10, -HEADROOM_DB / 20);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-play-'));
  const n = FRAME * 3; // 30 ms
  const w = (name: string, v: number) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, makeWav([new Array(n).fill(v)], OUTPUT_RATE, 24));
    return f;
  };
  const stems = { base: w('b.wav', 0.5), click: w('c.wav', 0.25), cue: w('q.wav', 0.125) };
  const sink = fakeSink();
  const p = new BackingPlayer(sink);
  const ended: string[] = [];
  p.on('ended', (id) => ended.push(id));

  assert.equal(await p.play('song-1', stems), true);
  assert.equal(p.getState().status, 'playing');
  assert.equal(p.getState().durationSec, n / OUTPUT_RATE);
  sink.tick(1);
  const first = sink.played[0];
  assert.ok(Math.abs(first[0] - 0.375 * H) < 1e-3, 'left = click + cue (-6 dB headroom)');
  assert.ok(Math.abs(first[1] - 0.5 * H) < 1e-3, 'right = backing');
  assert.ok(Math.abs(p.getState().positionSec - FRAME / OUTPUT_RATE) < 1e-9, 'position follows what was played');
  while (sink.tick()) {
    /* play to the end */
  }
  assert.deepEqual(ended, ['song-1']);
  assert.equal(p.getState().status, 'ready');
});

test('Player: Stop is immediate; no sound card = clear error, nothing plays', async () => {
  const { BackingPlayer, OUTPUT_RATE } = await import('./backing/player.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-play-'));
  const f = path.join(dir, 'b.wav');
  fs.writeFileSync(f, makeWav([new Array(OUTPUT_RATE).fill(0.1)], OUTPUT_RATE, 16));
  const sink = fakeSink();
  const p = new BackingPlayer(sink);
  await p.play('s', { base: f });
  sink.tick(5);
  p.stop();
  assert.equal(sink.tick(), false, 'nothing more is played after Stop');
  assert.equal(p.getState().status, 'ready');
  assert.equal(p.getState().positionSec, 0);

  sink.available = false;
  assert.equal(await p.play('s', { base: f }), false);
  assert.equal(p.getState().status, 'error');
  assert.match(tr(p.getState().message), /USB/);
  assert.equal(await p.play('x', {}), false, 'no stems');
});

test('Player cache picks up a re-exported file', async () => {
  const { BackingPlayer, OUTPUT_RATE } = await import('./backing/player.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-play-'));
  const f = path.join(dir, 'b.wav');
  fs.writeFileSync(f, makeWav([new Array(OUTPUT_RATE).fill(0.1)], OUTPUT_RATE, 16));
  const p = new BackingPlayer(fakeSink());
  const a = await p.load('s', { base: f });
  assert.equal(await p.load('s', { base: f }), a, 'same file: cached');
  await new Promise((r) => setTimeout(r, 20));
  fs.writeFileSync(f, makeWav([new Array(OUTPUT_RATE * 2).fill(0.1)], OUTPUT_RATE, 16));
  assert.equal((await p.load('s', { base: f })).frames, OUTPUT_RATE * 2, 're-exported: reloaded');
});

test('Backing service: safety checks, force, medley and normal end of song', async () => {
  const { BackingService } = await import('./backing/service.js');
  const { OUTPUT_RATE } = await import('./backing/player.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-svc-'));
  const tone = makeWav([new Array(OUTPUT_RATE / 10).fill(0.1)], OUTPUT_RATE, 16); // 0.1 s
  for (const t of ['Uno', 'Due', 'Tre']) for (const r of ['base', 'click', 'cue']) fs.writeFileSync(path.join(dir, `${t} - ${r}.wav`), tone);

  const show = {
    songs: [
      { id: 'a', title: 'Uno', continueToNext: true },
      { id: 'b', title: 'Due' },
      { id: 'c', title: 'Tre' },
    ],
    setlists: [{ id: 'sl', name: 'S', songIds: ['a', 'b', 'c'] }],
    activeSetlistId: 'sl',
    activeSongId: 'a' as string | null,
  };
  const sink = fakeSink();
  const mixer = { usb: true, lr: 0 };
  const spoken: string[] = [];
  const svc = new BackingService({
    dir,
    getShow: () => show as never,
    activateSong: (id) => {
      show.activeSongId = id;
      return show.songs.find((s) => s.id === id) as never;
    },
    mixer: { isLive: () => true, usbReturn: () => mixer.usb, mainLr: async () => mixer.lr },
    createSink: async () => sink,
    speech: { render: async (t: string) => (spoken.push(t), new Float32Array([0.5])) },
    announceDelayMs: 5,
  });
  await svc.init();
  assert.deepEqual(svc.getState().library.a, { base: true, click: true, cue: true, durationSec: 0.1 }, 'with the real length of the files');

  // Click going to the PA: blocked, with a clear reason
  mixer.lr = 1;
  await svc.play();
  assert.notEqual(svc.getState().status, 'playing');
  assert.match(svc.getState().warnings.map((w) => tr(w)).join(' '), /impianto/);
  // "Suona comunque"
  await svc.play(undefined, true);
  assert.equal(svc.getState().status, 'playing');
  svc.stop();

  // Channel not on USB: blocked
  mixer.lr = 0;
  mixer.usb = false;
  await svc.play();
  assert.match(svc.getState().warnings.map((w) => tr(w)).join(' '), /USB/);
  mixer.usb = true;

  // Medley: "Uno" continues into "Due" by itself
  await svc.play('a');
  while (sink.tick()) {
    /* play "Uno" to the end */
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(show.activeSongId, 'b');
  assert.equal(svc.getState().songId, 'b');
  assert.equal(svc.getState().status, 'playing', 'medley continues');
  // Normal song: at the end it stops and the next one becomes active (ready on the stand)
  while (sink.tick()) {
    /* play "Due" to the end */
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(svc.getState().status, 'ready');
  assert.equal(show.activeSongId, 'c');
  // ...and the band hears what comes next (not after the medley step)
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(spoken, ['Prossimo: Tre.']);
  assert.equal(svc.getState().lastAnnouncement, 'Prossimo: Tre.');
  svc.repeatAnnouncement();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(spoken.length, 2, 'Ripeti');
  // Switched off: nothing said
  svc.setAnnounceNext(false);
  assert.equal(svc.getState().announceNext, false);
  svc.dispose();
});

test('In-ear voice: channel 5 only, as loud as the click, over the song or on its own; Stop silences it', async () => {
  const { BackingPlayer, OUTPUT_RATE, FRAME, HEADROOM_DB } = await import('./backing/player.js');
  const H = Math.pow(10, -HEADROOM_DB / 20);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-voice-'));
  const n = OUTPUT_RATE / 10;
  const click = new Array(n).fill(0);
  click[5] = 0.2; // click peak 0.2
  const f = (name: string, s: number[]) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, makeWav([s], OUTPUT_RATE, 32, 3));
    return p;
  };
  const stems = { base: f('b.wav', new Array(n).fill(0.1)), click: f('c.wav', click) };
  const sink = fakeSink();
  const p = new BackingPlayer(sink);

  // Nothing loaded, nothing playing: the voice opens the sound card on its own at -12 dBFS
  assert.equal(p.say(new Float32Array([0.5, -0.25])), true);
  sink.tick(1);
  const solo = sink.played.at(-1)!;
  assert.ok(Math.abs(solo[0] - Math.pow(10, -12 / 20)) < 1e-6 && solo[1] === 0, 'left only, -12 dBFS');
  assert.equal(sink.tick(), false, 'voice over: the card closes');

  // Song loaded: matched to its click, mixed over the song, never on the PA side
  await p.prepare('s', stems);
  assert.equal(await p.play('s', stems), true);
  p.say(new Float32Array([0.9]));
  sink.tick(1);
  const over = sink.played.at(-1)!;
  assert.ok(Math.abs(over[0] - 0.2 * H) < 1e-6, 'voice = click peak as played (first sample has no click)');
  assert.ok(Math.abs(over[1] - 0.1 * H) < 1e-6, 'PA side = backing only');
  assert.equal(over.length, FRAME * 2);

  // Stop silences song and voice at once
  p.say(new Float32Array(OUTPUT_RATE).fill(0.5));
  p.stop();
  assert.equal(sink.tick(), false);
});

test('Next song announcement text, in Italian', async () => {
  const { nextSongText, spokenKey } = await import('./backing/service.js');
  assert.equal(spokenKey('F#m'), 'Fa diesis minore');
  assert.equal(spokenKey('Bb'), 'Si bemolle maggiore');
  assert.equal(spokenKey('boh'), null);
  assert.equal(
    nextSongText({ title: 'Hotel California', key: 'Bm', whoStarts: 'chitarra', introAnnouncement: 'Finale lungo.' } as never),
    'Prossimo: Hotel California, Si minore, attacca chitarra. Finale lungo.',
  );
  assert.equal(nextSongText({ title: 'Uno', key: '' } as never), 'Prossimo: Uno.');
});
test('MP3: decoded and aligned to the sample like a WAV (encoder/decoder silence removed)', async () => {
  const lame = await import('@breezystack/lamejs');
  const { decodeMp3, readGapless } = await import('./backing/mp3.js');
  const SR = 48000;
  const pcm = new Int16Array(SR);
  pcm[2400] = 30000; // a click at 50 ms
  const enc = new lame.Mp3Encoder(1, SR, 320);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < pcm.length; i += 1152) parts.push(enc.encodeBuffer(pcm.subarray(i, i + 1152)));
  parts.push(enc.flush());
  const mp3 = Buffer.concat(parts.map((x) => Buffer.from(x)));
  const a = await decodeMp3(mp3);
  let at = 0;
  let pk = 0;
  a.samples.forEach((v, i) => {
    if (Math.abs(v) > pk) {
      pk = Math.abs(v);
      at = i;
    }
  });
  assert.equal(a.sampleRate, SR);
  assert.ok(Math.abs(at - 2400) <= 2, `click at ${at}, expected 2400`);

  // LAME tag as Reaper writes it: delay 576, padding 1000, 42 frames
  const tag = Buffer.alloc(400);
  tag[0] = 0xff;
  tag[1] = 0xfb;
  tag[2] = 0x90;
  tag.write('Info', 36);
  tag.writeUInt32BE(1 | 8, 40); // frames + quality
  tag.writeUInt32BE(42, 44);
  tag.write('LAME3.100', 52);
  const p = 52 + 21;
  tag[p] = 576 >> 4;
  tag[p + 1] = ((576 & 0x0f) << 4) | (1000 >> 8);
  tag[p + 2] = 1000 & 0xff;
  assert.deepEqual(readGapless(tag), { encoderDelay: 576, padding: 1000, frames: 42 });
  assert.equal(readGapless(Buffer.from('nessun mp3 qui')), null);
});

test('Backing folder: MP3 accepted, the WAV wins when both exist', () => {
  assert.deepEqual(parseStemFile('Simply the Best - cue.mp3'), { title: 'Simply the Best', role: 'cue' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-mp3-'));
  for (const f of ['Simply the Best - base.mp3', 'Simply the Best - click.mp3', 'Simply the Best - click.wav', 'Simply the Best - cue.MP3'])
    fs.writeFileSync(path.join(dir, f), '');
  const s = scanBackingDir(dir, [{ id: 'stb', title: 'Simply The Best' }]).bySong.get('stb')!;
  assert.ok(s.base!.endsWith('base.mp3') && s.click!.endsWith('click.wav') && s.cue!.endsWith('cue.MP3'));
});

test('Hot files (MP3 peaks above 0 dBFS) are never clipped; quiet ones keep the fixed headroom', async () => {
  const { BackingPlayer, OUTPUT_RATE, HEADROOM_DB } = await import('./backing/player.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-hot-'));
  const f = (name: string, v: number) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, makeWav([new Array(OUTPUT_RATE / 10).fill(v)], OUTPUT_RATE, 32, 3));
    return p;
  };
  const p = new BackingPlayer(fakeSink());
  const hot = await p.load('hot', { base: f('b.wav', 1.2), click: f('c.wav', 0.9), cue: f('q.wav', 1.5) }); // like the real files
  const top = Math.max(...hot.pcm.map(Math.abs));
  assert.ok(top <= 0.98 + 1e-6, `peak ${top}`);
  assert.ok(hot.extraDb > 0, 'lowered a bit more');
  assert.ok(Math.abs(hot.pcm[0] / hot.pcm[1] - 2.4 / 1.2) < 1e-4, 'balance between click side and backing kept');
  const calm = await p.load('calm', { base: f('b2.wav', 0.5) });
  assert.ok(Math.abs(calm.pcm[1] - 0.5 * Math.pow(10, -HEADROOM_DB / 20)) < 1e-6);
  assert.equal(calm.extraDb, 0);
});

test('Resampling 44.1 -> 48 kHz keeps a tone clean (windowed sinc, not linear)', async () => {
  const sr = 44100;
  const f0 = 10000; // a high tone shows the difference
  const src = new Float32Array(sr).map((_, i) => 0.5 * Math.sin((2 * Math.PI * f0 * i) / sr));
  const out = resample({ sampleRate: sr, samples: src }, 48000);
  // Compare with the ideal tone at 48 kHz, away from the edges
  let err = 0;
  let ref = 0;
  for (let i = 2000; i < 46000; i++) {
    const ideal = 0.5 * Math.sin((2 * Math.PI * f0 * i) / 48000);
    err += (out[i] - ideal) ** 2;
    ref += ideal ** 2;
  }
  const snr = 10 * Math.log10(ref / err);
  assert.ok(snr > 60, `error ${snr.toFixed(1)} dB below the signal`);
});
test('A song created after the files were copied finds its backing tracks by itself', async () => {
  const { BackingService } = await import('./backing/service.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-late-'));
  for (const r of ['base', 'click', 'cue']) fs.writeFileSync(path.join(dir, `Simply the Best - ${r}.mp3`), '');
  const show = { songs: [] as { id: string; title: string }[], setlists: [], activeSetlistId: null, activeSongId: null };
  const svc = new BackingService({
    dir,
    getShow: () => show as never,
    activateSong: () => null,
    mixer: { isLive: () => false, usbReturn: () => null, mainLr: async () => null },
    createSink: async () => fakeSink(),
  });
  await svc.init();
  assert.equal(svc.getState().unmatched.length, 3);
  show.songs.push({ id: 'stb', title: 'Simply the Best' }); // created afterwards, no rescan asked
  assert.deepEqual(svc.getState().library.stb, { base: true, click: true, cue: true });
  assert.equal(svc.getState().unmatched.length, 0);
  svc.dispose();
});
