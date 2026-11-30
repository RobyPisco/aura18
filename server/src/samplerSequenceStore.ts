import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PadSynthPreset, SamplerBank, SamplerPad, SamplerState, SongSequence } from '@aura18/shared';
import { DATA_DIR as APP_DATA_DIR } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = APP_DATA_DIR;
const SAMPLER_FILE = path.join(DATA_DIR, 'sampler.json');
const SEQUENCES_FILE = path.join(DATA_DIR, 'sequences.json');

function createDefaultBank(): SamplerBank {
  const seeds: Array<{ label: string; color: string; key: string; synth: PadSynthPreset; mode: SamplerPad['mode']; choke: number }> = [
    { label: 'Sub Drop 808', color: '#ef4444', key: '1', synth: 'subdrop', mode: 'oneshot', choke: 0 },
    { label: 'Intro Synth', color: '#06b6d4', key: '2', synth: 'cinematic', mode: 'oneshot', choke: 1 },
    { label: 'Warm Pad (Hold)', color: '#8b5cf6', key: '3', synth: 'warmpad', mode: 'hold', choke: 1 },
    { label: 'Riser Tensione', color: '#f59e0b', key: '4', synth: 'riser', mode: 'oneshot', choke: 0 },
    { label: 'Applausi Live', color: '#22c55e', key: '5', synth: 'applause', mode: 'oneshot', choke: 2 },
    { label: 'Count-In 1-2-3-4', color: '#eab308', key: '6', synth: 'countin', mode: 'oneshot', choke: 0 },
    { label: 'Stadium Horn', color: '#f97316', key: '7', synth: 'airhorn', mode: 'oneshot', choke: 2 },
    { label: 'Chime / Bell', color: '#38bdf8', key: '8', synth: 'bell', mode: 'oneshot', choke: 0 },
  ];

  return {
    id: 'bank-main',
    name: 'Live Show FX',
    cols: 4,
    rows: 2,
    pads: seeds.map((s, i) => ({
      id: `pad-${i + 1}`,
      label: s.label,
      color: s.color,
      keyShortcut: s.key,
      mode: s.mode,
      retrigger: 'restart',
      volume: 0.85,
      fadeInSec: 0.02,
      fadeOutSec: 0.25,
      trimStart: 0,
      trimEnd: 1,
      chokeGroup: s.choke,
      synthPreset: s.synth,
    })),
  };
}

export class SamplerSequenceStore {
  private sampler: SamplerState;
  private sequences: Record<string, SongSequence>;

  constructor() {
    this.sampler = this.loadSampler();
    this.sequences = this.loadSequences();
  }

  private loadSampler(): SamplerState {
    try {
      if (fs.existsSync(SAMPLER_FILE)) {
        return JSON.parse(fs.readFileSync(SAMPLER_FILE, 'utf8')) as SamplerState;
      }
    } catch {
      // ignore
    }
    const init: SamplerState = {
      banks: [createDefaultBank()],
      activeBankId: 'bank-main',
      masterVolume: 0.85,
    };
    this.saveSampler(init);
    return init;
  }

  private saveSampler(data: SamplerState = this.sampler): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SAMPLER_FILE, JSON.stringify(data, null, 2), 'utf8');
  }

  private loadSequences(): Record<string, SongSequence> {
    try {
      if (fs.existsSync(SEQUENCES_FILE)) {
        return JSON.parse(fs.readFileSync(SEQUENCES_FILE, 'utf8')) as Record<string, SongSequence>;
      }
    } catch {
      // ignore
    }
    const seed: Record<string, SongSequence> = {
      'song-1': {
        songId: 'song-1',
        durationSec: 245,
        clickEnabled: true,
        countInBars: 1,
        stems: [
          {
            id: 'stem-pad',
            name: 'Synth Strings Stereo',
            color: '#06b6d4',
            volume: 0.8,
            muted: false,
            solo: false,
            offsetSec: 0,
            outputGroup: 'main',
          },
          {
            id: 'stem-bvox',
            name: 'Cori Armonizzati',
            color: '#d946ef',
            volume: 0.75,
            muted: false,
            solo: false,
            offsetSec: 0,
            outputGroup: 'main',
          },
        ],
        cues: [
          { id: 'cue-1', timeSec: 2, text: 'Intro piano e voce' },
          { id: 'cue-2', timeSec: 16, text: 'Strofa uno' },
          { id: 'cue-3', timeSec: 48, text: 'Ritornello, entra tutta la band' },
        ],
        commands: [
          { id: 'cmd-1', timeSec: 0.5, label: 'Avvia Gobbo', action: 'prompter_start' },
        ],
      },
    };
    this.saveSequences(seed);
    return seed;
  }

  private saveSequences(data: Record<string, SongSequence> = this.sequences): void {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SEQUENCES_FILE, JSON.stringify(data, null, 2), 'utf8');
  }

  public getSampler(): SamplerState {
    return this.sampler;
  }

  public updateSampler(next: SamplerState): SamplerState {
    this.sampler = next;
    this.saveSampler();
    return this.sampler;
  }

  public setActiveBank(bankId: string): SamplerState {
    if (this.sampler.banks.some((b) => b.id === bankId)) {
      this.sampler.activeBankId = bankId;
      this.saveSampler();
    }
    return this.sampler;
  }

  public getSequence(songId: string, fallbackDuration = 210): SongSequence {
    if (!this.sequences[songId]) {
      this.sequences[songId] = {
        songId,
        durationSec: fallbackDuration,
        clickEnabled: true,
        countInBars: 1,
        stems: [],
        cues: [],
        commands: [],
      };
    }
    return this.sequences[songId];
  }

  public saveSequence(seq: SongSequence): SongSequence {
    this.sequences[seq.songId] = seq;
    this.saveSequences();
    return seq;
  }
}
