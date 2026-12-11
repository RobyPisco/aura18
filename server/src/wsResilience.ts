import { WebSocket, type WebSocketServer } from 'ws';

/**
 * Keeping many tablets on a flaky Wi-Fi from hurting the show. Everything here runs on the same
 * thread that feeds the backing tracks, so it must stay cheap and never let memory grow.
 */

/** Above this many unsent bytes a client is "slow": lossy messages (meters) are skipped */
export const SLOW_CLIENT_BYTES = 64 * 1024;
/**
 * Above this a client is hopeless (asleep, out of range with the TCP still up): it is
 * disconnected and gets everything again when it reconnects.
 */
export const DEAD_CLIENT_BYTES = 2 * 1024 * 1024;

/** Messages that are replaced by the next one: safe to skip for a slow client */
export const LOSSY_TYPES = new Set(['meters']);

export interface SendStats {
  skipped: number;
  dropped: number;
}
export const sendStats: SendStats = { skipped: 0, dropped: 0 };

/**
 * Send an already-serialized message without ever queueing without limit.
 * Returns false if it was not sent.
 */
export function sendBounded(ws: WebSocket, payload: string, lossy: boolean): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const queued = ws.bufferedAmount;
  if (queued > DEAD_CLIENT_BYTES) {
    sendStats.dropped++;
    ws.terminate();
    return false;
  }
  if (lossy && queued > SLOW_CLIENT_BYTES) {
    sendStats.skipped++;
    return false;
  }
  ws.send(payload);
  return true;
}

export interface HeartbeatOptions {
  /** Ping and app heartbeat period; a socket silent for two periods is closed */
  intervalMs?: number;
  /** Extra app-level message (e.g. server time) sent with every ping */
  heartbeat?: () => string;
}

const alive = new WeakMap<WebSocket, boolean>();

/**
 * Ping every client; one that did not answer the previous ping is terminated (dead socket:
 * tablet off, Wi-Fi gone). Detects a dead client within 2 x intervalMs. Browsers answer pings
 * by themselves; the app-level heartbeat lets the page notice a dead server too.
 */
export function startHeartbeat(wss: WebSocketServer, opts: HeartbeatOptions = {}): () => void {
  const intervalMs = opts.intervalMs ?? 5000;
  const track = (ws: WebSocket) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    // Any message is a sign of life too (a busy client may answer pings late)
    ws.on('message', () => alive.set(ws, true));
  };
  for (const ws of wss.clients) track(ws);
  wss.on('connection', track);
  const timer = setInterval(() => {
    const hb = opts.heartbeat?.();
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        sendStats.dropped++;
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        // closing
      }
      if (hb) sendBounded(ws, hb, true);
    }
  }, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    wss.off('connection', track);
  };
}

/**
 * A Play/Stop with a deadline that has passed is dropped: it was stuck in a dying connection
 * and doing it now would surprise the band. No deadline (older apps): executed.
 */
export function isExpired(deadline: unknown, now = Date.now()): boolean {
  return typeof deadline === 'number' && Number.isFinite(deadline) && now > deadline;
}
