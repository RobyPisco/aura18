import dgram from 'node:dgram';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { GEQ_BANDS_31 } from '@aura18/shared';
import {
  decodeOsc,
  encodeOsc,
  parseXr18AutomixBlob,
  parseXr18DynBlob,
  parseXr18MeterBlob,
  parseXr18RtaBlob,
  type OscArg,
} from './oscCodec.js';

export const XR18_PORT = 10024;

export interface DiscoveredMixer {
  ip: string;
  name: string;
  model: string;
  firmware: string;
}

/**
 * Native Behringer X-Air XR18 UDP OSC client.
 * Handles auto-discovery (/xinfo), /xremote keepalive, full 100% parameter sync,
 * UDP ping/packet-loss telemetry, auto-resync on Wi-Fi drop, and /meters/1 + /meters/4.
 */
export class Xr18OscClient extends EventEmitter {
  private socket: dgram.Socket | null = null;
  private targetIp: string | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private meterTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private syncTimers: NodeJS.Timeout[] = [];
  private lastPingSentAt = 0;
  private awaitingPong = false;
  private pingHistory: boolean[] = [];
  private wasOffline = false;

  public start(): void {
    if (this.socket) return;
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = sock;

    sock.on('error', (err) => {
      this.emit('error', err);
    });

    sock.on('message', (msg, rinfo) => {
      const parsed = decodeOsc(msg);
      if (!parsed) return;

      if (parsed.address === '/xinfo') {
        const ip = parsed.args[0]?.type === 's' ? parsed.args[0].value : rinfo.address;
        const name = parsed.args[1]?.type === 's' ? parsed.args[1].value : 'XR18';
        const model = parsed.args[2]?.type === 's' ? parsed.args[2].value : 'XR18';
        const firmware = parsed.args[3]?.type === 's' ? parsed.args[3].value : '';
        if (this.targetIp && rinfo.address === this.targetIp && this.lastPingSentAt > 0) {
          const rtt = Math.max(1, Math.round(Date.now() - this.lastPingSentAt));
          this.awaitingPong = false;
          this.recordPingOutcome(true, rtt);
          if (this.wasOffline) {
            this.wasOffline = false;
            this.send('/xremote');
            this.subscribeLiveMeters();
            this.requestInitialSync();
          }
        }
        this.emit('discovered', { ip, name, model, firmware } satisfies DiscoveredMixer);
        return;
      }

      if (parsed.address === '/meters/1' && parsed.args[0]?.type === 'b') {
        const levels = parseXr18MeterBlob(parsed.args[0].value);
        this.emit('meters1', levels);
        return;
      }

      if (parsed.address === '/meters/4' && parsed.args[0]?.type === 'b') {
        const rta = parseXr18RtaBlob(parsed.args[0].value);
        this.emit('meters4', rta);
        return;
      }

      if (parsed.address === '/meters/6' && parsed.args[0]?.type === 'b') {
        this.emit('meters6', parseXr18DynBlob(parsed.args[0].value));
        return;
      }

      if (parsed.address === '/meters/7' && parsed.args[0]?.type === 'b') {
        this.emit('meters7', parseXr18AutomixBlob(parsed.args[0].value));
        return;
      }

      this.emit('osc', parsed, rinfo.address);
    });

    sock.bind(0, () => {
      try {
        sock.setBroadcast(true);
      } catch {
        // Ignore on platforms restricting broadcast
      }
    });
  }

  private recordPingOutcome(ok: boolean, rttMs?: number): void {
    this.pingHistory.push(ok);
    if (this.pingHistory.length > 20) this.pingHistory.shift();
    const lost = this.pingHistory.filter((x) => !x).length;
    const lossPct = Math.round((lost / this.pingHistory.length) * 100);
    this.emit('telemetry', { ok, pingMs: rttMs, packetLossPct: lossPct });
  }

  public discover(): void {
    if (!this.socket) this.start();
    const pkt = encodeOsc('/xinfo');
    const targets = new Set<string>(['255.255.255.255']);

    // Compute directed subnet broadcast (e.g. 192.168.8.255) for EVERY local IPv4 NIC on Windows!
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const net of list ?? []) {
        if (net.family === 'IPv4' && !net.internal && net.address && net.netmask) {
          const ipParts = net.address.split('.').map(Number);
          const maskParts = net.netmask.split('.').map(Number);
          if (ipParts.length === 4 && maskParts.length === 4) {
            const bcast = ipParts.map((b, i) => (b | (~maskParts[i] & 0xff)) >>> 0).join('.');
            targets.add(bcast);
          }
        }
      }
    }

    for (const addr of targets) {
      try {
        this.socket?.send(pkt, XR18_PORT, addr);
      } catch {
        // Ignore network errors on disconnected adapters
      }
    }
  }

  private subscribeLiveMeters(): void {
    this.send('/meters', [{ type: 's', value: '/meters/1' }]);
    this.send('/meters', [{ type: 's', value: '/meters/4' }]);
    this.send('/meters', [{ type: 's', value: '/meters/6' }]);
    this.send('/meters', [{ type: 's', value: '/meters/7' }]);
  }

  public connect(ip: string, syncDirection: 'pull' | 'push' = 'pull'): void {
    if (!this.socket) this.start();
    this.clearTimers();
    this.targetIp = ip;
    this.pingHistory = [];
    this.wasOffline = false;

    this.lastPingSentAt = Date.now();
    this.awaitingPong = true;
    this.send('/xinfo');
    this.send('/xremote');
    this.subscribeLiveMeters();
    if (syncDirection === 'pull') {
      this.requestInitialSync();
    } else {
      this.emit('ready_for_push');
    }

    this.keepAliveTimer = setInterval(() => {
      if (this.targetIp) this.send('/xremote');
    }, 7500);

    this.meterTimer = setInterval(() => {
      if (this.targetIp) this.subscribeLiveMeters();
    }, 6500);

    // UDP Ping & Wi-Fi Reconnect Watchdog every 2.5s
    this.pingTimer = setInterval(() => {
      if (!this.targetIp) return;
      if (this.awaitingPong) {
        this.recordPingOutcome(false);
        this.wasOffline = true;
      }
      this.lastPingSentAt = Date.now();
      this.awaitingPong = true;
      this.send('/xinfo');
    }, 2500);
  }

  private clearTimers(): void {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    if (this.meterTimer) clearInterval(this.meterTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const t of this.syncTimers) clearTimeout(t);
    this.syncTimers = [];
    this.keepAliveTimer = null;
    this.meterTimer = null;
    this.pingTimer = null;
  }

  public disconnect(): void {
    this.targetIp = null;
    this.sendHigh = [];
    this.sendLow = [];
    this.clearTimers();
  }

  /**
   * Outgoing OSC is paced with a token bucket: the XR18 silently drops UDP packets that arrive
   * in a big burst (a template sent ~40 at once lost two). At most BURST packets leave
   * back-to-back, then RATE_PER_MS on average (~1200/s, the pace the full sync was tuned to).
   * Time-based, so coarse Windows timers (~15 ms) don't slow it down.
   *
   * Two lanes: writes and connection keepalives go first; bulk queries (full sync, read-back)
   * wait, so a musician's fader is never stuck behind a 2600-query sync.
   */
  public static readonly BURST = 16;
  public static readonly RATE_PER_MS = 1.2;
  public static readonly PUMP_MS = 4;
  private sendHigh: Array<{ buf: Buffer; ip: string }> = [];
  private sendLow: Array<{ buf: Buffer; ip: string }> = [];
  private tokens = Xr18OscClient.BURST;
  private lastRefill = performance.now();
  private pumpTimer: NodeJS.Timeout | null = null;

  public send(address: string, args: OscArg[] = []): void {
    if (!this.socket || !this.targetIp) return;
    const item = { buf: encodeOsc(address, args), ip: this.targetIp };
    const bulkQuery = args.length === 0 && address !== '/xinfo' && address !== '/xremote';
    (bulkQuery ? this.sendLow : this.sendHigh).push(item);
    this.pump();
  }

  private pump(): void {
    const now = performance.now();
    this.tokens = Math.min(Xr18OscClient.BURST, this.tokens + (now - this.lastRefill) * Xr18OscClient.RATE_PER_MS);
    this.lastRefill = now;
    while (this.tokens >= 1) {
      const p = this.sendHigh.shift() ?? this.sendLow.shift();
      if (!p) break;
      try {
        this.socket?.send(p.buf, XR18_PORT, p.ip);
      } catch {
        // socket closed meanwhile
      }
      this.tokens -= 1;
    }
    if ((this.sendHigh.length || this.sendLow.length) && !this.pumpTimer) {
      this.pumpTimer = setTimeout(() => {
        this.pumpTimer = null;
        this.pump();
      }, Xr18OscClient.PUMP_MS);
    }
  }

  /** Packets still waiting to go out (tests / diagnostics) */
  public get pendingSends(): number {
    return this.sendHigh.length + this.sendLow.length;
  }

  /**
   * Full 100% XR18 Hardware State Query:
   * Channels 1..16 (Preamp, EQ, Gate, Dyn, Sends 1..10, Groups, Insert),
   * Aux 17/18, FX Returns 1..4, Buses 1..6 (6-band PEQ + 31-band GEQ + Dyn),
   * FX Slots 1..4, Main LR (PEQ + GEQ + Dyn), DCAs, Links, Solo & 64 HW Snapshots.
   */
  public requestInitialSync(): void {
    for (const t of this.syncTimers) clearTimeout(t);
    this.syncTimers = [];

    const queries: string[] = [];

    // 1. Channels 01..16
    for (let i = 1; i <= 16; i++) {
      const pad = String(i).padStart(2, '0');
      const ch = `/ch/${pad}`;
      queries.push(
        `${ch}/config/name`,
        `${ch}/config/color`,
        `${ch}/mix/fader`,
        `${ch}/mix/pan`,
        `${ch}/mix/on`,
        `/headamp/${pad}/gain`,
        `/headamp/${pad}/phantom`,
        `${ch}/preamp/invert`,
        `${ch}/preamp/hpon`,
        `${ch}/preamp/hpf`,
        `${ch}/preamp/rtnsw`,
        `${ch}/eq/on`,
        `${ch}/gate/on`,
        `${ch}/gate/mode`,
        `${ch}/gate/thr`,
        `${ch}/gate/range`,
        `${ch}/gate/attack`,
        `${ch}/gate/hold`,
        `${ch}/gate/release`,
        `${ch}/gate/keysrc`,
        `${ch}/gate/filter/on`,
        `${ch}/gate/filter/type`,
        `${ch}/gate/filter/f`,
        `${ch}/dyn/on`,
        `${ch}/dyn/mode`,
        `${ch}/dyn/thr`,
        `${ch}/dyn/ratio`,
        `${ch}/dyn/knee`,
        `${ch}/dyn/mgain`,
        `${ch}/dyn/attack`,
        `${ch}/dyn/hold`,
        `${ch}/dyn/release`,
        `${ch}/dyn/mix`,
        `${ch}/dyn/keysrc`,
        `${ch}/dyn/filter/on`,
        `${ch}/dyn/filter/type`,
        `${ch}/dyn/filter/f`,
        `${ch}/grp/dca`,
        `${ch}/grp/mute`,
        `${ch}/insert/on`,
        `${ch}/insert/sel`,
        `${ch}/automix/group`,
        `${ch}/automix/weight`,
      );
      for (let b = 1; b <= 4; b++) {
        queries.push(`${ch}/eq/${b}/type`, `${ch}/eq/${b}/f`, `${ch}/eq/${b}/g`, `${ch}/eq/${b}/q`);
      }
      for (let s = 1; s <= 10; s++) {
        const sPad = String(s).padStart(2, '0');
        queries.push(`${ch}/mix/${sPad}/level`, `${ch}/mix/${sPad}/tap`);
        if (s <= 6) queries.push(`${ch}/mix/${sPad}/pan`);
      }
    }

    // 2. Aux 17/18 & FX Returns 1..4
    const rtnPrefixes = ['/rtn/aux', '/rtn/1', '/rtn/2', '/rtn/3', '/rtn/4'];
    for (const p of rtnPrefixes) {
      queries.push(`${p}/config/name`, `${p}/config/color`, `${p}/mix/fader`, `${p}/mix/pan`, `${p}/mix/on`, `${p}/eq/on`);
      for (let b = 1; b <= 4; b++) {
        queries.push(`${p}/eq/${b}/type`, `${p}/eq/${b}/f`, `${p}/eq/${b}/g`, `${p}/eq/${b}/q`);
      }
      const maxSends = p === '/rtn/aux' ? 10 : 6;
      for (let s = 1; s <= maxSends; s++) {
        const sPad = String(s).padStart(2, '0');
        queries.push(`${p}/mix/${sPad}/level`);
        if (s <= 6) queries.push(`${p}/mix/${sPad}/pan`);
      }
    }

    // 3. Buses 1..6 + Main LR (6-band PEQ + 31-band GEQ + Dyn)
    const masterPrefixes = ['/bus/1', '/bus/2', '/bus/3', '/bus/4', '/bus/5', '/bus/6', '/lr'];
    for (const p of masterPrefixes) {
      queries.push(
        `${p}/config/name`,
        `${p}/config/color`,
        `${p}/mix/fader`,
        `${p}/mix/pan`,
        `${p}/mix/on`,
        `${p}/eq/on`,
        `${p}/eq/mode`,
        `${p}/dyn/on`,
        `${p}/dyn/thr`,
        `${p}/dyn/ratio`,
        `${p}/dyn/mgain`,
        `${p}/insert/on`,
        `${p}/insert/sel`,
      );
      for (let b = 1; b <= 6; b++) {
        queries.push(`${p}/eq/${b}/type`, `${p}/eq/${b}/f`, `${p}/eq/${b}/g`, `${p}/eq/${b}/q`);
      }
      for (const geq of GEQ_BANDS_31) {
        queries.push(`${p}/geq/${geq.oscKey}`);
      }
    }

    // 4. FX Rack 1..4 (query all 64 params so Stereo/Dual GEQ & TruEQ 31+31 bands sync 100%)
    for (let fx = 1; fx <= 4; fx++) {
      queries.push(`/fx/${fx}/type`, `/fx/${fx}/insert`);
      for (let par = 1; par <= 64; par++) {
        queries.push(`/fx/${fx}/par/${String(par).padStart(2, '0')}`);
      }
    }

    // 5. DCAs, Mute Groups, Stereo Links, Solo Switches & 64 HW Snapshots
    for (let d = 1; d <= 4; d++) {
      queries.push(`/dca/${d}/config/name`, `/dca/${d}/config/color`, `/dca/${d}/fader`, `/dca/${d}/on`, `/config/mute/${d}`);
    }
    for (let i = 1; i <= 15; i += 2) {
      queries.push(`/config/chlink/${i}-${i + 1}`);
    }
    for (let i = 1; i <= 5; i += 2) {
      queries.push(`/config/buslink/${i}-${i + 1}`);
    }
    queries.push(
      '/config/solo/level',
      '/config/solo/chmode',
      '/config/solo/busmode',
      '/config/solo/dim',
      '/config/solo/mono',
      '/config/linkcfg/hadly',
      '/config/linkcfg/eq',
      '/config/linkcfg/dyn',
      '/config/linkcfg/fdrmute',
      '/-snap/index',
    );
    for (const sw of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 19, 20, 21, 22, 40, 41, 42, 43, 44, 45, 50, 51, 52, 53, 54]) {
      queries.push(`/-stat/solosw/${String(sw).padStart(2, '0')}`);
    }
    for (let sn = 1; sn <= 64; sn++) {
      queries.push(`/-snap/${String(sn).padStart(2, '0')}/name`);
    }

    // 6. Hardware Output Routing Matrix (Aux 1..6, USB 1..18, P16 1..16, Main 1..2)
    for (let a = 1; a <= 6; a++) {
      const pad = String(a).padStart(2, '0');
      queries.push(`/routing/aux/${pad}/src`, `/routing/aux/${pad}/pos`);
    }
    for (let u = 1; u <= 18; u++) {
      const pad = String(u).padStart(2, '0');
      queries.push(`/routing/usb/${pad}/src`, `/routing/usb/${pad}/pos`);
    }
    for (let p = 1; p <= 16; p++) {
      const pad = String(p).padStart(2, '0');
      queries.push(`/routing/p16/${pad}/src`, `/routing/p16/${pad}/pos`);
    }
    queries.push('/routing/main/01/src', '/routing/main/01/pos', '/routing/main/02/src', '/routing/main/02/pos');

    // Pace UDP queries gently (18 queries per 15ms batch) so XR18 embedded CPU processes 100% cleanly
    queries.forEach((q, idx) => {
      const timer = setTimeout(() => this.send(q), Math.floor(idx / 18) * 15);
      this.syncTimers.push(timer);
    });
  }

  public close(): void {
    this.disconnect();
    this.socket?.close();
    this.socket = null;
  }
}
