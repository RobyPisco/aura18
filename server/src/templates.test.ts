import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BandDevice, MonitorTemplate } from '@aura18/shared';
import { MonitorStore, sanitizeTemplate } from './monitorStore.js';
import { DeviceStore } from './deviceStore.js';
import { MixerEngine } from './mixerEngine.js';

const tmp = (name: string) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-tpl-')), name);

const singer: MonitorTemplate = {
  id: 'tpl-voce',
  name: 'Cantante',
  channels: [
    { stripId: 'ch/10', visible: true, editable: true, level: 0.75, on: true },
    { stripId: 'ch/01', visible: true, editable: false, level: 0.5, on: true },
    { stripId: 'ch/05', visible: false, editable: false, level: 0.4, on: false },
  ],
  order: ['ch/10', 'ch/01'],
  me: ['ch/10'],
  canMaster: true,
  canMoreMe: true,
  updatedAt: 0,
};

test('Template sanitizing: bad ids dropped, editable implies visible, levels clamped', () => {
  const t = sanitizeTemplate({
    ...singer,
    name: '  '.padEnd(80, 'x'),
    channels: [
      { stripId: 'ch/10', visible: false, editable: true, level: 7, on: true },
      { stripId: 'bus/1', visible: true, editable: true, level: 0.5, on: true },
      { stripId: '../../x', visible: true, editable: true, level: 0.5, on: true },
      { stripId: 'ch/10', visible: true, editable: true, level: 0.1, on: true },
    ],
    order: ['ch/10', 'lr', 'ch/99'],
  });
  assert.ok(t);
  assert.equal(t!.name.length, 32);
  assert.deepEqual(t!.channels.map((c) => c.stripId), ['ch/10'], 'only valid, de-duplicated sources');
  assert.equal(t!.channels[0].visible, true);
  assert.equal(t!.channels[0].level, 1);
  assert.deepEqual(t!.order, ['ch/10']);
  assert.equal(sanitizeTemplate({ ...singer, id: 'a b' }), null);
});

test('Assigning a template defines the bus rules; apply resets personal layouts of that bus only', () => {
  const ms = new MonitorStore(tmp('monitor.json'));
  assert.ok(ms.saveTemplate(singer));
  ms.setLayout('dev-a', 0, { order: ['ch/02'], hidden: [] });
  ms.setLayout('dev-a', 1, { order: ['ch/03'], hidden: [] });
  assert.equal(ms.getBusRules(0), null, 'no template, no restriction');

  assert.ok(ms.assignTemplate(0, 'tpl-voce', true));
  assert.deepEqual(ms.getBusRules(0), { visible: ['ch/10', 'ch/01'], editable: ['ch/10'], canMaster: true, canMoreMe: true });
  assert.equal(ms.getState().layouts['dev-a']['0'], undefined, 'bus 1 layout reset');
  assert.deepEqual(ms.getState().layouts['dev-a']['1'].order, ['ch/03'], 'other bus untouched');

  assert.equal(ms.assignTemplate(0, 'missing', false), false);
  ms.deleteTemplate('tpl-voce');
  assert.equal(ms.getBusRules(0), null, 'deleting the template frees the bus');
  assert.equal(ms.getState().buses[0].templateId, null);
});

test('Musicians can only touch what the template allows (enforced server-side)', () => {
  const ds = new DeviceStore(tmp('devices.json'));
  const dev: BandDevice = { id: 'm', name: 'Voce', status: 'approved', role: 'monitor_bus', assignedBus: 0, createdAt: 0, lastSeenAt: 0 };
  const rules = { visible: ['ch/10', 'ch/01'], editable: ['ch/10'], canMaster: false, canMoreMe: true };
  const rulesFor = (b: number) => (b === 0 ? rules : null);
  const set = (stripId: string, p: string) => ds.canExecute(false, dev, { type: 'set_param', stripId, path: p, value: 0.5 }, rulesFor);
  assert.equal(set('ch/10', 'sends.0.level'), true, 'editable channel');
  assert.equal(set('ch/01', 'sends.0.level'), false, 'visible but locked');
  assert.equal(set('ch/05', 'sends.0.on'), false, 'hidden channel');
  assert.equal(set('bus/1', 'fader'), false, 'mix volume locked by template');
  // engineer is never restricted
  assert.equal(ds.canExecute(false, { ...dev, role: 'engineer' }, { type: 'set_param', stripId: 'ch/05', path: 'sends.0.level', value: 0 }, rulesFor), true);
});

test('Applying a template writes its starting mix to the bus', () => {
  const e = new MixerEngine();
  e.setParam('ch/05', 'sends.0.level', 0.6, undefined, false);
  const ch2Before = e.getState().channels[1].sends![0].level;
  const ch10OtherBusBefore = e.getState().channels[9].sends![1].level;
  e.applyMonitorTemplate(0, { ...singer, masterLevel: 0.7 });
  const st = e.getState();
  assert.equal(st.channels[9].sends![0].level, 0.75);
  assert.equal(st.channels[0].sends![0].level, 0.5);
  assert.equal(st.channels[4].sends![0].on, false, 'muted by template');
  assert.equal(st.channels[4].sends![0].level, 0.4, 'muted with its stored level');
  assert.equal(st.buses[0].fader, 0.7);
  assert.equal(st.channels[1].sends![0].level, ch2Before, 'sources not in the template untouched');
  assert.equal(st.channels[9].sends![1].level, ch10OtherBusBefore, 'other buses untouched');
});

test('More mixes on one phone: a musician controls exactly the mixes assigned', async () => {
  const { deviceBuses } = await import('@aura18/shared');
  const ds = new DeviceStore(tmp('devices.json'));
  const r = ds.registerOrRejoin('dev-two00001', 'Tastiere', '1818');
  assert.ok(r.ok);
  ds.update('dev-two00001', { status: 'approved', role: 'monitor_bus', assignedBuses: [4, 1, 4, 9] });
  const dev = ds.get('dev-two00001')!;
  assert.deepEqual(deviceBuses(dev), [1, 4], 'deduplicated, sorted, invalid bus dropped');
  assert.equal(dev.assignedBus, 1);
  const send = (bus: number) => ds.canExecute(false, dev, { type: 'set_param', stripId: 'ch/02', path: `sends.${bus}.level`, value: 0.5 });
  assert.equal(send(1), true);
  assert.equal(send(4), true);
  assert.equal(send(0), false);
  assert.equal(ds.canExecute(false, dev, { type: 'set_param', stripId: 'bus/5', path: 'fader', value: 0.5 }), true);
  assert.equal(ds.canExecute(false, dev, { type: 'set_param', stripId: 'bus/6', path: 'fader', value: 0.5 }), false);

  // Older devices with a single assigned bus keep working
  assert.deepEqual(deviceBuses({ role: 'monitor_bus', assignedBus: 3 }), [3]);
  assert.equal(deviceBuses({ role: 'monitor_all' }), null);
  // An empty list is ignored (a device always keeps at least one mix)
  ds.update('dev-two00001', { assignedBuses: [] });
  assert.deepEqual(deviceBuses(ds.get('dev-two00001')), [1, 4]);
});

test('Ripristina tutto reverts only what AURA changed; Mantieni modifiche sets a new reference', () => {
  const e = new MixerEngine();
  const st = () => e.getState();
  const kick0 = st().channels[0].fader;
  const send0 = st().channels[1].sends![0].level;
  e.setParam('ch/01', 'fader', 0.2);
  e.setParam('ch/02', 'sends.0.level', 0.9);
  e.setParam('ch/02', 'sends.0.level', 0.3); // same param twice: one change, original kept
  assert.equal(e.sessionChangeCount, 2);

  // A change coming from the mixer (another app) is not AURA's: never reverted
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const anyE = e as any;
  st().connection.mode = 'live';
  anyE.oscClient.send = () => {};
  anyE.oscClient.emit('osc', { address: '/ch/03/mix/fader', args: [{ type: 'f', value: 0.11 }] }, '192.168.8.10');
  assert.equal(e.sessionChangeCount, 2);

  e.resetAll();
  assert.equal(st().channels[0].fader, kick0);
  assert.equal(st().channels[1].sends![0].level, send0);
  assert.equal(st().channels[2].fader, 0.11, 'external change untouched');
  assert.equal(e.sessionChangeCount, 0);

  e.setParam('ch/01', 'fader', 0.4);
  e.keepChanges();
  assert.equal(e.sessionChangeCount, 0);
  e.resetAll();
  assert.equal(st().channels[0].fader, 0.4, 'kept change stays after Ripristina tutto');

  // Moving a value back to where it started removes it from the list
  e.setParam('ch/01', 'fader', 0.5);
  e.setParam('ch/01', 'fader', 0.4);
  assert.equal(e.sessionChangeCount, 0);
});

test('Ripristina tutto also undoes a snapshot/profile recall', () => {
  const e = new MixerEngine();
  const before = structuredClone(e.getState());
  const next = structuredClone(before);
  next.channels[4].fader = 0.05;
  next.buses[0].sends = undefined;
  next.channels[4].sends![2].level = 0.99;
  e.applyState(next);
  assert.ok(e.sessionChangeCount >= 2);
  e.resetAll();
  assert.equal(e.getState().channels[4].fader, before.channels[4].fader);
  assert.equal(e.getState().channels[4].sends![2].level, before.channels[4].sends![2].level);
});

test('Annulla: everyone undoes only their own changes, with a readable description', () => {
  const e = new MixerEngine();
  const st = () => e.getState();
  const kick0 = st().channels[0].fader;
  const send0 = st().channels[1].sends![0].level;
  e.undoOwner = 'pc:main';
  e.setParam('ch/01', 'fader', 0.2);
  e.undoOwner = 'dev:voce';
  e.setParam('ch/02', 'sends.0.level', 0.3); // a musician, afterwards
  e.undoOwner = 'system';

  assert.deepEqual(e.undoInfo('pc:main'), { count: 1, label: `${st().channels[0].name}: volume` });
  assert.equal(e.undoInfo('dev:voce').label, `${st().channels[1].name}: invio a ${st().buses[0].name}`);

  e.undo('pc:main'); // the engineer's undo must NOT touch the musician's later change
  assert.equal(st().channels[0].fader, kick0);
  assert.equal(st().channels[1].sends![0].level, 0.3);
  assert.equal(e.undoInfo('pc:main').count, 0);
  assert.equal(e.undoInfo('dev:voce').count, 1);

  e.undo('dev:voce');
  assert.equal(st().channels[1].sends![0].level, send0);
  e.undo('dev:voce'); // nothing left: no-op
});
