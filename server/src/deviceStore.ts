import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthConfig, BandDevice, ClientWsMessage, DeviceRole, MonitorBusRules } from '@aura18/shared';
import { deviceBuses, tk } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const DEVICES_FILE = path.join(DATA_DIR, 'devices.json');

interface StoredData {
  auth: AuthConfig;
  devices: BandDevice[];
  /** deviceId -> sha256 of the device's secret session token (never sent to clients) */
  tokens: Record<string, string>;
}

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

export class DeviceStore {
  private data: StoredData = {
    auth: { pin: '1818', requirePin: true },
    devices: [],
    tokens: {},
  };

  constructor(private readonly file: string = DEVICES_FILE) {
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoredData>;
        if (parsed.auth) this.data.auth = parsed.auth;
        if (Array.isArray(parsed.devices)) this.data.devices = parsed.devices;
        if (parsed.tokens && typeof parsed.tokens === 'object') this.data.tokens = parsed.tokens;
      }
    } catch {
      // keep defaults
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
  }

  public getAuth(): AuthConfig {
    return this.data.auth;
  }

  public setAuth(patch: Partial<AuthConfig>): AuthConfig {
    if (patch.pin !== undefined) this.data.auth.pin = String(patch.pin).trim() || '1818';
    if (patch.requirePin !== undefined) this.data.auth.requirePin = Boolean(patch.requirePin);
    this.save();
    return this.data.auth;
  }

  public list(): BandDevice[] {
    return this.data.devices;
  }

  public getPendingCount(): number {
    return this.data.devices.filter((d) => d.status === 'pending').length;
  }

  public get(id: string): BandDevice | undefined {
    return this.data.devices.find((d) => d.id === id);
  }

  public touch(id: string, ip?: string): void {
    const dev = this.get(id);
    if (!dev) return;
    dev.lastSeenAt = Date.now();
    if (ip) dev.ip = ip;
  }

  /**
   * Identify a device from its id + secret token (from the session cookie).
   * The bare deviceId is NOT proof of identity: ids are visible to admins and in URLs.
   */
  public authenticate(deviceId: string | undefined, token: string | undefined): BandDevice | undefined {
    if (!deviceId || !token) return undefined;
    const stored = this.data.tokens[deviceId];
    if (!stored) return undefined;
    const a = Buffer.from(stored, 'hex');
    const b = Buffer.from(hashToken(token), 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return undefined;
    return this.get(deviceId);
  }

  /**
   * Join with the band PIN. Always issues a fresh secret token (returned once, stored hashed).
   * Re-claiming an existing device id WITHOUT its current token (someone who learned the id)
   * puts it back to "pending" with musician rights, so the engineer must approve it again.
   */
  public registerOrRejoin(
    deviceId: string,
    name: string,
    pin: string,
    ip?: string,
    presentedToken?: string,
  ): { ok: true; device: BandDevice; token: string } | { ok: false; error: string } {
    if (!DEVICE_ID_RE.test(deviceId)) {
      return { ok: false, error: tk('Identificativo del dispositivo non valido.') };
    }
    if (this.data.auth.requirePin && pin.trim() !== this.data.auth.pin) {
      return { ok: false, error: tk('PIN non valido. Chiedi il PIN al fonico.') };
    }

    const token = crypto.randomBytes(32).toString('hex');
    const existing = this.get(deviceId);
    const now = Date.now();
    if (existing) {
      const hadToken = Boolean(this.data.tokens[deviceId]);
      const provedOwnership = Boolean(this.authenticate(deviceId, presentedToken));
      if (hadToken && !provedOwnership) {
        existing.status = 'pending';
        existing.role = 'monitor_bus';
      }
      existing.name = name.trim().slice(0, 40) || existing.name;
      existing.lastSeenAt = now;
      if (ip) existing.ip = ip;
      if (existing.status === 'rejected') existing.status = 'pending';
      this.data.tokens[deviceId] = hashToken(token);
      this.save();
      return { ok: true, device: existing, token };
    }

    const dev: BandDevice = {
      id: deviceId,
      name: name.trim().slice(0, 40) || `Dispositivo ${this.data.devices.length + 1}`,
      status: 'pending',
      role: 'monitor_bus',
      assignedBus: Math.min(5, this.data.devices.length),
      createdAt: now,
      lastSeenAt: now,
      ip,
    };
    this.data.devices.unshift(dev);
    this.data.tokens[deviceId] = hashToken(token);
    this.save();
    return { ok: true, device: dev, token };
  }

  public update(
    id: string,
    patch: Partial<Pick<BandDevice, 'status' | 'role' | 'assignedBus' | 'assignedBuses' | 'name' | 'allowedChannels' | 'canControlBacking'>>,
  ): BandDevice | null {
    const dev = this.get(id);
    if (!dev) return null;
    if (patch.status && ['pending', 'approved', 'rejected'].includes(patch.status)) dev.status = patch.status;
    if (patch.role && ['admin', 'engineer', 'monitor_all', 'monitor_bus'].includes(patch.role)) dev.role = patch.role;
    if (Number.isInteger(patch.assignedBus) && patch.assignedBus! >= 0 && patch.assignedBus! <= 5) dev.assignedBus = patch.assignedBus;
    if (Array.isArray(patch.assignedBuses)) {
      const buses = [...new Set(patch.assignedBuses.filter((b) => Number.isInteger(b) && b >= 0 && b <= 5))].sort((a, b) => a - b);
      if (buses.length) {
        dev.assignedBuses = buses;
        dev.assignedBus = buses[0];
      }
    } else if (Number.isInteger(patch.assignedBus)) {
      dev.assignedBuses = undefined; // single-mix edit from older clients
    }
    if (typeof patch.name === 'string') dev.name = patch.name.trim().slice(0, 40) || dev.name;
    if (typeof patch.canControlBacking === 'boolean') dev.canControlBacking = patch.canControlBacking;
    if (Array.isArray(patch.allowedChannels)) {
      dev.allowedChannels = patch.allowedChannels.length > 0 ? patch.allowedChannels : undefined;
    }
    this.save();
    return dev;
  }

  public remove(id: string): boolean {
    const idx = this.data.devices.findIndex((d) => d.id === id);
    if (idx < 0) return false;
    this.data.devices.splice(idx, 1);
    delete this.data.tokens[id];
    this.save();
    return true;
  }

  /** Enforce device-level write permissions on incoming WebSocket commands */
  public canExecute(
    isLocalhost: boolean,
    device: BandDevice | undefined,
    msg: ClientWsMessage,
    /** IEM template rules of a bus (what musicians may touch); null = unrestricted */
    rulesFor: (busIndex: number) => MonitorBusRules | null = () => null,
  ): boolean {
    if (isLocalhost) return true;
    if (!device || device.status !== 'approved') return false;

    const role: DeviceRole = device.role;
    if (role === 'admin' || role === 'engineer') return true;
    if (msg.type === 'stage_cue') return true;

    // The singer's phone (or any device allowed) may start/stop the backing tracks
    if (
      msg.type === 'backing_play' ||
      msg.type === 'backing_stop' ||
      msg.type === 'backing_resume' ||
      msg.type === 'backing_resume_dismiss' ||
      msg.type === 'backing_cue_next' ||
      msg.type === 'backing_rescan' ||
      msg.type === 'backing_repeat_announcement' ||
      msg.type === 'backing_settings'
    ) {
      return device.canControlBacking === true;
    }

    // Every approved device may store its own Monitor layout (keyed server-side by its deviceId)
    if (msg.type === 'set_monitor_layout') return true;

    // Mixes this device may control (null = all six)
    const buses = deviceBuses(device);
    const busAllowed = (idx: number) => buses === null || buses.includes(idx);

    // Personal Solo was removed from the musicians' UI: a musician may only RELEASE a Solo
    // still active on their own bus (e.g. restored after a restart), never start one.
    if (msg.type === 'monitor_solo') {
      return busAllowed(msg.busIndex) && msg.stripId === null;
    }

    // Monitor roles: only allow send levels/mutes/pan to allowed bus(es) and bus master fader/mute
    if (msg.type !== 'set_param') return false;
    // Allow Bus Master fader/on
    const busMatch = /^bus\/([1-6])$/.exec(msg.stripId);
    if (busMatch) {
      const idx = Number(busMatch[1]) - 1;
      const masterOk = rulesFor(idx)?.canMaster ?? true;
      return busAllowed(idx) && masterOk && (msg.path === 'fader' || msg.path === 'on');
    }

    // Allow Channel / Aux / FX Return sends to allowed bus(es)
    const sendMatch = /^sends\.([0-5])\.(level|on|pan)$/.exec(msg.path);
    if (sendMatch) {
      const idx = Number(sendMatch[1]);
      const busOk = busAllowed(idx);
      const chOk = !device.allowedChannels?.length || device.allowedChannels.includes(msg.stripId);
      const editable = rulesFor(idx)?.editable;
      const templateOk = !editable || editable.includes(msg.stripId);
      return busOk && chOk && templateOk;
    }

    return false;
  }
}
