/**
 * Network / audio-isolation stress harness (Linux dev box, no XR18, no sound card).
 *
 *   npm run build -w @aura18/shared -w @aura18/server   (the server runs from dist, as installed)
 *   npx tsx server/tools/stress.ts [--phase-sec 8] [--port 3103]
 *
 * Starts the real server with AURA18_SIM_AUDIO=1: the backing player writes to a simulated sound
 * card whose own thread takes one 10 ms frame every 10 ms from the same 10-frame queue as the
 * real WASAPI sink, and counts UNDERRUNS (frame needed, queue empty = audible dropout). The
 * server's event-loop lag (perf_hooks.monitorEventLoopDelay) is sampled phase by phase while a
 * song plays and the harness hits the server with WebSocket clients, stalled sockets, connection
 * churn, PDF transfers, setlist edits and song decodes.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};
const PORT = Number(arg('port', '3103'));
const PHASE_MS = Number(arg('phase-sec', '8')) * 1000;
const BASE = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}/ws`;
const DATA_DIR = arg('data', '/tmp/network-data');
const BASI_DIR = arg('basi', '/tmp/network-basi');
const STATS_FILE = path.join(DATA_DIR, 'sim-audio-stats.json');
const SONG_SEC = 240;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- test material ----------

function wav16(samples: Float32Array, rate: number): Buffer {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

function tone(sec: number, rate: number, hz: number, amp = 0.3): Float32Array {
  const a = new Float32Array(Math.round(sec * rate));
  for (let i = 0; i < a.length; i++) a[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return a;
}

async function mp3(samples: Float32Array, rate: number): Promise<Buffer> {
  const lame = await import('@breezystack/lamejs');
  const enc = new lame.Mp3Encoder(1, rate, 192);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(samples[i] * 32767);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < pcm.length; i += 1152) parts.push(enc.encodeBuffer(pcm.subarray(i, i + 1152)));
  parts.push(enc.flush());
  return Buffer.concat(parts.map((x) => Buffer.from(x)));
}

/** Song 0: WAV 48 kHz (played). Song 1: WAV 44.1 kHz (resampled). Song 2: MP3 (heaviest decode). */
async function writeStems(titles: string[]): Promise<void> {
  fs.mkdirSync(BASI_DIR, { recursive: true });
  const want = async (file: string, make: () => Promise<Buffer> | Buffer) => {
    const f = path.join(BASI_DIR, file);
    if (!fs.existsSync(f)) fs.writeFileSync(f, await make());
  };
  for (const role of ['base', 'click', 'cue'] as const) {
    const hz = role === 'base' ? 110 : role === 'click' ? 1000 : 440;
    await want(`${titles[0]} - ${role}.wav`, () => wav16(tone(SONG_SEC, 48000, hz), 48000));
    await want(`${titles[1]} - ${role}.wav`, () => wav16(tone(SONG_SEC, 44100, hz), 44100));
  }
  await want(`${titles[2]} - base.mp3`, () => mp3(tone(180, 44100, 220), 44100));
  await want(`${titles[2]} - click.mp3`, () => mp3(tone(180, 44100, 1000, 0.2), 44100));
}

// ---------- server ----------

let server: ChildProcess | null = null;

async function startServer(): Promise<void> {
  // --server-root <dir>: measure another build (e.g. an older commit) with this same harness
  const serverRoot = path.resolve(arg('server-root', root));
  const entry = path.join(serverRoot, 'server/dist/index.js');
  if (!fs.existsSync(entry)) throw new Error('Build first: npm run build (server/dist/index.js missing)');
  server = spawn(process.execPath, [...(process.env.STRESS_NODE_ARGS ?? '').split(' ').filter(Boolean), entry], {
    cwd: path.join(serverRoot, 'server'),
    env: {
      ...process.env,
      PORT: String(PORT),
      AURA18_DATA_DIR: DATA_DIR,
      AURA18_BACKING_DIR: BASI_DIR,
      AURA18_RECORDINGS_DIR: path.join(DATA_DIR, 'rec'),
      AURA18_SIM_AUDIO: '1',
      AURA18_SIM_AUDIO_STATS: STATS_FILE,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/show`);
      if (r.ok) return;
    } catch {
      // not yet
    }
    await sleep(100);
  }
  throw new Error('server did not start');
}

function rssMb(): number {
  try {
    const s = fs.readFileSync(`/proc/${server!.pid}/status`, 'utf8');
    return Math.round(Number(/VmRSS:\s+(\d+)/.exec(s)?.[1] ?? 0) / 1024);
  } catch {
    return 0;
  }
}

interface Stats {
  queueFrames?: number;
  underruns: number;
  minQueued: number;
  framesPlayed: number;
  clockLate: number;
  loopDelay: { maxMs: number; p99Ms: number; p999Ms: number; meanMs: number };
  /** Bytes queued in the server for all WebSocket clients (only in servers that report it) */
  wsBufferedBytes?: number;
  skipped?: number;
  dropped?: number;
}

/** Ask the server for its counters (and reset them) */
async function snapshot(): Promise<Stats> {
  try {
    fs.rmSync(STATS_FILE, { force: true });
  } catch {
    // ignore
  }
  server!.kill('SIGUSR2');
  for (let i = 0; i < 100; i++) {
    await sleep(20);
    if (fs.existsSync(STATS_FILE)) {
      try {
        return JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')) as Stats;
      } catch {
        // half written
      }
    }
  }
  throw new Error('no stats from server (is it frozen?)');
}

// ---------- load generators ----------

type Stop = () => void | Promise<void>;
let received = 0;

/** A client that reads everything, like a tablet on good Wi-Fi */
function reader(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS_URL);
    ws.on('message', (d: Buffer) => {
      received += d.length;
    });
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}

/** A client that stops reading (tablet asleep / out of Wi-Fi range with the TCP still up) */
async function staller(): Promise<WebSocket> {
  const ws = await reader();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sock = (ws as any)._socket as import('node:net').Socket;
  sock.pause();
  return ws;
}

function loop(fn: () => Promise<unknown>, concurrency = 1, pauseMs = 0): Stop {
  let on = true;
  const runs: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++)
    runs.push(
      (async () => {
        while (on) {
          await fn().catch(() => undefined);
          if (pauseMs) await sleep(pauseMs);
        }
      })(),
    );
  return async () => {
    on = false;
    await Promise.all(runs);
  };
}

function churn(): Stop {
  return loop(
    () =>
      new Promise<void>((resolve) => {
        const ws = new WebSocket(WS_URL);
        const t = setTimeout(() => {
          ws.terminate();
          resolve();
        }, 2000);
        ws.on('error', () => undefined);
        // Half close politely, half drop dead (like a tablet leaving Wi-Fi)
        ws.once('message', () => {
          clearTimeout(t);
          if (Math.random() < 0.5) ws.close();
          else ws.terminate();
          resolve();
        });
      }),
    10,
  );
}

function pdfTraffic(songId: string): Stop {
  const pdf = Buffer.alloc(20 * 1024 * 1024, 0x20);
  pdf.write('%PDF-1.4\n', 0);
  const up = loop(
    async () => {
      const r = await fetch(`${BASE}/api/show/songs/${songId}/pdf`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdf });
      await r.arrayBuffer();
    },
    1,
    300,
  );
  const down = loop(async () => {
    const r = await fetch(`${BASE}/api/show/songs/${songId}/pdf?v=${Math.random()}`);
    await r.arrayBuffer();
  }, 4);
  return async () => {
    await up();
    await down();
  };
}

function setlistEdits(songId: string, setlistId: string | null): Stop {
  let n = 0;
  return loop(
    async () => {
      n++;
      await (await fetch(`${BASE}/api/show/songs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: songId, notes: `nota ${n} `.repeat(50) }) })).arrayBuffer();
      if (setlistId && n % 3 === 0)
        await (await fetch(`${BASE}/api/show/setlists`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: setlistId, name: `Scaletta ${n}` }) })).arrayBuffer();
    },
    2,
    40,
  );
}

/** Pick other songs while one plays: each one is decoded (worker) to be ready */
function decodes(songIds: string[], setlistId: string | null): Stop {
  let i = 0;
  return loop(
    async () => {
      const id = songIds[i++ % songIds.length];
      await (await fetch(`${BASE}/api/show/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ activeSetlistId: setlistId, activeSongId: id }) })).arrayBuffer();
      // Touch the files so the cache key changes and the song is really decoded again
      const now = new Date();
      for (const f of fs.readdirSync(BASI_DIR)) fs.utimesSync(path.join(BASI_DIR, f), now, now);
    },
    1,
    1500,
  );
}

// ---------- run ----------

interface Row {
  phase: string;
  maxMs: number;
  p99Ms: number;
  p999Ms: number;
  underruns: number;
  minQueued: number;
  rssMb: number;
  clientMBs: number;
  wsQueuedKb: string;
}

async function main() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  await startServer();
  const show0 = (await (await fetch(`${BASE}/api/show`)).json()).show as { songs: { id: string; title: string }[]; setlists: { id: string }[] };
  const songs = show0.songs.slice(0, 4);
  if (songs.length < 4) throw new Error('seed show needs 4 songs');
  process.stderr.write('Preparing test songs (first run encodes MP3s, ~20 s)...\n');
  await writeStems(songs.map((s) => s.title));
  const setlistId = show0.setlists[0]?.id ?? null;

  const control = await reader();
  control.send(JSON.stringify({ type: 'backing_rescan' }));
  await sleep(500);
  let playing = false;
  control.on('message', (d: Buffer) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'backing_state') playing = m.state.status === 'playing';
  });
  control.send(JSON.stringify({ type: 'backing_play', songId: songs[0].id, force: true }));
  for (let i = 0; i < 100 && !playing; i++) await sleep(100);
  if (!playing) throw new Error('backing did not start');
  await sleep(500);
  await snapshot(); // reset counters

  const rows: Row[] = [];
  const phase = async (name: string, start: () => Promise<Stop[]> | Stop[]) => {
    const stops = await start();
    const r0 = received;
    const t0 = Date.now();
    let rssMax = 0;
    while (Date.now() - t0 < PHASE_MS) {
      await sleep(250);
      rssMax = Math.max(rssMax, rssMb());
    }
    const s = await snapshot();
    const mbs = (received - r0) / 1e6 / ((Date.now() - t0) / 1000);
    for (const stop of stops) await stop();
    rows.push({ phase: name, maxMs: s.loopDelay.maxMs, p99Ms: s.loopDelay.p99Ms, p999Ms: s.loopDelay.p999Ms, underruns: s.underruns, minQueued: s.minQueued, rssMb: rssMax, clientMBs: Math.round(mbs * 10) / 10, wsQueuedKb: s.wsBufferedBytes === undefined ? 'n/a' : String(Math.round(s.wsBufferedBytes / 1024)) });
    if (s.clockLate > 5) process.stderr.write(`  (warning: the simulated audio clock itself was late ${s.clockLate} times: machine overloaded)\n`);
    process.stderr.write(`  ${name}: max ${s.loopDelay.maxMs} ms, p99 ${s.loopDelay.p99Ms} ms, underruns ${s.underruns}, min queue ${s.minQueued}/${s.queueFrames ?? 10}, rss ${rssMax} MB\n`);
    await sleep(1000);
    await snapshot();
  };

  const clients: WebSocket[] = [];
  await phase('1 client (baseline)', () => []);
  await phase('20 WS clients', async () => {
    for (let i = 0; i < 19; i++) clients.push(await reader());
    return [];
  });
  const stalled: WebSocket[] = [];
  await phase('+5 stalled sockets', async () => {
    for (let i = 0; i < 5; i++) stalled.push(await staller());
    return [];
  });
  await phase('+connect/disconnect churn', () => [churn()]);
  await phase('+PDF up/download 20 MB', () => [pdfTraffic(songs[3].id)]);
  await phase('+setlist edits', () => [setlistEdits(songs[3].id, setlistId)]);
  await phase('+song decodes (WAV/MP3)', () => [decodes([songs[1].id, songs[2].id], setlistId)]);
  await phase('ALL at once', () => [churn(), pdfTraffic(songs[3].id), setlistEdits(songs[3].id, setlistId), decodes([songs[1].id, songs[2].id], setlistId)]);

  // Stalled clients wake up: did the server drop them? (a paused socket cannot see the close)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const w of stalled) ((w as any)._socket as import('node:net').Socket).resume();
  await sleep(1500);
  const stalledAlive = stalled.filter((w) => w.readyState === WebSocket.OPEN).length;
  const fin = await snapshot();

  console.log(`\nAudio queue: ${fin.queueFrames ?? 10} x 10 ms frames`);
  console.log('\n| phase | loop lag max ms | p99 ms | p99.9 ms | underruns | min queued frames | server RSS MB | MB/s to clients | WS queued in server KB |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.phase} | ${r.maxMs} | ${r.p99Ms} | ${r.p999Ms} | ${r.underruns} | ${r.minQueued} | ${r.rssMb} | ${r.clientMBs} | ${r.wsQueuedKb} |`);
  console.log(`\nStalled sockets still open at the end: ${stalledAlive}/5; server-side meters skipped for slow clients: ${fin.skipped ?? 'n/a'}, clients dropped: ${fin.dropped ?? 'n/a'}`);
  console.log(`Backing still playing at the end: ${playing}`);

  for (const w of [...clients, ...stalled, control]) w.terminate();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (server && server.exitCode === null) {
      server.kill('SIGTERM');
      await Promise.race([new Promise((r) => server!.once('exit', r)), sleep(5000)]);
      server.kill('SIGKILL');
    }
    process.exit();
  });
