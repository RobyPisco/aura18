import fs from 'node:fs';
import path from 'node:path';
import type { PadSynthPreset, SamplerBank, SamplerPad, SamplerState } from '@aura18/shared';
import { DATA_DIR } from './paths.js';

const SAMPLER_FILE = path.join(DATA_DIR, 'sampler.json');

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

  constructor() {
    this.sampler = this.loadSampler();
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
}
