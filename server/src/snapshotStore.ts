import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MixerSnapshot, MixerState, SnapshotScope, SnapshotSummary } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const SNAPSHOTS_FILE = path.join(DATA_DIR, 'snapshots.json');

export class SnapshotStore {
  private snapshots: MixerSnapshot[] = [];

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(SNAPSHOTS_FILE)) {
        const raw = fs.readFileSync(SNAPSHOTS_FILE, 'utf8');
        this.snapshots = JSON.parse(raw) as MixerSnapshot[];
      }
    } catch {
      this.snapshots = [];
    }
  }

  private save(): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SNAPSHOTS_FILE, JSON.stringify(this.snapshots, null, 2), 'utf8');
  }

  public list(): SnapshotSummary[] {
    return this.snapshots.map(({ id, name, notes, createdAt, updatedAt }) => ({
      id,
      name,
      notes,
      createdAt,
      updatedAt,
    }));
  }

  public get(id: string): MixerSnapshot | undefined {
    return this.snapshots.find((s) => s.id === id);
  }

  public create(name: string, state: MixerState, notes?: string): SnapshotSummary {
    const now = Date.now();
    const snap: MixerSnapshot = {
      id: `snap-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || `Snapshot ${this.snapshots.length + 1}`,
      notes: notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      state: structuredClone(state),
    };
    this.snapshots.unshift(snap);
    this.save();
    return {
      id: snap.id,
      name: snap.name,
      notes: snap.notes,
      createdAt: snap.createdAt,
      updatedAt: snap.updatedAt,
    };
  }

  public remove(id: string): boolean {
    const idx = this.snapshots.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    this.snapshots.splice(idx, 1);
    this.save();
    return true;
  }

  /**
   * Merge a saved snapshot into current state respecting the chosen Recall Scope.
   * `protectedBuses` (0..5): Monitor Buses whose sends and bus master (fader/mute/pan) are
   * kept as they are now, so musicians' personal mixes survive song changes.
   */
  public applyWithScope(
    current: MixerState,
    saved: MixerState,
    scope: SnapshotScope,
    protectedBuses: number[] = [],
  ): MixerState {
    const next = structuredClone(current);
    const isProtectedBus = (s: MixerState['channels'][number]) =>
      s.kind === 'bus' && protectedBuses.includes(s.index - 1);

    const mergeStrip = (
      dst: MixerState['channels'][number],
      src: MixerState['channels'][number],
    ) => {
      if (scope.fadersMute && !isProtectedBus(dst)) {
        dst.fader = src.fader;
        dst.pan = src.pan;
        dst.on = src.on;
        dst.muteGroups = src.muteGroups;
        dst.dcaGroups = src.dcaGroups;
      }
      if (scope.preamp && dst.preamp && src.preamp) {
        dst.preamp = structuredClone(src.preamp);
      }
      if (scope.eq && dst.eq && src.eq) {
        dst.eq = structuredClone(src.eq);
      }
      if (scope.dynamics) {
        if (dst.gate && src.gate) dst.gate = structuredClone(src.gate);
        if (dst.dyn && src.dyn) dst.dyn = structuredClone(src.dyn);
      }
      if (scope.sends && dst.sends && src.sends) {
        const keep = dst.sends;
        dst.sends = src.sends.map((snd, i) =>
          protectedBuses.includes(i) && keep[i] ? keep[i] : structuredClone(snd),
        );
      }
    };

    next.channels.forEach((ch, i) => {
      if (saved.channels[i]) mergeStrip(ch, saved.channels[i]);
    });
    mergeStrip(next.aux, saved.aux);
    next.fxReturns.forEach((fx, i) => {
      if (saved.fxReturns[i]) mergeStrip(fx, saved.fxReturns[i]);
    });
    next.buses.forEach((b, i) => {
      if (saved.buses[i]) mergeStrip(b, saved.buses[i]);
    });
    next.dcas.forEach((d, i) => {
      if (saved.dcas[i]) mergeStrip(d, saved.dcas[i]);
    });
    mergeStrip(next.lr, saved.lr);

    if (scope.fadersMute) {
      next.muteGroups = [...saved.muteGroups] as [boolean, boolean, boolean, boolean];
    }
    if (scope.fx) {
      next.fxSlots = structuredClone(saved.fxSlots);
    }

    return next;
  }
}
