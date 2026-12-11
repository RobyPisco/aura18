/**
 * AURA 18 supervisor: starts the server and, if it dies unexpectedly (crash, killed from the
 * Task Manager...), starts it again at once, so the band can resume the song in a few seconds.
 *
 *   node dist/supervisor.js        (what "npm start" and the Windows launchers run)
 *
 * Not restarted: a clean exit (code 0: Ctrl+C, "Ferma AURA 18", or "AURA is already running"),
 * or when the supervisor itself is asked to stop. Everything the server prints goes to the same
 * console / server.log, so the crash's error stays in the log.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = process.env.AURA18_SERVER_ENTRY || path.join(here, 'index.js');

/**
 * Restart after this pause. Only a server dying soon after starting (a crash loop, e.g. a damaged
 * file read at start-up) slows down to one try every few seconds; a crash after it ran for a
 * while is always restarted at once.
 */
const RESTART_DELAY_MS = Number(process.env.AURA18_RESTART_DELAY_MS ?? 150);
const QUICK_DEATH_MS = 5_000;
const LOOP_WINDOW_MS = 60_000;
const LOOP_MAX = 5;
const LOOP_DELAY_MS = 5_000;

let child: ChildProcess | null = null;
let stopping = false;
let restarts = 0;
const recentCrashes: number[] = [];

const log = (m: string) => console.log(`[AURA 18 supervisore ${new Date().toISOString()}] ${m}`);

function run(): void {
  const env: NodeJS.ProcessEnv = { ...process.env, AURA18_SUPERVISED: '1' };
  if (restarts > 0) env.AURA18_RESTARTED = String(restarts);
  else delete env.AURA18_RESTARTED;
  const c = spawn(process.execPath, [...process.execArgv, entry, ...process.argv.slice(2)], { stdio: 'inherit', env, windowsHide: true });
  child = c;
  const startedAt = Date.now();
  c.on('error', (e) => log(`avvio non riuscito: ${e.message}`));
  c.on('exit', (code, signal) => {
    if (child === c) child = null;
    if (stopping || code === 0) {
      process.exit(code ?? 0);
      return;
    }
    const now = Date.now();
    if (now - startedAt < QUICK_DEATH_MS) recentCrashes.push(now);
    else recentCrashes.length = 0;
    while (recentCrashes.length && now - recentCrashes[0] > LOOP_WINDOW_MS) recentCrashes.shift();
    const delay = recentCrashes.length > LOOP_MAX ? LOOP_DELAY_MS : RESTART_DELAY_MS;
    log(`il server si è fermato inaspettatamente (${signal ?? `codice ${code}`}): riavvio tra ${delay} ms`);
    restarts++;
    setTimeout(() => {
      if (!stopping) run();
    }, delay);
  });
}

// Asked to stop: no restart. On Windows Ctrl+C / closing the window reach the server directly
// (same console); elsewhere the signal is passed on. If the server does not stop, it is ended.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    if (!child) process.exit(0);
    if (process.platform !== 'win32' && sig !== 'SIGHUP') child.kill(sig);
    setTimeout(() => {
      child?.kill('SIGKILL');
      process.exit(0);
    }, 8000).unref();
  });
}

run();
