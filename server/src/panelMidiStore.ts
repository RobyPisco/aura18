import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CustomControlPanel, MidiDeviceProfile } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const PANELS_FILE = path.join(DATA_DIR, 'panels.json');

interface StoredPanelsData {
  panels: CustomControlPanel[];
  midiDevices: MidiDeviceProfile[];
}

function createSeedData(): StoredPanelsData {
  return {
    panels: [
      {
        id: 'panel-stage',
        name: 'Cruscotto Live Palco',
        cols: 4,
        widgets: [
          { id: 'w-banner', kind: 'song_banner', label: 'Brano Attuale', color: '#06b6d4', colSpan: 2, actionType: 'info' },
          { id: 'w-prev', kind: 'button', label: '◀ Brano Prec', color: '#3b82f6', colSpan: 1, actionType: 'prev_song' },
          { id: 'w-next', kind: 'button', label: 'Brano Succ ▶', color: '#10b981', colSpan: 1, actionType: 'next_song' },
          { id: 'w-mg2', kind: 'button', label: 'Mute FX (Annunci)', color: '#ef4444', colSpan: 1, actionType: 'mute_group', targetId: '1' },
          { id: 'w-pad1', kind: 'button', label: 'Sub Drop 808', color: '#f97316', colSpan: 1, actionType: 'trigger_pad', targetId: 'pad-1' },
          { id: 'w-pad5', kind: 'button', label: 'Applausi', color: '#22c55e', colSpan: 1, actionType: 'trigger_pad', targetId: 'pad-5' },
          { id: 'w-blind', kind: 'momentary', label: '⚡ BLINDER (Hold)', color: '#facc15', colSpan: 1, actionType: 'light_blinder' },
          { id: 'w-f-vox', kind: 'fader', label: 'Fader Lead Vox', color: '#d946ef', colSpan: 1, actionType: 'fader_strip', targetId: 'ch/12' },
          { id: 'w-f-mon', kind: 'fader', label: 'Mio Monitor (Bus 1)', color: '#10b981', colSpan: 1, actionType: 'fader_strip', targetId: 'bus/1' },
          { id: 'w-f-lr', kind: 'fader', label: 'Master MAIN LR', color: '#ef4444', colSpan: 1, actionType: 'fader_strip', targetId: 'lr' },
          { id: 'w-blk', kind: 'button', label: 'Blackout Luci', color: '#64748b', colSpan: 1, actionType: 'light_blackout' },
        ],
      },
    ],
    midiDevices: [
      { id: 'midi-helix', name: 'Line 6 Helix', outputName: 'Helix', channel: 1, kind: 'helix' },
      { id: 'midi-keys', name: 'Tastiera / MainStage', outputName: '', channel: 2, kind: 'standard' },
    ],
  };
}

export class PanelMidiStore {
  private data: StoredPanelsData;

  constructor() {
    this.data = this.load();
  }

  private load(): StoredPanelsData {
    try {
      if (fs.existsSync(PANELS_FILE)) {
        return JSON.parse(fs.readFileSync(PANELS_FILE, 'utf8')) as StoredPanelsData;
      }
    } catch {
      // ignore
    }
    const seed = createSeedData();
    this.save(seed);
    return seed;
  }

  private save(d: StoredPanelsData = this.data): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PANELS_FILE, JSON.stringify(d, null, 2), 'utf8');
  }

  public getAll(): StoredPanelsData {
    return this.data;
  }

  public updatePanels(panels: CustomControlPanel[]): StoredPanelsData {
    this.data.panels = panels;
    this.save();
    return this.data;
  }

  public updateMidiDevices(midiDevices: MidiDeviceProfile[]): StoredPanelsData {
    this.data.midiDevices = midiDevices;
    this.save();
    return this.data;
  }
}
