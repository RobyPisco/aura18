import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { LightingState, MeterFrame } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const LIGHTING_FILE = path.join(DATA_DIR, 'lighting.json');
const ARTNET_PORT = 6454;

export const PALETTES: Array<{ name: string; primary: string; secondary: string }> = [
  { name: 'Cyber Cyan / Magenta', primary: '#06b6d4', secondary: '#d946ef' },
  { name: 'Sunset Amber / Red', primary: '#f59e0b', secondary: '#ef4444' },
  { name: 'Ocean Blue / Emerald', primary: '#3b82f6', secondary: '#10b981' },
  { name: 'Arena White / Crimson', primary: '#f8fafc', secondary: '#dc2626' },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 6 ? clean : '06b6d4', 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function createSeedLighting(): LightingState {
  return {
    artNetIp: '255.255.255.255',
    artNetUniverse: 0,
    artNetEnabled: false,
    autoMusic: true,
    energy: 'lively',
    paletteIndex: 0,
    masterDimmer: 0.9,
    frontDimmer: 0.75,
    blackout: false,
    blinderActive: false,
    strobeActive: false,
    fogActive: false,
    activeSceneId: null,
    fixtures: [
      { id: 'fx-f1', name: 'Front Warm L', kind: 'par', role: 'front', dmxAddress: 1, x: -0.55, y: 0.9, z: 0.75, enabled: true },
      { id: 'fx-f2', name: 'Front Warm R', kind: 'par', role: 'front', dmxAddress: 8, x: 0.55, y: 0.9, z: 0.75, enabled: true },
      { id: 'fx-w1', name: 'Wash Back 1', kind: 'par', role: 'wash', dmxAddress: 17, x: -0.75, y: 0.85, z: -0.65, enabled: true },
      { id: 'fx-w2', name: 'Wash Back 2', kind: 'par', role: 'wash', dmxAddress: 25, x: -0.25, y: 0.85, z: -0.65, enabled: true },
      { id: 'fx-w3', name: 'Wash Back 3', kind: 'par', role: 'wash', dmxAddress: 33, x: 0.25, y: 0.85, z: -0.65, enabled: true },
      { id: 'fx-w4', name: 'Wash Back 4', kind: 'par', role: 'wash', dmxAddress: 41, x: 0.75, y: 0.85, z: -0.65, enabled: true },
      { id: 'fx-m1', name: 'Moving Spot L', kind: 'moving_head', role: 'moving', dmxAddress: 65, x: -0.5, y: 0.92, z: -0.45, enabled: true },
      { id: 'fx-m2', name: 'Moving Spot R', kind: 'moving_head', role: 'moving', dmxAddress: 81, x: 0.5, y: 0.92, z: -0.45, enabled: true },
      { id: 'fx-st', name: 'Center Strobe', kind: 'strobe', role: 'strobe', dmxAddress: 101, x: 0, y: 0.95, z: -0.7, enabled: true },
      { id: 'fx-fg', name: 'Stage Hazer', kind: 'fog', role: 'fog', dmxAddress: 110, x: -0.85, y: 0.1, z: -0.5, enabled: true },
    ],
    scenes: [
      { id: 'sc-1', name: 'Cyber Live', colorPrimary: '#06b6d4', colorSecondary: '#d946ef', masterDimmer: 0.95, pan: 0.5, tilt: 0.65, movement: 'circle' },
      { id: 'sc-2', name: 'Ballad Ambra', colorPrimary: '#f59e0b', colorSecondary: '#fb7185', masterDimmer: 0.65, pan: 0.5, tilt: 0.45, movement: 'static' },
      { id: 'sc-3', name: 'Rock Fuoco', colorPrimary: '#ef4444', colorSecondary: '#facc15', masterDimmer: 1.0, pan: 0.5, tilt: 0.75, movement: 'figure8' },
      { id: 'sc-4', name: 'Notte Blu', colorPrimary: '#2563eb', colorSecondary: '#38bdf8', masterDimmer: 0.7, pan: 0.5, tilt: 0.5, movement: 'fan' },
    ],
  };
}

export class DmxEngine extends EventEmitter {
  private state: LightingState;
  private socket: dgram.Socket | null = null;
  private dmx = new Uint8Array(512);
  private seq = 1;
  private beatPhase = 0;
  private lastKick = 0;

  constructor() {
    super();
    this.state = this.load();
    this.socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket.bind(0, () => {
      try {
        this.socket?.setBroadcast(true);
      } catch {
        // ignore
      }
    });
  }

  private load(): LightingState {
    try {
      if (fs.existsSync(LIGHTING_FILE)) {
        return JSON.parse(fs.readFileSync(LIGHTING_FILE, 'utf8')) as LightingState;
      }
    } catch {
      // ignore
    }
    const seed = createSeedLighting();
    this.save(seed);
    return seed;
  }

  private save(data: LightingState = this.state): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(LIGHTING_FILE, JSON.stringify(data, null, 2), 'utf8');
  }

  public getState(): LightingState {
    return this.state;
  }

  public update(patch: Partial<LightingState>): LightingState {
    this.state = { ...this.state, ...patch };
    this.save();
    this.emit('updated', this.state);
    return this.state;
  }

  /** Compute DMX 512 universe from music meters / scenes and transmit Art-Net packet */
  public tick(frame: MeterFrame): void {
    const s = this.state;
    this.dmx.fill(0);

    if (s.blackout) {
      this.sendArtNet();
      return;
    }

    const kick = frame.ch[0] ?? 0;
    const snare = frame.ch[1] ?? 0;
    if (kick > 0.62 && this.lastKick <= 0.62) {
      this.beatPhase = (this.beatPhase + 1) % 8;
    }
    this.lastKick = kick;

    const t = Date.now() / 1000;
    const activeScene = s.scenes.find((sc) => sc.id === s.activeSceneId) ?? null;
    const pal = PALETTES[s.paletteIndex % PALETTES.length];
    const colA = activeScene ? activeScene.colorPrimary : pal.primary;
    const colB = activeScene ? activeScene.colorSecondary : pal.secondary;
    const [r1, g1, b1] = hexToRgb(colA);
    const [r2, g2, b2] = hexToRgb(colB);

    const speedMult = s.energy === 'intense' ? 2.6 : s.energy === 'lively' ? 1.4 : s.energy === 'calm' ? 0.5 : 0;
    const musicPulse = s.autoMusic ? 0.55 + Math.max(kick, snare) * 0.45 : 0.85;

    for (let i = 0; i < s.fixtures.length; i++) {
      const fx = s.fixtures[i];
      if (!fx.enabled) continue;
      const addr = Math.max(0, Math.min(504, fx.dmxAddress - 1));

      if (fx.role === 'front') {
        const lvl = Math.round(255 * (s.blinderActive ? 1 : s.frontDimmer * s.masterDimmer));
        this.dmx[addr] = lvl;
        this.dmx[addr + 1] = Math.round(lvl * 0.92);
        this.dmx[addr + 2] = Math.round(lvl * 0.78);
      } else if (fx.role === 'wash' || fx.role === 'back') {
        const swap = (i + this.beatPhase) % 2 === 0;
        const dim = s.blinderActive ? 1 : s.masterDimmer * musicPulse;
        this.dmx[addr] = Math.round((swap ? r1 : r2) * dim);
        this.dmx[addr + 1] = Math.round((swap ? g1 : g2) * dim);
        this.dmx[addr + 2] = Math.round((swap ? b1 : b2) * dim);
      } else if (fx.role === 'moving') {
        const pan = 0.5 + Math.sin(t * speedMult + i) * 0.32;
        const tilt = 0.55 + Math.cos(t * speedMult * 1.3 + i) * 0.25;
        this.dmx[addr] = Math.round(pan * 255);
        this.dmx[addr + 1] = Math.round(tilt * 255);
        this.dmx[addr + 2] = Math.round(255 * s.masterDimmer);
        this.dmx[addr + 3] = r2;
        this.dmx[addr + 4] = g2;
        this.dmx[addr + 5] = b2;
      } else if (fx.role === 'strobe') {
        this.dmx[addr] = s.strobeActive || s.blinderActive ? 255 : 0;
        this.dmx[addr + 1] = s.strobeActive ? 220 : 0;
      } else if (fx.role === 'fog') {
        this.dmx[addr] = s.fogActive ? 200 : 0;
      }
    }

    this.sendArtNet();
  }

  private sendArtNet(): void {
    if (!this.state.artNetEnabled || !this.socket) return;
    // Standard Art-Net ArtDmx packet (18-byte header + 512 DMX channels)
    const pkt = Buffer.alloc(18 + 512);
    pkt.write('Art-Net\0', 0, 'ascii');
    pkt.writeUInt16LE(0x5000, 8); // OpDmx
    pkt.writeUInt16BE(14, 10); // ProtVer 14
    pkt.writeUInt8(this.seq & 0xff, 12);
    this.seq = (this.seq % 255) + 1;
    pkt.writeUInt8(0, 13); // Physical
    pkt.writeUInt16LE(this.state.artNetUniverse & 0x7fff, 14);
    pkt.writeUInt16BE(512, 16); // Length 512
    Buffer.from(this.dmx.buffer).copy(pkt, 18);

    try {
      this.socket.send(pkt, ARTNET_PORT, this.state.artNetIp || '255.255.255.255');
    } catch {
      // ignore offline interface errors
    }
  }

  public close(): void {
    this.socket?.close();
    this.socket = null;
  }
}
