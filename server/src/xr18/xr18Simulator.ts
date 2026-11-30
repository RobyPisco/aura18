import {
  type MeterFrame,
  type MixerState,
  evaluateTotalEqDb,
  eqFreqNormToHz,
  compThrNormToDb,
  gateThrNormToDb,
} from '@aura18/shared';
import { findStrip } from './defaultState.js';

/**
 * Realistic XR18 audio meter & 100-band RTA simulator.
 * Simulates a live 122 BPM band groove so meters, gain reduction, gates, and RTA
 * respond authentically to fader, EQ, gate, compressor, and mute changes.
 */
export class Xr18Simulator {
  private smoothCh = new Float32Array(16);
  private smoothRta = new Float32Array(100);
  private startMs = Date.now();

  public sample(state: MixerState): MeterFrame {
    const now = Date.now();
    const t = (now - this.startMs) / 1000;
    const bpm = 122;
    const beat = (t * bpm) / 60;
    const beatFrac = beat % 1;
    const barBeat = Math.floor(beat) % 4;

    const ch: number[] = new Array(16).fill(0);
    const gr: number[] = new Array(16).fill(0);
    const gateOpen: number[] = new Array(16).fill(1);

    let lrSumL = 0;
    let lrSumR = 0;

    for (let i = 0; i < 16; i++) {
      const strip = state.channels[i];
      const gainBoost = strip.preamp ? 0.55 + strip.preamp.gain * 0.75 : 1;

      // Generate instrument-specific musical envelope
      let env = 0;
      if (i === 0) {
        // Kick: beats 1 & 3 + syncopation
        const hit = barBeat === 0 || barBeat === 2 ? Math.exp(-beatFrac * 10) : Math.exp(-beatFrac * 18) * 0.25;
        env = hit * 0.85;
      } else if (i === 1) {
        // Snare: beats 2 & 4
        const hit = barBeat === 1 || barBeat === 3 ? Math.exp(-beatFrac * 8.5) : 0.05;
        env = hit * 0.82;
      } else if (i === 2) {
        // Hi-hat: 8th notes
        const eighth = (beat * 2) % 1;
        env = Math.exp(-eighth * 12) * 0.52;
      } else if (i === 3 || i === 4) {
        // Overheads: blend of cymbals + snare bleed
        env = 0.28 + Math.sin(t * 7 + i) * 0.08 + (barBeat === 1 || barBeat === 3 ? Math.exp(-beatFrac * 7) * 0.3 : 0);
      } else if (i === 5) {
        // Bass: steady rhythmic pulse
        env = 0.48 + 0.28 * Math.exp(-((beat * 2) % 1) * 5);
      } else if (i === 6 || i === 7) {
        // Electric guitars: crunchy sustained chords
        env = 0.42 + 0.18 * Math.sin(t * 3.1 + i * 1.4) + 0.08 * Math.random();
      } else if (i === 8) {
        // Acoustic guitar strumming
        env = 0.36 + 0.22 * Math.exp(-((beat * 4) % 1) * 7);
      } else if (i === 9 || i === 10) {
        // Keys pad
        env = 0.35 + 0.14 * Math.sin(t * 1.6 + i * 0.5);
      } else if (i === 11) {
        // Lead Vocal: melodic phrasing with breaths
        const phrase = Math.sin(t * 0.75) > -0.35 ? 1 : 0.08;
        env = phrase * (0.48 + 0.26 * Math.sin(t * 5.2) * Math.sin(t * 5.2) + 0.08 * Math.random());
      } else if (i === 12 || i === 13) {
        // Backing vocals (chorus swells)
        const chorus = Math.sin(t * 0.35) > 0.1 ? 1 : 0.06;
        env = chorus * (0.38 + 0.2 * Math.sin(t * 4.4 + i));
      } else if (i === 14) {
        // Sax solo licks
        const lick = Math.sin(t * 0.55 + 1.2) > 0.2 ? 1 : 0.05;
        env = lick * (0.45 + 0.25 * Math.abs(Math.sin(t * 3.8)));
      } else {
        // Click track on ch16
        env = Math.exp(-beatFrac * 22) * (barBeat === 0 ? 0.72 : 0.48);
      }

      let level = Math.min(1, env * gainBoost);

      // Gate simulation
      if (strip.gate?.on) {
        const thrNorm = (gateThrNormToDb(strip.gate.thr) + 80) / 80;
        const open = level > thrNorm * 0.65 ? 1 : 0.08;
        gateOpen[i] = open;
        level *= open;
      }

      // Compressor gain reduction simulation
      if (strip.dyn?.on) {
        const thrDb = compThrNormToDb(strip.dyn.thr);
        const levelDb = (level - 1) * 60;
        if (levelDb > thrDb) {
          const over = levelDb - thrDb;
          gr[i] = Math.min(1, (over / 24) * (0.4 + strip.dyn.ratio * 0.06));
          level *= 1 - gr[i] * 0.35;
        }
      }

      // Smooth peak decay
      this.smoothCh[i] = Math.max(level, this.smoothCh[i] * 0.82);
      ch[i] = this.smoothCh[i];

      // Check mute + mute groups + DCA
      const mgMuted = state.muteGroups.some((active, idx) => active && (strip.muteGroups & (1 << idx)) !== 0);
      if (strip.on && !mgMuted) {
        const post = ch[i] * strip.fader;
        lrSumL += post * (1 - strip.pan * 0.5);
        lrSumR += post * (0.5 + strip.pan * 0.5);
      }
    }

    const auxLevel = state.aux.on ? (0.34 + 0.12 * Math.sin(t * 2.1)) * state.aux.fader : 0;
    const fxrtn = state.fxReturns.map((fx, i) => (fx.on ? Math.min(0.85, (0.28 + 0.14 * Math.sin(t * 1.9 + i)) * fx.fader) : 0));
    const bus = state.buses.map((b, i) => (b.on ? Math.min(0.9, (0.42 + 0.16 * Math.sin(t * 2.5 + i)) * b.fader) : 0));

    const lrOn = state.lr.on ? state.lr.fader : 0;
    const lrL = Math.min(0.96, (lrSumL * 0.24 + auxLevel * 0.3) * lrOn);
    const lrR = Math.min(0.96, (lrSumR * 0.24 + auxLevel * 0.3) * lrOn);

    // 100-band RTA shaped by selected strip's EQ + instrument timbre
    const rtaStrip = findStrip(state, state.rtaSource) ?? state.lr;
    const rta: number[] = new Array(100);
    const baseEnergy =
      rtaStrip.kind === 'ch'
        ? ch[rtaStrip.index - 1]
        : rtaStrip.kind === 'lr'
          ? (lrL + lrR) * 0.5
          : 0.45;

    for (let b = 0; b < 100; b++) {
      const freqNorm = b / 99;
      const hz = eqFreqNormToHz(freqNorm);
      // Pink-ish natural spectrum with instrument formants
      let spec = 0.52 - freqNorm * 0.24;
      if (rtaStrip.id === 'ch/01') spec += Math.exp(-Math.pow((freqNorm - 0.16) / 0.1, 2)) * 0.45;
      else if (rtaStrip.id === 'ch/06') spec += Math.exp(-Math.pow((freqNorm - 0.22) / 0.14, 2)) * 0.38;
      else if (rtaStrip.id === 'ch/12') {
        spec += Math.exp(-Math.pow((freqNorm - 0.52) / 0.15, 2)) * 0.34;
        spec += Math.exp(-Math.pow((freqNorm - 0.74) / 0.12, 2)) * 0.2;
      } else {
        spec += Math.sin(freqNorm * 14 + t * 2) * 0.08;
      }

      // Apply channel EQ response visibly onto the RTA
      let eqDb = 0;
      if (rtaStrip.eq?.on) {
        eqDb = evaluateTotalEqDb(rtaStrip.eq.bands, hz, rtaStrip.preamp?.hpfOn, rtaStrip.preamp?.hpfFreq);
      } else if (rtaStrip.preamp?.hpfOn) {
        eqDb = evaluateTotalEqDb([], hz, true, rtaStrip.preamp.hpfFreq);
      }

      const raw = Math.max(0.02, Math.min(0.98, (spec + eqDb / 36) * (0.35 + baseEnergy * 0.85) + (Math.random() - 0.5) * 0.05));
      this.smoothRta[b] = this.smoothRta[b] * 0.65 + raw * 0.35;
      rta[b] = this.smoothRta[b];
    }

    return {
      ts: now,
      ch,
      aux: [auxLevel, auxLevel * 0.96],
      fxrtn,
      bus,
      lr: [lrL, lrR],
      gr,
      gateOpen,
      rta,
    };
  }
}
