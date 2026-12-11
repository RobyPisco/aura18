import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const supervisor = path.join(path.dirname(fileURLToPath(import.meta.url)), 'supervisor.ts');

/** Runs the supervisor (through tsx) on a fake server script */
function runSupervisor(entryCode: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura18-sup-'));
  const entry = path.join(dir, 'server.mjs');
  fs.writeFileSync(entry, entryCode);
  const p = spawn(process.execPath, ['--import', 'tsx', supervisor], {
    env: { ...process.env, AURA18_SERVER_ENTRY: entry, AURA18_RESTART_DELAY_MS: '50', RUNS_FILE: path.join(dir, 'runs.txt') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  const exited = new Promise<number | null>((r) => p.on('exit', (c) => r(c)));
  const runs = () => (fs.existsSync(path.join(dir, 'runs.txt')) ? fs.readFileSync(path.join(dir, 'runs.txt'), 'utf8').trim().split('\n') : []);
  return { p, exited, runs, out: () => out };
}

test('Supervisor: a crashed or killed server is restarted; a clean exit (code 0) is not', async () => {
  // Run 1 throws, run 2 is killed with SIGKILL (like kill -9 / Task Manager), run 3 exits cleanly
  const s = runSupervisor(`
    import fs from 'node:fs';
    fs.appendFileSync(process.env.RUNS_FILE, Date.now() + ' ' + (process.env.AURA18_RESTARTED ?? '-') + '\\n');
    const n = fs.readFileSync(process.env.RUNS_FILE, 'utf8').trim().split('\\n').length;
    if (n === 1) throw new Error('boom');
    if (n === 2) process.kill(process.pid, 'SIGKILL');
    process.exit(0);
  `);
  assert.equal(await s.exited, 0, s.out());
  const runs = s.runs();
  assert.equal(runs.length, 3, s.out());
  assert.deepEqual(runs.map((r) => r.split(' ')[1]), ['-', '1', '2'], 'the restarted server knows it was restarted');
  const t = runs.map((r) => Number(r.split(' ')[0]));
  console.log(`supervisor: crash -> next start ${t[1] - t[0]} ms, kill -9 -> next start ${t[2] - t[1]} ms (restart delay 50 ms + Node start)`);
  assert.ok(t[2] - t[1] < 2000);
});

test('Supervisor: asked to stop, it stops the server and does not restart it', async () => {
  const s = runSupervisor(`
    import fs from 'node:fs';
    fs.appendFileSync(process.env.RUNS_FILE, Date.now() + '\\n');
    process.on('SIGTERM', () => process.exit(0));
    setInterval(() => {}, 1000);
  `);
  while (s.runs().length < 1) await new Promise((r) => setTimeout(r, 20));
  s.p.kill('SIGTERM');
  assert.equal(await s.exited, 0);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s.runs().length, 1, 'not restarted');
});
