import type { EqBand, EqBandType, Xr18ColorIndex } from './types.js';

/**
 * Behringer X-Air / X32 piecewise linear fader taper (0.0 .. 1.0 -> -inf .. +10 dB).
 * 0.75 corresponds exactly to 0.0 dB (unity gain).
 */
export function faderToDb(f: number): number {
  const x = Math.max(0, Math.min(1, f));
  if (x <= 0.0001) return -Infinity;
  if (x >= 0.5) return x * 40 - 30; // 0.5 -> -10dB, 0.75 -> 0dB, 1.0 -> +10dB
  if (x >= 0.25) return x * 80 - 50; // 0.25 -> -30dB, 0.5 -> -10dB
  if (x >= 0.0625) return x * 160 - 70; // 0.0625 -> -60dB, 0.25 -> -30dB
  return x * 480 - 90; // 0.0 -> -90dB, 0.0625 -> -60dB
}

export function dbToFader(db: number): number {
  if (!Number.isFinite(db) || db <= -90) return 0;
  if (db >= 10) return 1;
  if (db >= -10) return (db + 30) / 40;
  if (db >= -30) return (db + 50) / 80;
  if (db >= -60) return (db + 70) / 160;
  return (db + 90) / 480;
}

export function formatDb(fader: number): string {
  const db = faderToDb(fader);
  if (!Number.isFinite(db) || db <= -89.5) return '-∞';
  return (db > 0 ? '+' : '') + db.toFixed(1);
}

/** Preamp gain: 0..1 -> -12.0 dB .. +60.0 dB */
export function gainNormToDb(norm: number): number {
  return -12 + Math.max(0, Math.min(1, norm)) * 72;
}

export function gainDbToNorm(db: number): number {
  return Math.max(0, Math.min(1, (db + 12) / 72));
}

/** HPF frequency: 0..1 -> 20 Hz .. 400 Hz (log) */
export function hpfNormToHz(norm: number): number {
  return 20 * Math.pow(400 / 20, Math.max(0, Math.min(1, norm)));
}

export function hpfHzToNorm(hz: number): number {
  const clamped = Math.max(20, Math.min(400, hz));
  return Math.log(clamped / 20) / Math.log(400 / 20);
}

/** EQ frequency: 0..1 -> 20 Hz .. 20000 Hz (log) */
export function eqFreqNormToHz(norm: number): number {
  return 20 * Math.pow(1000, Math.max(0, Math.min(1, norm)));
}

export function eqFreqHzToNorm(hz: number): number {
  const clamped = Math.max(20, Math.min(20000, hz));
  return Math.log10(clamped / 20) / 3;
}

export function formatHz(hz: number): string {
  if (hz >= 1000) {
    return `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)}k`;
  }
  return `${Math.round(hz)}`;
}

/** EQ gain: 0..1 -> -15 dB .. +15 dB */
export function eqGainNormToDb(norm: number): number {
  return (Math.max(0, Math.min(1, norm)) - 0.5) * 30;
}

export function eqGainDbToNorm(db: number): number {
  return Math.max(0, Math.min(1, db / 30 + 0.5));
}

/** EQ Q: 0..1 -> 10.0 .. 0.3 (log, XR18 convention: 0 = narrow 10, 1 = wide 0.3) */
export function eqQNormToVal(norm: number): number {
  return 10 * Math.pow(0.3 / 10, Math.max(0, Math.min(1, norm)));
}

export function eqQValToNorm(q: number): number {
  const clamped = Math.max(0.3, Math.min(10, q));
  return Math.log(clamped / 10) / Math.log(0.3 / 10);
}

/** Compressor ratios on XR18 (12 discrete steps) */
export const COMP_RATIOS = [1.1, 1.3, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 7.0, 10.0, 20.0, 100.0] as const;

export function compThrNormToDb(norm: number): number {
  return -60 + Math.max(0, Math.min(1, norm)) * 60;
}

export function compGainNormToDb(norm: number): number {
  return Math.max(0, Math.min(1, norm)) * 24;
}

export function gateThrNormToDb(norm: number): number {
  return -80 + Math.max(0, Math.min(1, norm)) * 80;
}

export function gateRangeNormToDb(norm: number): number {
  return 3 + Math.max(0, Math.min(1, norm)) * 57;
}

export const EQ_BAND_TYPE_LABELS: Record<EqBandType, string> = {
  0: 'LCut',
  1: 'LShv',
  2: 'PEQ',
  3: 'VEQ',
  4: 'HShv',
  5: 'HCut',
};

/** XR18 send tap enum, index = OSC value of /ch/xx/mix/yy/tap (X AIR Parameters: IN, PREEQ, POSTEQ, PRE, POST, GRP) */
export const SEND_TAP_LABELS = ['IN', 'PreEQ', 'PostEQ', 'PreFdr', 'PostFdr', 'GRP'] as const;
export const SEND_TAP_PRE_FADER = 3;
export const SEND_TAP_POST_FADER = 4;

/** Official Behringer XR18 31-band Graphic EQ ISO frequencies + OSC keys */
export const GEQ_BANDS_31: ReadonlyArray<{ oscKey: string; label: string; hz: number }> = [
  { oscKey: '20', label: '20', hz: 20 },
  { oscKey: '25', label: '25', hz: 25 },
  { oscKey: '31.5', label: '31.5', hz: 31.5 },
  { oscKey: '40', label: '40', hz: 40 },
  { oscKey: '50', label: '50', hz: 50 },
  { oscKey: '63', label: '63', hz: 63 },
  { oscKey: '80', label: '80', hz: 80 },
  { oscKey: '100', label: '100', hz: 100 },
  { oscKey: '125', label: '125', hz: 125 },
  { oscKey: '160', label: '160', hz: 160 },
  { oscKey: '200', label: '200', hz: 200 },
  { oscKey: '250', label: '250', hz: 250 },
  { oscKey: '315', label: '315', hz: 315 },
  { oscKey: '400', label: '400', hz: 400 },
  { oscKey: '500', label: '500', hz: 500 },
  { oscKey: '630', label: '630', hz: 630 },
  { oscKey: '800', label: '800', hz: 800 },
  { oscKey: '1k', label: '1k', hz: 1000 },
  { oscKey: '1k25', label: '1.25k', hz: 1250 },
  { oscKey: '1k6', label: '1.6k', hz: 1600 },
  { oscKey: '2k', label: '2k', hz: 2000 },
  { oscKey: '2k5', label: '2.5k', hz: 2500 },
  { oscKey: '3k15', label: '3.15k', hz: 3150 },
  { oscKey: '4k', label: '4k', hz: 4000 },
  { oscKey: '5k', label: '5k', hz: 5000 },
  { oscKey: '6k3', label: '6.3k', hz: 6300 },
  { oscKey: '8k', label: '8k', hz: 8000 },
  { oscKey: '10k', label: '10k', hz: 10000 },
  { oscKey: '12k5', label: '12.5k', hz: 12500 },
  { oscKey: '16k', label: '16k', hz: 16000 },
  { oscKey: '20k', label: '20k', hz: 20000 },
];

export const XR18_COLORS: Record<Xr18ColorIndex, { name: string; hex: string; glow: string }> = {
  0: { name: 'Off', hex: '#475569', glow: 'rgba(71,85,105,0.35)' },
  1: { name: 'Red', hex: '#ef4444', glow: 'rgba(239,68,68,0.45)' },
  2: { name: 'Green', hex: '#22c55e', glow: 'rgba(34,197,94,0.45)' },
  3: { name: 'Yellow', hex: '#eab308', glow: 'rgba(234,179,8,0.45)' },
  4: { name: 'Blue', hex: '#3b82f6', glow: 'rgba(59,130,246,0.45)' },
  5: { name: 'Magenta', hex: '#d946ef', glow: 'rgba(217,70,239,0.45)' },
  6: { name: 'Cyan', hex: '#06b6d4', glow: 'rgba(6,182,212,0.45)' },
  7: { name: 'White', hex: '#e2e8f0', glow: 'rgba(226,232,240,0.4)' },
  8: { name: 'Off Inv', hex: '#64748b', glow: 'rgba(100,116,139,0.35)' },
  9: { name: 'Red Inv', hex: '#f87171', glow: 'rgba(248,113,113,0.45)' },
  10: { name: 'Green Inv', hex: '#4ade80', glow: 'rgba(74,222,128,0.45)' },
  11: { name: 'Yellow Inv', hex: '#facc15', glow: 'rgba(250,204,21,0.45)' },
  12: { name: 'Blue Inv', hex: '#60a5fa', glow: 'rgba(96,165,250,0.45)' },
  13: { name: 'Magenta Inv', hex: '#e879f9', glow: 'rgba(232,121,249,0.45)' },
  14: { name: 'Cyan Inv', hex: '#22d3ee', glow: 'rgba(34,211,238,0.45)' },
  15: { name: 'White Inv', hex: '#f8fafc', glow: 'rgba(248,250,252,0.45)' },
};

/**
 * Evaluate the magnitude response (in dB) of a single XR18 EQ band at frequency `freqHz`.
 * Uses RBJ audio EQ biquad transfer function at fs = 48000 Hz.
 */
export function evaluateEqBandDb(band: EqBand, freqHz: number, fs = 48000): number {
  const f0 = eqFreqNormToHz(band.f);
  const gainDb = eqGainNormToDb(band.g);
  const Q = eqQNormToVal(band.q);

  if ((band.type === 1 || band.type === 2 || band.type === 3 || band.type === 4) && Math.abs(gainDb) < 0.05) {
    return 0;
  }

  const w0 = (2 * Math.PI * f0) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const alpha = sinW0 / (2 * Math.max(0.2, Q));

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  switch (band.type) {
    case 0: // Low Cut (HPF 12dB/oct)
      b0 = (1 + cosW0) / 2;
      b1 = -(1 + cosW0);
      b2 = (1 + cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    case 1: { // Low Shelf
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW0 + sq);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
      b2 = A * (A + 1 - (A - 1) * cosW0 - sq);
      a0 = A + 1 + (A - 1) * cosW0 + sq;
      a1 = -2 * (A - 1 + (A + 1) * cosW0);
      a2 = A + 1 + (A - 1) * cosW0 - sq;
      break;
    }
    case 2: // PEQ
    case 3: // VEQ
      b0 = 1 + alpha * A;
      b1 = -2 * cosW0;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW0;
      a2 = 1 - alpha / A;
      break;
    case 4: { // High Shelf
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW0 + sq);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
      b2 = A * (A + 1 + (A - 1) * cosW0 - sq);
      a0 = A + 1 - (A - 1) * cosW0 + sq;
      a1 = 2 * (A - 1 - (A + 1) * cosW0);
      a2 = A + 1 - (A - 1) * cosW0 - sq;
      break;
    }
    case 5: // High Cut (LPF 12dB/oct)
      b0 = (1 - cosW0) / 2;
      b1 = 1 - cosW0;
      b2 = (1 - cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
  }

  const w = (2 * Math.PI * freqHz) / fs;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2w = Math.cos(2 * w);
  const s2w = Math.sin(2 * w);

  const numRe = b0 + b1 * cw + b2 * c2w;
  const numIm = -b1 * sw - b2 * s2w;
  const denRe = a0 + a1 * cw + a2 * c2w;
  const denIm = -a1 * sw - a2 * s2w;

  const mag2 = (numRe * numRe + numIm * numIm) / Math.max(1e-12, denRe * denRe + denIm * denIm);
  return 10 * Math.log10(Math.max(1e-6, mag2));
}

export function evaluateTotalEqDb(
  bands: EqBand[],
  freqHz: number,
  hpfOn?: boolean,
  hpfFreqNorm?: number,
): number {
  let total = 0;
  if (hpfOn && hpfFreqNorm !== undefined) {
    const fc = hpfNormToHz(hpfFreqNorm);
    const ratio = freqHz / fc;
    // 2nd-order Butterworth HPF magnitude
    total += 10 * Math.log10((ratio ** 4) / (1 + ratio ** 4));
  }
  for (const b of bands) {
    total += evaluateEqBandDb(b, freqHz);
  }
  return Math.max(-24, Math.min(24, total));
}

export function stripBadge(kind: string, index: number): string {
  switch (kind) {
    case 'ch':
      return `CH ${String(index).padStart(2, '0')}`;
    case 'aux':
      return 'AUX';
    case 'fxrtn':
      return `FX ${index}`;
    case 'bus':
      return `BUS ${index}`;
    case 'dca':
      return `DCA ${index}`;
    case 'lr':
      return 'MAIN LR';
    default:
      return `${kind.toUpperCase()} ${index}`;
  }
}

export function stripDisplayName(strip?: { kind: string; index: number; name?: string } | null): string {
  if (!strip) return '';
  const trimmed = strip.name?.trim();
  return trimmed ? trimmed : stripBadge(strip.kind, strip.index);
}
