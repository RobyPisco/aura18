import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BandDevice, LightingState, MixerState } from '@aura18/shared';
import { ProfileStore, type ProfileIO } from './profileStore.js';
import { createDefaultMixerState } from './xr18/defaultState.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-prof-')), 'profiles.json');

/** In-memory "live setup" to save from / restore to */
function fakeSetup() {
  const live = {
    mixer: createDefaultMixerState() as MixerState,
    monitor: { buses: [{ protectFromSnapshots: true, templateId: null }], templates: [] as never[] },
    devices: [
      { id: 'dev-a', name: 'Voce', status: 'approved', role: 'monitor_bus', assignedBus: 0, createdAt: 0, lastSeenAt: 0 },
    ] as BandDevice[],
    lighting: { lighting: { masterDimmer: 0.8 } as LightingState, panels: [], midiDevices: [] } as ReturnType<ProfileIO['getLighting']>,
    applied: [] as string[],
  };
  const io: ProfileIO = {
    getMixer: () => live.mixer,
    applyMixer: (s) => {
      live.mixer = s;
      live.applied.push('mixer');
    },
    getMonitor: () => live.monitor,
    applyMonitor: (c) => {
      live.monitor = c as never;
      live.applied.push('monitor');
    },
    getDevices: () => live.devices,
    applyDevice: (d) => {
      const dev = live.devices.find((x) => x.id === d.id)!;
      Object.assign(dev, { role: d.role, assignedBus: d.assignedBus, assignedBuses: d.assignedBuses });
      live.applied.push(`device:${d.id}`);
    },
    getLighting: () => live.lighting,
    applyLighting: (l) => {
      live.lighting = l;
      live.applied.push('lighting');
    },
  };
  return { live, io };
}

test('A profile saves the whole setup and restores only the chosen parts', () => {
  const store = new ProfileStore(tmp());
  const { live, io } = fakeSetup();
  live.mixer.channels[0].fader = 0.31;
  const saved = store.create('Festival', io);
  assert.ok(saved);
  assert.deepEqual(saved!.parts, { mixer: true, monitor: true, devices: true, lighting: true });

  // Change everything, then restore only mixer + devices
  live.mixer = createDefaultMixerState();
  live.devices[0].role = 'monitor_all';
  live.lighting = { lighting: { masterDimmer: 0.1 } as LightingState, panels: [], midiDevices: [] };
  const done = store.load(saved!.id, { mixer: true, devices: true }, io);
  assert.deepEqual(done, { mixer: true, monitor: false, devices: true, lighting: false });
  assert.equal(live.mixer.channels[0].fader, 0.31);
  assert.equal(live.devices[0].role, 'monitor_bus');
  assert.equal(live.lighting.lighting.masterDimmer, 0.1, 'lighting not requested: untouched');
});

test('Profiles never contain PIN, session codes or a running solo; unknown devices are skipped', () => {
  const file = tmp();
  const store = new ProfileStore(file);
  const { live, io } = fakeSetup();
  live.mixer.monitorSolo = [{ stripId: 'ch/01', restore: {} }, null, null, null, null, null];
  const saved = store.create('Pub', io)!;
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('monitorSolo'));
  assert.ok(!/"pin"|token/i.test(raw));

  live.devices = []; // the device is gone
  live.applied = [];
  store.load(saved.id, { devices: true }, io);
  assert.deepEqual(live.applied, [], 'nothing applied to a device that no longer exists');
});

test('Rename, overwrite and delete; survives a restart', () => {
  const file = tmp();
  const store = new ProfileStore(file);
  const { live, io } = fakeSetup();
  const p = store.create('Prova', io)!;
  assert.equal(store.rename(p.id, '  Teatro  ')!.name, 'Teatro');
  live.mixer.channels[2].fader = 0.66;
  store.overwrite(p.id, io);
  const reopened = new ProfileStore(file);
  assert.equal(reopened.list()[0].name, 'Teatro');
  assert.equal(reopened.get(p.id)!.mixer!.channels[2].fader, 0.66);
  assert.equal(reopened.remove(p.id), true);
  assert.equal(reopened.list().length, 0);
});
