import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { DEAD_CLIENT_BYTES, SLOW_CLIENT_BYTES, isExpired, sendBounded, startHeartbeat } from './wsResilience.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function wsPair(): Promise<{ wss: WebSocketServer; url: string; close: () => Promise<void> }> {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    wss,
    url,
    close: async () => {
      for (const c of wss.clients) c.terminate();
      wss.close();
      await new Promise((r) => server.close(r));
    },
  };
}

const open = (url: string) =>
  new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });

test('Simulated sound card: no dropout when the main thread is free, dropouts when it stalls longer than the queue', async () => {
  process.env.AURA18_SIM_QUEUE = '10';
  const { SimulatedAudioSink } = await import('./backing/simSink.js');
  const sink = new SimulatedAudioSink();
  const frame = new Float32Array(960);
  let n = 0;
  sink.start(() => (n++ < 10_000 ? frame : null), () => undefined, () => undefined);
  await sleep(400);
  assert.equal(sink.stats().underruns, 0, 'free loop: the 10 ms schedule is kept');
  assert.ok(sink.stats().framesPlayed >= 30, `audio clock runs (${sink.stats().framesPlayed} frames)`);
  // Freeze the main thread for 250 ms: a 100 ms queue must run dry
  const until = performance.now() + 250;
  while (performance.now() < until) {
    // busy
  }
  await sleep(100);
  const s = sink.stats();
  sink.stop();
  assert.ok(s.underruns >= 10, `a 250 ms stall is heard (${s.underruns} underruns)`);
  assert.equal(s.minQueued, 0);
  assert.ok(s.loopDelay.maxMs >= 200, `event-loop lag measured (${s.loopDelay.maxMs} ms)`);
});

test('Heartbeat: a client that stops answering is disconnected, a live one keeps the connection and gets the clock', async () => {
  const { wss, url, close } = await wsPair();
  const stop = startHeartbeat(wss, { intervalMs: 100, heartbeat: () => JSON.stringify({ type: 'heartbeat', serverTime: Date.now() }) });
  try {
    const live = await open(url);
    const beats: number[] = [];
    live.on('message', (d) => beats.push(JSON.parse(d.toString()).serverTime));
    const dead = await open(url);
    // A tablet that went to sleep: its socket stops reading, so pings are never answered
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((dead as any)._socket as import('node:net').Socket).pause();
    await sleep(450);
    assert.equal(wss.clients.size, 1, 'the dead client was dropped within 2-3 intervals');
    assert.equal(live.readyState, WebSocket.OPEN);
    assert.ok(beats.length >= 2 && beats.every((t) => Math.abs(t - Date.now()) < 5000), 'heartbeats carry the server time');
    live.terminate();
    dead.terminate();
  } finally {
    stop();
    await close();
  }
});

test('Backpressure: meters are skipped for a slow client, a stuck one is cut off instead of queueing forever', async () => {
  const { wss, url, close } = await wsPair();
  try {
    const connected = new Promise<WebSocket>((r) => wss.once('connection', r));
    const client = await open(url);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((client as any)._socket as import('node:net').Socket).pause();
    const serverSide = await connected;
    const chunk = 'x'.repeat(64 * 1024);
    let sent = 0;
    // Fill the kernel buffers, then the server's own queue, with messages that must not be lost
    while (serverSide.bufferedAmount <= SLOW_CLIENT_BYTES && sent < 2000) {
      assert.ok(sendBounded(serverSide, chunk, false));
      sent++;
    }
    assert.ok(serverSide.bufferedAmount > SLOW_CLIENT_BYTES, 'the client is now slow');
    assert.equal(sendBounded(serverSide, '{"type":"meters"}', true), false, 'meters are skipped');
    assert.equal(serverSide.readyState, WebSocket.OPEN, '... but the client is still connected');
    while (serverSide.readyState === WebSocket.OPEN && sent < 4000) {
      sendBounded(serverSide, chunk, false);
      sent++;
    }
    assert.notEqual(serverSide.readyState, WebSocket.OPEN, 'stuck client disconnected');
    assert.ok(sent * chunk.length < DEAD_CLIENT_BYTES + 64 * 1024 * 1024, 'memory stays bounded');
    client.terminate();
  } finally {
    await close();
  }
});

test('Play/Stop delivered after their deadline are dropped; commands without one still work', () => {
  const now = 1_000_000;
  assert.equal(isExpired(now - 1, now), true);
  assert.equal(isExpired(now + 1500, now), false);
  assert.equal(isExpired(undefined, now), false);
  assert.equal(isExpired('soon', now), false);
});
