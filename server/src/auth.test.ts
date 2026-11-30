import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DeviceStore } from './deviceStore.js';
import { JoinRateLimiter, callerLevel, parseCookies, requiredLevel } from './auth.js';

const tmpStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-auth-'));
  return new DeviceStore(path.join(dir, 'devices.json'));
};

test('A device is identified only by its secret token, not by its id', () => {
  const ds = tmpStore();
  const r = ds.registerOrRejoin('dev-abc12345', 'Basso', '1818');
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(ds.authenticate('dev-abc12345', r.token)?.id, 'dev-abc12345');
  assert.equal(ds.authenticate('dev-abc12345', 'f'.repeat(64)), undefined);
  assert.equal(ds.authenticate('dev-abc12345', undefined), undefined);
  assert.equal(ds.authenticate('dev-other', r.token), undefined);
});

test('Wrong PIN is refused; invalid device ids are refused', () => {
  const ds = tmpStore();
  const bad = ds.registerOrRejoin('dev-abc12345', 'X', '0000');
  assert.equal(bad.ok, false);
  assert.equal(ds.registerOrRejoin('../../etc', 'X', '1818').ok, false);
});

test('Claiming an approved admin device id without its token resets it to pending musician', () => {
  const ds = tmpStore();
  const first = ds.registerOrRejoin('dev-admin0001', 'Fonico', '1818');
  assert.ok(first.ok);
  ds.update('dev-admin0001', { status: 'approved', role: 'admin' });

  // Same id, same PIN, but no token: someone who copied the id
  const hijack = ds.registerOrRejoin('dev-admin0001', 'Hacker', '1818');
  assert.ok(hijack.ok);
  assert.equal(ds.get('dev-admin0001')?.status, 'pending');
  assert.equal(ds.get('dev-admin0001')?.role, 'monitor_bus');
  if (first.ok) assert.equal(ds.authenticate('dev-admin0001', first.token), undefined, 'old token revoked');
});

test('Rejoining with your own token keeps your status and role', () => {
  const ds = tmpStore();
  const first = ds.registerOrRejoin('dev-own00001', 'Voce', '1818');
  assert.ok(first.ok);
  if (!first.ok) return;
  ds.update('dev-own00001', { status: 'approved', role: 'engineer' });
  const again = ds.registerOrRejoin('dev-own00001', 'Voce', '1818', undefined, first.token);
  assert.ok(again.ok);
  assert.equal(ds.get('dev-own00001')?.status, 'approved');
  assert.equal(ds.get('dev-own00001')?.role, 'engineer');
});

test('Removing a device revokes its token; PATCH ignores invalid values', () => {
  const ds = tmpStore();
  const r = ds.registerOrRejoin('dev-rm000001', 'Tastiere', '1818');
  assert.ok(r.ok);
  ds.update('dev-rm000001', { role: 'superuser' as never, assignedBus: 42 });
  assert.equal(ds.get('dev-rm000001')?.role, 'monitor_bus');
  assert.notEqual(ds.get('dev-rm000001')?.assignedBus, 42);
  ds.remove('dev-rm000001');
  if (r.ok) assert.equal(ds.authenticate('dev-rm000001', r.token), undefined);
});

test('REST access levels: protected by default', () => {
  assert.equal(requiredLevel('GET', '/api/devices'), 'admin');
  assert.equal(requiredLevel('POST', '/api/devices/auth-config'), 'admin');
  assert.equal(requiredLevel('GET', '/api/ai/config'), 'admin');
  assert.equal(requiredLevel('POST', '/api/backup/import'), 'admin');
  assert.equal(requiredLevel('POST', '/api/auth/join'), 'public');
  assert.equal(requiredLevel('GET', '/api/show'), 'member');
  assert.equal(requiredLevel('POST', '/api/show/activate'), 'member');
  assert.equal(requiredLevel('POST', '/api/snapshots/x/recall'), 'engineer');
  assert.equal(requiredLevel('POST', '/api/scn/import'), 'engineer');
  assert.equal(requiredLevel('DELETE', '/api/anything-new'), 'engineer');
});

test('Caller levels', () => {
  const base = { id: 'd', name: 'n', createdAt: 0, lastSeenAt: 0 };
  assert.equal(callerLevel({ isLocal: true }), 'admin');
  assert.equal(callerLevel({ isLocal: false }), 'public');
  assert.equal(callerLevel({ isLocal: false, device: { ...base, status: 'pending', role: 'admin' } }), 'public');
  assert.equal(callerLevel({ isLocal: false, device: { ...base, status: 'approved', role: 'monitor_bus' } }), 'member');
  assert.equal(callerLevel({ isLocal: false, device: { ...base, status: 'approved', role: 'engineer' } }), 'engineer');
});

test('PIN brute force: 5 failures lock the address for a minute', () => {
  const rl = new JoinRateLimiter(5, 60_000);
  for (let i = 0; i < 4; i++) rl.recordFailure('10.0.0.9', 1000);
  assert.equal(rl.lockedForMs('10.0.0.9', 1000), 0);
  rl.recordFailure('10.0.0.9', 1000);
  assert.equal(rl.lockedForMs('10.0.0.9', 1000), 60_000);
  assert.equal(rl.lockedForMs('10.0.0.9', 61_001), 0);
  assert.equal(rl.lockedForMs('10.0.0.10', 1000), 0, 'other addresses unaffected');
});

test('Cookie parsing tolerates junk', () => {
  assert.deepEqual(parseCookies('a=1; aura18_session=dev-1%3Aabc; =x; bad'), { a: '1', aura18_session: 'dev-1:abc' });
  assert.deepEqual(parseCookies(undefined), {});
});
