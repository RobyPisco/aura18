/**
 * Browser test of the page's connection handling (needs Playwright + Chrome; Linux dev box):
 *   npm run build && node server/tools/reconnect-e2e.mjs
 * Server killed / frozen / restarted with changed data, Play pressed while offline, a late
 * Stop delivered after its deadline. Exits 1 on the first failed check.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.PORT || 3103);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/network-e2e-data';
const BASI = '/tmp/network-basi'; // test songs written by stress.ts
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null;
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

async function startServer() {
  server = spawn(process.execPath, [path.join(root, 'server/dist/index.js')], {
    cwd: path.join(root, 'server'),
    env: { ...process.env, PORT: String(PORT), AURA18_DATA_DIR: DATA, AURA18_BACKING_DIR: BASI, AURA18_SIM_AUDIO: '1' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/api/show`)).ok) return;
    } catch {
      // starting
    }
    await sleep(100);
  }
  throw new Error('server did not start');
}
const stopServer = async () => {
  server.kill('SIGKILL');
  await new Promise((r) => server.once('exit', r));
};

async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return Date.now() - t0;
    await sleep(100);
  }
  return -1;
}

fs.rmSync(DATA, { recursive: true, force: true });
await startServer();
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
try {
  const page = await browser.newPage({ locale: 'it-IT' });
  await page.goto(`${BASE}/?view=stage`);
  const banner = page.getByText('Connessione persa');
  const loaded = await waitFor(() => page.getByLabel('Avvia le basi: tieni premuto un secondo').isVisible(), 10000);
  if (loaded < 0) await page.screenshot({ path: '/tmp/network-e2e.png' });
  check(loaded >= 0, 'page loaded, backing transport visible');
  // The main PC in demo mode opens the mixer search once: close it
  await sleep(800);
  const dialogTitle = page.getByText('Connessione & Safe Sync Behringer XR18');
  if (await dialogTitle.isVisible()) await page.keyboard.press('Escape');
  if (await dialogTitle.isVisible()) await dialogTitle.locator('xpath=../..').locator('button').first().click();
  await sleep(300);

  // 0. Online: Play (held 1 s) and Stop go through and are confirmed, no notice
  const holdPlay = async () => {
    const b = await page.getByLabel('Avvia le basi: tieni premuto un secondo').boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await sleep(1200);
    await page.mouse.up();
  };
  await holdPlay();
  check((await waitFor(() => page.getByLabel('Ferma le basi').isVisible(), 8000)) >= 0, 'online Play starts the song');
  await sleep(3500);
  check(!(await page.getByText(/non confermato|non inviato/).isVisible()), 'online Play confirmed (no notice)');
  await page.getByLabel('Ferma le basi').click();
  check((await waitFor(() => page.getByLabel('Avvia le basi: tieni premuto un secondo').isVisible(), 3000)) >= 0, 'online Stop stops at once');

  // 1. Server gone (crash / laptop Wi-Fi off): indicator appears, quick blips do not flash it
  await stopServer();
  const shownAfter = await waitFor(() => banner.isVisible(), 5000);
  check(shownAfter >= 0, `"Connessione persa" shown ${shownAfter} ms after the server died`);

  // 2. Play pressed while offline: refused on the spot, never sent later
  await holdPlay();
  const refused = await waitFor(() => page.getByText('Play non inviato: AURA non è raggiungibile.').isVisible(), 2000);
  if (refused < 0) await page.screenshot({ path: '/tmp/network-e2e-play.png' });
  check(refused >= 0, 'Play while offline -> "Play non inviato"');

  // 3. Server back with data changed meanwhile: reconnects by itself and resyncs everything
  const file = path.join(DATA, 'setlists.json');
  const show = JSON.parse(fs.readFileSync(file, 'utf8'));
  show.songs[0].title = 'Titolo cambiato offline';
  fs.writeFileSync(file, JSON.stringify(show));
  await sleep(3000); // let the backoff grow a bit
  await startServer();
  const back = await waitFor(async () => !(await banner.isVisible()), 15000);
  check(back >= 0, `reconnected by itself ${back} ms after the server came back`);
  check((await waitFor(() => page.getByText('Titolo cambiato offline').first().isVisible(), 5000)) >= 0, 'state resynced after reconnect (new song title shown)');
  // The Play pressed while offline must not have been replayed
  await sleep(1500);
  const st = await (await fetch(`${BASE}/api/show`)).json();
  const ws0 = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const backing = await new Promise((resolve) => ws0.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'backing_state') resolve(m.state);
  }));
  check(backing.status !== 'playing', `offline Play not replayed after reconnect (backing: ${backing.status}, ${st.show.songs.length} songs)`);

  // 4. A Stop stuck in the network and delivered after its deadline is dropped
  const acks = [];
  let status0 = '';
  ws0.on('message', (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === 'command_ack') acks.push(m);
    if (m.type === 'backing_state') status0 = m.state.status;
  });
  // (song 0 was renamed above, so it has no backing files any more: use song 1)
  ws0.send(JSON.stringify({ type: 'backing_play', songId: st.show.songs[1].id, force: true, cmdId: 'p1', deadline: Date.now() + 2500 }));
  for (let i = 0; i < 50 && !acks.some((a) => a.cmdId === 'p1'); i++) await sleep(100);
  await waitFor(() => status0 === 'playing', 20000); // decoding the song in the worker
  ws0.send(JSON.stringify({ type: 'backing_stop', cmdId: 's-late', deadline: Date.now() - 1000 }));
  await sleep(500);
  const now = await new Promise((resolve) => {
    const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    w.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'backing_state') {
        resolve(m.state.status);
        w.close();
      }
    });
  });
  check(acks.some((a) => a.cmdId === 'p1' && a.ok) && acks.some((a) => a.cmdId === 's-late' && !a.ok), 'acks: Play ok, late Stop refused');
  check(now === 'playing', `late Stop ignored, song still playing (${now})`);
  ws0.send(JSON.stringify({ type: 'backing_stop' }));
  ws0.close();

  // 5. Frozen server (TCP up, nothing arrives): the page notices the silence and recovers
  server.kill('SIGSTOP');
  const frozen = await waitFor(() => banner.isVisible(), 20000);
  check(frozen >= 0, `silent (frozen) server detected in ${frozen} ms`);
  server.kill('SIGCONT');
  const thawed = await waitFor(async () => !(await banner.isVisible()), 20000);
  check(thawed >= 0, `recovered ${thawed} ms after the server resumed`);

  // 6. Tablet screen off/on: on wake the page re-checks the link at once
  await stopServer();
  await waitFor(() => banner.isVisible(), 5000);
  await sleep(6000); // backoff now several seconds
  await startServer();
  const t0 = Date.now();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const woke = await waitFor(async () => !(await banner.isVisible()), 10000);
  check(woke >= 0 && woke < 2500, `screen on -> reconnected in ${Date.now() - t0} ms without waiting for the backoff`);
} finally {
  await browser.close();
  server?.kill('SIGKILL');
}
process.exit(failed ? 1 : 0);
