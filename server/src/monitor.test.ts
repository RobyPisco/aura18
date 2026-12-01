import test from 'node:test';
import assert from 'node:assert/strict';
import { MixerEngine } from './mixerEngine.js';
import { SnapshotStore } from './snapshotStore.js';
import { DeviceStore } from './deviceStore.js';
import type { BandDevice } from '@aura18/shared';

const sendOn = (e: MixerEngine, stripId: string, bus: number) =>
  [...e.getState().channels, e.getState().aux, ...e.getState().fxReturns].find((s) => s.id === stripId)!.sends![bus]
    .on;

test('Monitor Solo silences only the other sends of that bus and restores them', () => {
  const e = new MixerEngine();
  e.setParam('ch/03', 'sends.1.on', false, undefined, false); // musician had ch3 muted on bus 2
  e.setMonitorSolo(1, 'ch/05');

  assert.equal(sendOn(e, 'ch/05', 1), true);
  assert.equal(sendOn(e, 'ch/01', 1), false);
  assert.equal(sendOn(e, 'aux', 1), false);
  assert.equal(sendOn(e, 'ch/01', 0), true, 'other buses untouched');
  assert.equal(e.getState().monitorSolo?.[1]?.stripId, 'ch/05');

  // Switching the Solo to another channel keeps the original restore map
  e.setMonitorSolo(1, 'ch/03');
  assert.equal(sendOn(e, 'ch/03', 1), true);
  assert.equal(sendOn(e, 'ch/05', 1), false);

  e.setMonitorSolo(1, null);
  assert.equal(sendOn(e, 'ch/01', 1), true);
  assert.equal(sendOn(e, 'ch/05', 1), true);
  assert.equal(sendOn(e, 'ch/03', 1), false, 'original mute restored');
  assert.equal(e.getState().monitorSolo?.[1], null);
});

test('Mute toggled during Solo only changes what will be restored', () => {
  const e = new MixerEngine();
  e.setMonitorSolo(0, 'ch/01');
  assert.equal(e.interceptMonitorSoloSendOn('ch/02', 'sends.0.on', false), true);
  assert.equal(sendOn(e, 'ch/02', 0), false, 'still silenced by Solo');
  assert.equal(e.interceptMonitorSoloSendOn('ch/02', 'sends.1.on', false), false, 'other bus: normal path');
  assert.equal(e.interceptMonitorSoloSendOn('ch/01', 'sends.0.on', false), false, 'soloed strip: real mute');
  e.setMonitorSolo(0, null);
  assert.equal(sendOn(e, 'ch/02', 0), false, 'musician mute kept after Solo');
  assert.equal(sendOn(e, 'ch/04', 0), true);
});

test('Solo keeps the stereo-linked partner audible', () => {
  const e = new MixerEngine();
  e.setStereoLink('ch', 7, true);
  e.setMonitorSolo(2, 'ch/07');
  assert.equal(sendOn(e, 'ch/08', 2), true);
  assert.equal(sendOn(e, 'ch/09', 2), false);
});

test('releaseAllMonitorSolos restores every bus', () => {
  const e = new MixerEngine();
  e.setMonitorSolo(0, 'ch/01');
  e.setMonitorSolo(4, 'aux');
  e.releaseAllMonitorSolos();
  assert.equal(sendOn(e, 'ch/02', 0), true);
  assert.equal(sendOn(e, 'ch/02', 4), true);
  assert.deepEqual(e.getState().monitorSolo, [null, null, null, null, null, null]);
});

test('Monitor tap sets the pickup point of all 16 channels on one bus only', () => {
  const e = new MixerEngine();
  e.setMonitorTap(3, 4);
  assert.ok(e.getState().channels.every((c) => c.sends![3].tap === 4));
  assert.ok(e.getState().channels.every((c) => c.sends![2].tap === 3), 'other buses keep default PreFader (3)');
  const before = e.getState().channels[0].sends![2].tap;
  e.setMonitorTap(9, 1); // invalid bus ignored
  e.setMonitorTap(2, 9 as never); // invalid tap ignored
  assert.equal(e.getState().channels[0].sends![2].tap, before);
});

test('Snapshot recall keeps protected Monitor Buses (sends + bus master)', () => {
  const e = new MixerEngine();
  const store = new SnapshotStore();
  const saved = structuredClone(e.getState());
  saved.channels[0].sends![0].level = 0.1;
  saved.channels[0].sends![1].level = 0.2;
  saved.channels[0].sends![6].level = 0.3; // FX send
  saved.buses[0].fader = 0.05;
  saved.buses[1].fader = 0.06;
  saved.channels[0].fader = 0.07;

  const cur = e.getState();
  const prevBus0Send = cur.channels[0].sends![0].level;
  const prevBus0Fader = cur.buses[0].fader;
  const scope = { fadersMute: true, eq: true, dynamics: true, preamp: false, sends: true, fx: true };
  const merged = store.applyWithScope(cur, saved, scope, [0]);

  assert.equal(merged.channels[0].sends![0].level, prevBus0Send, 'protected bus send kept');
  assert.equal(merged.buses[0].fader, prevBus0Fader, 'protected bus master kept');
  assert.equal(merged.channels[0].sends![1].level, 0.2, 'unprotected bus recalled');
  assert.equal(merged.buses[1].fader, 0.06);
  assert.equal(merged.channels[0].sends![6].level, 0.3, 'FX sends recalled');
  assert.equal(merged.channels[0].fader, 0.07, 'FOH fader recalled');
});

test('Musician permissions for Monitor commands', () => {
  const ds = new DeviceStore();
  const dev: BandDevice = {
    id: 'x',
    name: 'Basso',
    status: 'approved',
    role: 'monitor_bus',
    assignedBus: 2,
    allowedChannels: ['ch/04'],
    createdAt: 0,
    lastSeenAt: 0,
  };
  assert.equal(ds.canExecute(false, dev, { type: 'monitor_solo', busIndex: 2, stripId: 'ch/04' }), false, 'musicians cannot start a solo');
  assert.equal(ds.canExecute(false, dev, { type: 'monitor_solo', busIndex: 2, stripId: null }), true);
  assert.equal(ds.canExecute(false, dev, { type: 'monitor_solo', busIndex: 1, stripId: 'ch/04' }), false);
  assert.equal(ds.canExecute(false, dev, { type: 'monitor_solo', busIndex: 2, stripId: 'ch/05' }), false);
  assert.equal(
    ds.canExecute(false, dev, { type: 'set_monitor_layout', busIndex: 2, layout: { order: [], hidden: [] } }),
    true,
  );
  assert.equal(ds.canExecute(false, dev, { type: 'set_monitor_tap', busIndex: 2, tap: 4 }), false);
  assert.equal(
    ds.canExecute(false, dev, { type: 'set_monitor_bus_config', busIndex: 2, patch: { protectFromSnapshots: false } }),
    false,
  );
  assert.equal(ds.canExecute(false, { ...dev, status: 'pending' }, { type: 'monitor_solo', busIndex: 2, stripId: null }), false);
});

test('Mixer link detection picks the NIC in the mixer subnet (cable vs Wi-Fi)', async () => {
  const { detectLinkToIp, classifyInterfaceName } = await import('./netLink.js');
  const nic = (address: string, netmask = '255.255.255.0') =>
    ({ address, netmask, family: 'IPv4', internal: false, mac: '', cidr: null }) as never;
  const nics = { WiFi: [nic('10.209.164.44')], Ethernet: [nic('192.168.8.2')], 'Ethernet 2': [nic('169.254.1.1', '255.255.0.0')] };
  assert.deepEqual(detectLinkToIp('192.168.8.10', nics), { linkType: 'ethernet', linkInterface: 'Ethernet' });
  assert.deepEqual(detectLinkToIp('10.209.164.9', nics), { linkType: 'wifi', linkInterface: 'WiFi' });
  assert.deepEqual(detectLinkToIp('172.16.0.5', nics), { linkType: 'unknown' });
  assert.equal(classifyInterfaceName('Wi-Fi 2'), 'wifi');
  assert.equal(classifyInterfaceName('wlp2s0'), 'wifi');
  assert.equal(classifyInterfaceName('enp3s0'), 'ethernet');
  assert.equal(classifyInterfaceName('en0'), 'unknown');
});

/** Engine in "live" mode with the UDP client stubbed: returns the OSC messages it would send */
function liveEngine() {
  const e = new MixerEngine();
  const sent: Array<{ address: string; value: unknown }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyE = e as any;
  anyE.oscClient.send = (address: string, args: Array<{ value: unknown }> = []) =>
    sent.push({ address, value: args[0]?.value });
  e.getState().connection.mode = 'live';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const incoming = (address: string, value: number) => anyE.oscClient.emit('osc', { address, args: [{ type: 'f', value }] }, '192.168.8.10');
  return { e, sent, incoming };
}

test('XR18 send mute is written as level -oo and restores the stored level (never grpon)', () => {
  const { e, sent } = liveEngine();
  e.setParam('ch/01', 'sends.0.level', 0.6, undefined, false);
  sent.length = 0;
  e.setParam('ch/01', 'sends.0.on', false);
  assert.deepEqual(sent, [{ address: '/ch/01/mix/01/level', value: 0 }]);
  assert.equal(e.getState().channels[0].sends![0].level, 0.6, 'level kept for unmute');

  sent.length = 0;
  e.setParam('ch/01', 'sends.0.level', 0.7); // fader moved while muted: stays silent
  assert.deepEqual(sent, [{ address: '/ch/01/mix/01/level', value: 0 }]);

  sent.length = 0;
  e.setParam('ch/01', 'sends.0.on', true);
  assert.deepEqual(sent, [{ address: '/ch/01/mix/01/level', value: 0.7 }]);
  assert.ok(sent.every((m) => !m.address.includes('grpon')));
});

test('Monitor Solo on the real XR18 silences the others via level -oo', () => {
  const { e, sent } = liveEngine();
  e.setMonitorSolo(0, 'ch/02');
  const lv = (ch: string) => sent.filter((m) => m.address === `/ch/${ch}/mix/01/level`).at(-1)?.value;
  assert.equal(lv('01'), 0);
  assert.notEqual(lv('02') ?? 'unchanged', 0);
  assert.ok(sent.every((m) => m.address.endsWith('/mix/01/level') || !m.address.includes('/mix/')));
  e.setMonitorSolo(0, null);
  assert.ok((lv('01') as number) > 0, 'level restored on release');
});

test('Incoming XR18 send level: own -oo echo ignored, external raise unmutes', () => {
  const { e, incoming } = liveEngine();
  e.setParam('ch/03', 'sends.1.level', 0.5, undefined, false);
  e.setParam('ch/03', 'sends.1.on', false);
  incoming('/ch/03/mix/02/level', 0);
  assert.equal(e.getState().channels[2].sends![1].on, false);
  assert.equal(e.getState().channels[2].sends![1].level, 0.5);
  incoming('/ch/03/mix/02/level', 0.4);
  assert.equal(e.getState().channels[2].sends![1].on, true);
  assert.equal(e.getState().channels[2].sends![1].level, 0.4);
  incoming('/ch/03/mix/02/grpon', 0); // group enable is not a mute
  assert.equal(e.getState().channels[2].sends![1].on, true);
});

test('Monitor tap writes the real XR18 enum (3 = PRE fader)', () => {
  const { e, sent } = liveEngine();
  e.setMonitorTap(0, 4);
  e.setMonitorTap(0, 3);
  const taps = sent.filter((m) => m.address === '/ch/01/mix/01/tap').map((m) => m.value);
  assert.deepEqual(taps, [4, 3]);
});

test('.scn send taps use the XR18 enum and muted sends export as -oo', async () => {
  const { exportXr18Scn, importXr18Scn } = await import('./xr18/scnCodec.js');
  const { createDefaultMixerState } = await import('./xr18/defaultState.js');
  const st = createDefaultMixerState();
  st.channels[0].sends![0].tap = 3;
  st.channels[0].sends![1].tap = 1;
  st.channels[0].sends![2].on = false;
  const scn = exportXr18Scn(st, 'T');
  assert.match(scn, /\/ch\/01\/mix\/01 OFF \S+ \S+ PRE/);
  assert.match(scn, /\/ch\/01\/mix\/02 OFF \S+ \S+ <-EQ/);
  assert.match(scn, /\/ch\/01\/mix\/03 OFF -oo/);
  const back = importXr18Scn(scn, createDefaultMixerState());
  assert.equal(back.channels[0].sends![0].tap, 3);
  assert.equal(back.channels[0].sends![1].tap, 1);
  assert.equal(back.channels[0].sends![0].on, true);
});

/** In-memory persistence to simulate a server restart */
function memoryPersistence() {
  const mutes = new Map<string, number>();
  let solo: unknown[] = [];
  return {
    mutes,
    getMuted: (k: string) => mutes.get(k),
    setMuted: (k: string, l: number | null) => (l === null ? mutes.delete(k) : mutes.set(k, l)),
    getSolo: () => solo as never,
    setSolo: (s: unknown[]) => (solo = structuredClone(s)),
  };
}

function liveEngineWith(persist: ReturnType<typeof memoryPersistence>) {
  const e = new MixerEngine(persist as never);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyE = e as any;
  anyE.oscClient.send = () => {};
  anyE.oscClient.connect = () => {};
  e.setMode('live', '192.168.8.10');
  const incoming = (address: string, value: number) =>
    anyE.oscClient.emit('osc', { address, args: [{ type: 'f', value }] }, '192.168.8.10');
  return { e, incoming };
}

test('Send mutes survive a server restart (mixer reports -oo, level comes back)', () => {
  const persist = memoryPersistence();
  const a = liveEngineWith(persist);
  a.e.setParam('ch/04', 'sends.2.level', 0.62, undefined, false);
  a.e.setParam('ch/04', 'sends.2.on', false);
  assert.equal(persist.mutes.get('ch/04|2'), 0.62);

  // "Restart": fresh engine, same persistence, mixer sync says level 0
  const b = liveEngineWith(persist);
  b.incoming('/ch/04/mix/03/level', 0);
  const snd = b.e.getState().channels[3].sends![2];
  assert.equal(snd.on, false);
  assert.equal(snd.level, 0.62);

  b.e.setParam('ch/04', 'sends.2.on', true);
  assert.equal(persist.mutes.has('ch/04|2'), false, 'unmute forgets it');
});

test('A send raised elsewhere while the server was off is not re-muted', () => {
  const persist = memoryPersistence();
  persist.setMuted('ch/01|0', 0.5);
  const b = liveEngineWith(persist);
  b.incoming('/ch/01/mix/01/level', 0.7);
  assert.equal(b.e.getState().channels[0].sends![0].on, true);
  assert.equal(b.e.getState().channels[0].sends![0].level, 0.7);
  assert.equal(persist.mutes.has('ch/01|0'), false);
});

test('An active Monitor Solo survives a restart and "back to mix" restores the sends', () => {
  const persist = memoryPersistence();
  const a = liveEngineWith(persist);
  a.e.setParam('ch/02', 'sends.0.level', 0.55, undefined, false);
  a.e.setMonitorSolo(0, 'ch/05');

  const b = liveEngineWith(persist);
  assert.equal(b.e.getState().monitorSolo?.[0]?.stripId, 'ch/05');
  b.incoming('/ch/02/mix/01/level', 0); // silenced by the solo on the mixer
  b.e.setMonitorSolo(0, null);
  assert.equal(b.e.getState().channels[1].sends![0].on, true);
  assert.equal(b.e.getState().channels[1].sends![0].level, 0.55);
});

test('Demo mode never writes mute persistence', () => {
  const persist = memoryPersistence();
  const e = new MixerEngine(persist as never);
  e.setParam('ch/01', 'sends.0.on', false);
  assert.equal(persist.mutes.size, 0);
});

test('Personal group moves members by the same dB (keeps the balance inside the group)', async () => {
  const { moveGroup, groupLevel, dbToFader, faderToDb } = await import('@aura18/shared');
  const levels = [dbToFader(-6), dbToFader(-12), 0 /* -oo stays */];
  assert.equal(groupLevel(levels), dbToFader(-6));
  const up = moveGroup(levels, dbToFader(-2)); // loudest -6 -> -2: +4 dB for all
  assert.ok(Math.abs(faderToDb(up[0]) - -2) < 0.01);
  assert.ok(Math.abs(faderToDb(up[1]) - -8) < 0.01);
  assert.equal(up[2], 0);
  const top = moveGroup(levels, 1); // clamp at +10 keeps others relative
  assert.ok(Math.abs(faderToDb(top[0]) - 10) < 0.01);
  assert.ok(Math.abs(faderToDb(top[1]) - 4) < 0.01);
  const floor = moveGroup(levels, 0); // can't erase the balance: loudest stops at -60
  assert.ok(Math.abs(faderToDb(floor[0]) - -60) < 0.01);
  assert.deepEqual(moveGroup([0, 0], 0.5), [0.5, 0.5], 'all at -oo: raised together');
});

test('Outgoing OSC is paced: a burst never leaves all at once', async () => {
  const { Xr18OscClient } = await import('./xr18/xr18Client.js');
  const c = new Xr18OscClient();
  const out: number[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyC = c as any;
  anyC.socket = { send: () => out.push(Date.now()) };
  anyC.targetIp = '192.168.8.10';
  for (let i = 0; i < 40; i++) c.send(`/ch/01/mix/01/level`, [{ type: 'f', value: i / 40 }]);
  // The bucket refills ~1.2 msg/ms: on a busy machine queuing 40 messages takes a few ms
  assert.ok(out.length >= Xr18OscClient.BURST && out.length <= Xr18OscClient.BURST + 8, `only a short burst goes out immediately (${out.length})`);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(out.length, 40, 'all delivered, in order, shortly after');
  assert.equal(c.pendingSends, 0);
});

test('Read-back: after a change on a monitor bus AURA re-reads that bus from the mixer', async () => {
  const e = new MixerEngine();
  const sent: Array<{ address: string; args: unknown[] }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyE = e as any;
  anyE.oscClient.send = (address: string, args: unknown[] = []) => sent.push({ address, args });
  e.getState().connection.mode = 'live';
  e.setParam('ch/05', 'sends.0.level', 0.4); // user change on bus 1
  e.setParam('ch/06', 'sends.0.on', false);
  await new Promise((r) => setTimeout(r, MixerEngine.READBACK_DELAY_MS + 100));
  const queries = sent.filter((m) => m.args.length === 0).map((m) => m.address);
  assert.ok(queries.includes('/ch/05/mix/01/level'));
  assert.ok(queries.includes('/rtn/aux/mix/01/level'));
  assert.ok(queries.includes('/rtn/4/mix/01/level'));
  assert.ok(queries.includes('/bus/1/mix/fader'));
  assert.ok(!queries.some((q) => q.includes('/mix/02/')), 'only the touched bus');
  assert.equal(queries.filter((q) => q === '/ch/05/mix/01/level').length, 1, 'debounced: one read-back for the burst');

  // A lost command is corrected by the reply: AURA said 0.4, the mixer still has 0.2
  anyE.oscClient.emit('osc', { address: '/ch/05/mix/01/level', args: [{ type: 'f', value: 0.2 }] }, '192.168.8.10');
  assert.equal(e.getState().channels[4].sends![0].level, 0.2);
});

test('OSC lanes: writes overtake a long bulk sync; values from the mixer are not echoed back', async () => {
  const { Xr18OscClient } = await import('./xr18/xr18Client.js');
  const { decodeOsc } = await import('./xr18/oscCodec.js');
  const c = new Xr18OscClient();
  const out: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyC = c as any;
  anyC.socket = { send: (b: Buffer) => out.push(decodeOsc(b)!.address) };
  anyC.targetIp = '192.168.8.10';
  for (let i = 0; i < 300; i++) c.send('/ch/01/config/name'); // bulk queries
  c.send('/ch/05/mix/01/level', [{ type: 'f', value: 0.5 }]); // a musician's fader
  await new Promise((r) => setTimeout(r, 30));
  const writeAt = out.indexOf('/ch/05/mix/01/level');
  assert.ok(writeAt >= 0 && writeAt < 60, `write sent early (position ${writeAt})`);
  c.disconnect();

  const e = new MixerEngine();
  const sent: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyE = e as any;
  anyE.oscClient.send = (a: string) => sent.push(a);
  e.getState().connection.mode = 'live';
  anyE.oscClient.emit('osc', { address: '/ch/03/mix/fader', args: [{ type: 'f', value: 0.33 }] }, '192.168.8.10');
  anyE.oscClient.emit('osc', { address: '/ch/03/mix/02/level', args: [{ type: 'f', value: 0.44 }] }, '192.168.8.10');
  assert.equal(e.getState().channels[2].fader, 0.33);
  assert.equal(e.getState().channels[2].sends![1].level, 0.44);
  assert.deepEqual(sent, [], 'nothing written back to the mixer');
});
