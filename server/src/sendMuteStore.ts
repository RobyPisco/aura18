import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MonitorSoloState } from '@aura18/shared';
import { dataFile } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = dataFile('send-mutes.json');

/** What MixerEngine needs to remember across restarts (the XR18 has no per-send mute) */
export interface SendMutePersistence {
  /** Stored level of a muted send, undefined if not muted */
  getMuted(key: string): number | undefined;
  /** level = remember as muted at this level; null = not muted */
  setMuted(key: string, level: number | null): void;
  getSolo(): Array<MonitorSoloState | null>;
  setSolo(solo: Array<MonitorSoloState | null>): void;
}

interface Data {
  mutes: Record<string, number>;
  monitorSolo: Array<MonitorSoloState | null>;
}

/** File-backed persistence (debounced writes: dragging a muted send writes once) */
export class SendMuteStore implements SendMutePersistence {
  private data: Data = { mutes: {}, monitorSolo: [] };
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string = DEFAULT_FILE) {
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<Data>;
        if (parsed.mutes && typeof parsed.mutes === 'object') this.data.mutes = parsed.mutes;
        if (Array.isArray(parsed.monitorSolo)) this.data.monitorSolo = parsed.monitorSolo;
      }
    } catch {
      // start clean on a corrupted file
    }
  }

  public getMuted(key: string): number | undefined {
    return this.data.mutes[key];
  }

  public setMuted(key: string, level: number | null): void {
    if (level === null) {
      if (!(key in this.data.mutes)) return;
      delete this.data.mutes[key];
    } else {
      if (this.data.mutes[key] === level) return;
      this.data.mutes[key] = level;
    }
    this.scheduleSave();
  }

  public getSolo(): Array<MonitorSoloState | null> {
    return this.data.monitorSolo;
  }

  public setSolo(solo: Array<MonitorSoloState | null>): void {
    this.data.monitorSolo = structuredClone(solo);
    this.scheduleSave();
  }

  /** Write pending changes now (on shutdown) */
  public flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('[sendMuteStore] salvataggio fallito:', err);
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 400);
  }
}
