import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BandDevice,
  CustomControlPanel,
  LightingState,
  MidiDeviceProfile,
  MixerState,
  MonitorBusConfig,
  MonitorTemplate,
  ProfileParts,
  ProfileSummary,
} from '@aura18/shared';
import { dataFile } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = dataFile('profiles.json');
const MAX_PROFILES = 50;

/** Device fields a profile carries: what the band plays with, never identity secrets */
type DeviceSetup = Pick<BandDevice, 'id' | 'name' | 'role' | 'assignedBus' | 'assignedBuses' | 'allowedChannels'>;

export interface Profile extends ProfileSummary {
  mixer?: MixerState;
  monitor?: { buses: MonitorBusConfig[]; templates: MonitorTemplate[] };
  devices?: DeviceSetup[];
  lighting?: { lighting: LightingState; panels: CustomControlPanel[]; midiDevices: MidiDeviceProfile[] };
}

/** The live sources/targets a profile is captured from and restored to */
export interface ProfileIO {
  getMixer(): MixerState;
  applyMixer(state: MixerState): void;
  getMonitor(): { buses: MonitorBusConfig[]; templates: MonitorTemplate[] };
  applyMonitor(cfg: { buses: MonitorBusConfig[]; templates: MonitorTemplate[] }): void;
  getDevices(): BandDevice[];
  /** Update one existing device's setup (unknown devices are skipped) */
  applyDevice(setup: DeviceSetup): void;
  getLighting(): { lighting: LightingState; panels: CustomControlPanel[]; midiDevices: MidiDeviceProfile[] };
  applyLighting(l: { lighting: LightingState; panels: CustomControlPanel[]; midiDevices: MidiDeviceProfile[] }): void;
}

const summaryOf = (p: Profile): ProfileSummary => ({
  id: p.id,
  name: p.name,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
  parts: { mixer: Boolean(p.mixer), monitor: Boolean(p.monitor), devices: Boolean(p.devices), lighting: Boolean(p.lighting) },
});

/**
 * Named profiles ("Pub piccolo", "Festival"): a full picture of the setup that can be saved and
 * restored, part by part.
 */
export class ProfileStore {
  private profiles: Profile[] = [];

  constructor(private readonly file: string = DEFAULT_FILE) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(parsed)) this.profiles = parsed;
      }
    } catch {
      this.profiles = [];
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.profiles), 'utf8');
    } catch (err) {
      console.error('[profileStore] salvataggio fallito:', err);
    }
  }

  public list(): ProfileSummary[] {
    return this.profiles.map(summaryOf);
  }

  public get(id: string): Profile | undefined {
    return this.profiles.find((p) => p.id === id);
  }

  private capture(io: ProfileIO): Omit<Profile, 'id' | 'name' | 'createdAt' | 'updatedAt' | 'parts'> {
    const mixer = structuredClone(io.getMixer());
    // Runtime-only data never goes in a profile
    delete (mixer as Partial<MixerState>).monitorSolo;
    const monitor = structuredClone(io.getMonitor());
    return {
      mixer,
      monitor: { buses: monitor.buses, templates: monitor.templates },
      devices: io.getDevices().map(({ id, name, role, assignedBus, assignedBuses, allowedChannels }) => ({
        id,
        name,
        role,
        assignedBus,
        assignedBuses,
        allowedChannels,
      })),
      lighting: structuredClone(io.getLighting()),
    };
  }

  /** Save the current setup under a name */
  public create(name: string, io: ProfileIO): ProfileSummary | null {
    if (this.profiles.length >= MAX_PROFILES) return null;
    const now = Date.now();
    const p = {
      id: `prof-${now.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      name: name.trim().slice(0, 40) || `Profilo ${this.profiles.length + 1}`,
      createdAt: now,
      updatedAt: now,
      ...this.capture(io),
    } as Profile;
    p.parts = summaryOf(p).parts;
    this.profiles.unshift(p);
    this.save();
    return summaryOf(p);
  }

  /** Overwrite a profile with the current setup (keeps its name) */
  public overwrite(id: string, io: ProfileIO): ProfileSummary | null {
    const i = this.profiles.findIndex((p) => p.id === id);
    if (i < 0) return null;
    const p = { ...this.profiles[i], ...this.capture(io), updatedAt: Date.now() } as Profile;
    p.parts = summaryOf(p).parts;
    this.profiles[i] = p;
    this.save();
    return summaryOf(p);
  }

  public rename(id: string, name: string): ProfileSummary | null {
    const p = this.get(id);
    if (!p || !name.trim()) return null;
    p.name = name.trim().slice(0, 40);
    p.updatedAt = Date.now();
    this.save();
    return summaryOf(p);
  }

  public remove(id: string): boolean {
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((p) => p.id !== id);
    this.save();
    return this.profiles.length !== before;
  }

  /** Restore the chosen parts. Returns which parts were actually applied. */
  public load(id: string, parts: Partial<ProfileParts>, io: ProfileIO): ProfileParts | null {
    const p = this.get(id);
    if (!p) return null;
    const done: ProfileParts = { mixer: false, monitor: false, devices: false, lighting: false };
    if (parts.monitor && p.monitor) {
      io.applyMonitor(structuredClone(p.monitor));
      done.monitor = true;
    }
    if (parts.devices && p.devices) {
      const existing = new Set(io.getDevices().map((d) => d.id));
      for (const d of p.devices) if (existing.has(d.id)) io.applyDevice(structuredClone(d));
      done.devices = true;
    }
    if (parts.lighting && p.lighting) {
      io.applyLighting(structuredClone(p.lighting));
      done.lighting = true;
    }
    // Mixer last: it is the heaviest (pushed to the XR18) and the others don't depend on it
    if (parts.mixer && p.mixer) {
      io.applyMixer(structuredClone(p.mixer));
      done.mixer = true;
    }
    return done;
  }
}
