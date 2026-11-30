import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import type { BandDevice } from '@aura18/shared';
import type { DeviceStore } from './deviceStore.js';

export const SESSION_COOKIE = 'aura18_session';
const ONE_YEAR_S = 365 * 24 * 3600;

export function isLocalAddress(addr?: string): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of (header ?? '').split(';')) {
    const part = raw.trim();
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // malformed cookie value: ignore
    }
  }
  return out;
}

/** HttpOnly + SameSite=Strict: scripts can't read it and other sites can't send it */
export function sessionCookie(deviceId: string, token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(`${deviceId}:${token}`)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ONE_YEAR_S}`;
}

export function readSession(req: IncomingMessage): { deviceId?: string; token?: string } {
  const raw = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!raw) return {};
  const i = raw.indexOf(':');
  if (i <= 0) return {};
  return { deviceId: raw.slice(0, i), token: raw.slice(i + 1) };
}

export interface Caller {
  /** The main PC (browser on the same machine as the server): full control */
  isLocal: boolean;
  /** Device proven by its session token (any status) */
  device?: BandDevice;
}

export function resolveCaller(req: IncomingMessage, devices: DeviceStore): Caller {
  const isLocal = isLocalAddress(req.socket.remoteAddress);
  const { deviceId, token } = readSession(req);
  return { isLocal, device: devices.authenticate(deviceId, token) };
}

export type AccessLevel = 'public' | 'member' | 'engineer' | 'admin';

export function callerLevel(c: Caller): AccessLevel {
  if (c.isLocal) return 'admin';
  const d = c.device;
  if (!d || d.status !== 'approved') return 'public';
  if (d.role === 'admin') return 'admin';
  if (d.role === 'engineer') return 'engineer';
  return 'member';
}

const RANK: Record<AccessLevel, number> = { public: 0, member: 1, engineer: 2, admin: 3 };

/**
 * REST access rules, first match wins. Anything not listed needs the engineer level, so a new
 * endpoint is protected by default.
 */
const RULES: Array<[method: string, path: RegExp, level: AccessLevel]> = [
  ['GET', /^\/api\/auth\/me$/, 'public'],
  ['POST', /^\/api\/auth\/join$/, 'public'],
  ['GET', /^\/api\/health$/, 'public'],
  // Band management, PIN, API keys and full backups: admin only
  ['*', /^\/api\/devices(\/|$)/, 'admin'],
  ['*', /^\/api\/backup\//, 'admin'],
  // Profiles restore the whole setup, device roles included
  ['*', /^\/api\/profiles(\/|$)/, 'admin'],
  ['*', /^\/api\/ai\/config$/, 'admin'],
  // What musicians use on stage (stand, setlist leader, sampler pads, listening back)
  ['GET', /^\/api\/(show|sampler|lighting|panels|state|snapshots|recorder)$/, 'member'],
  ['GET', /^\/api\/sequences\/[^/]+$/, 'member'],
  ['GET', /^\/api\/show\/songs\/[^/]+\/pdf$/, 'member'],
  ['GET', /^\/api\/recorder\/audio\//, 'member'],
  ['PUT', /^\/api\/show\/songs\/[^/]+\/annotations$/, 'member'],
  ['POST', /^\/api\/show\/activate$/, 'member'],
  ['POST', /^\/api\/sampler\/trigger\/[^/]+$/, 'member'],
];

export function requiredLevel(method: string, path: string): AccessLevel {
  for (const [m, re, level] of RULES) {
    if ((m === '*' || m === method) && re.test(path)) return level;
  }
  return 'engineer';
}

export function apiAccessMiddleware(devices: DeviceStore) {
  return (req: Request, res: Response, next: NextFunction) => {
    const path = req.originalUrl.split('?')[0];
    if (!path.startsWith('/api/')) return next();
    const need = requiredLevel(req.method, path);
    const have = callerLevel(resolveCaller(req, devices));
    if (RANK[have] >= RANK[need]) return next();
    res.status(have === 'public' ? 401 : 403).json({
      error:
        have === 'public'
          ? 'Dispositivo non autorizzato: collegati alla band con il PIN.'
          : 'Questo dispositivo non ha i permessi per questa operazione.',
    });
  };
}

/** PIN brute-force guard: 5 wrong PINs from one address lock it out for 60 s */
export class JoinRateLimiter {
  private fails = new Map<string, { count: number; until: number }>();
  constructor(
    private maxFails = 5,
    private lockMs = 60_000,
  ) {}

  public lockedForMs(ip: string, now = Date.now()): number {
    const f = this.fails.get(ip);
    return f && f.until > now ? f.until - now : 0;
  }

  public recordFailure(ip: string, now = Date.now()): void {
    const f = this.fails.get(ip) ?? { count: 0, until: 0 };
    f.count += 1;
    if (f.count >= this.maxFails) {
      f.until = now + this.lockMs;
      f.count = 0;
    }
    this.fails.set(ip, f);
  }

  public recordSuccess(ip: string): void {
    this.fails.delete(ip);
  }
}
