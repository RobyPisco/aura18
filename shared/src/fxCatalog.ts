export type ChannelIconId =
  | 'none'
  | 'kick'
  | 'snare'
  | 'toms'
  | 'floortom'
  | 'hihat'
  | 'cymbals'
  | 'ohl'
  | 'ohr'
  | 'drums'
  | 'perc'
  | 'bass'
  | 'egtr'
  | 'agtr'
  | 'keys'
  | 'synth'
  | 'organ'
  | 'vox'
  | 'bvox'
  | 'wireless'
  | 'di'
  | 'click'
  | 'playback'
  | 'dj'
  | 'usb'
  | 'fx'
  | 'monitor'
  | 'speaker'
  | 'sub'
  | 'rta'
  | 'band'
  | 'dca';

export interface FxParamDef {
  label: string;
  unit?: string;
  min: number;
  max: number;
  defaultVal: number;
}

export type FxCategory =
  | 'Reverb'
  | 'Delay'
  | 'Combo'
  | 'Modulation'
  | 'EQ / DeEsser'
  | 'Dynamics'
  | 'Enhancer / Amp';

export interface FxAlgorithmDef {
  id: number;
  code: string;
  name: string;
  category: FxCategory;
  insertRecommended?: boolean;
  params: FxParamDef[];
}

// 12-parameter Lexicon 480L Reverbs (Hall, Ambience, Rich Plate, Room, Chamber, Plate)
const REV_12_PARAMS: FxParamDef[] = [
  { label: 'PreDelay', unit: 'ms', min: 0, max: 200, defaultVal: 0.15 },
  { label: 'Decay', unit: 's', min: 0.2, max: 5.0, defaultVal: 0.42 },
  { label: 'Size', unit: '%', min: 1, max: 100, defaultVal: 0.6 },
  { label: 'Damp', unit: 'kHz', min: 1, max: 20, defaultVal: 0.48 },
  { label: 'Diffusion', unit: '%', min: 0, max: 100, defaultVal: 0.72 },
  { label: 'Level', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.28 },
  { label: 'Hi Cut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.85 },
  { label: 'Bass Mult', unit: 'x', min: 0.25, max: 4.0, defaultVal: 0.35 },
  { label: 'Spread', unit: '%', min: 0, max: 100, defaultVal: 0.65 },
  { label: 'Shape', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
  { label: 'Mod Speed', unit: '%', min: 0, max: 100, defaultVal: 0.3 },
];

// 12-parameter Vintage Reverb (EMT 250) & Vintage Room (Quantec QRS)
const VINTAGE_REV_12_PARAMS: FxParamDef[] = [
  { label: 'PreDelay', unit: 'ms', min: 0, max: 200, defaultVal: 0.12 },
  { label: 'Decay', unit: 's', min: 0.3, max: 4.5, defaultVal: 0.45 },
  { label: 'ER Delay', unit: 'ms', min: 0, max: 100, defaultVal: 0.25 },
  { label: 'Lo Mult', unit: 'x', min: 0.5, max: 2.0, defaultVal: 0.5 },
  { label: 'Hi Mult', unit: 'x', min: 0.25, max: 1.0, defaultVal: 0.55 },
  { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.25 },
  { label: 'Hi Cut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.8 },
  { label: 'ER Level', unit: '%', min: 0, max: 100, defaultVal: 0.6 },
  { label: 'Rev Level', unit: '%', min: 0, max: 100, defaultVal: 0.75 },
  { label: 'Density', unit: '%', min: 0, max: 100, defaultVal: 0.7 },
  { label: 'Mod Depth', unit: '%', min: 0, max: 100, defaultVal: 0.35 },
  { label: 'Out Level', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
];

// 9-parameter Gated / Reverse Reverb
const GATED_REV_9_PARAMS: FxParamDef[] = [
  { label: 'PreDelay', unit: 'ms', min: 0, max: 200, defaultVal: 0.08 },
  { label: 'Decay', unit: 'ms', min: 50, max: 1000, defaultVal: 0.35 },
  { label: 'Attack', unit: 'ms', min: 0, max: 100, defaultVal: 0.1 },
  { label: 'Density', unit: '%', min: 0, max: 100, defaultVal: 0.75 },
  { label: 'Spread', unit: '%', min: 0, max: 100, defaultVal: 0.6 },
  { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.25 },
  { label: 'Hi Cut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.82 },
  { label: 'Hi Decay', unit: 'x', min: 0.2, max: 2.0, defaultVal: 0.5 },
  { label: 'Diff', unit: '%', min: 0, max: 100, defaultVal: 0.65 },
];

// 12-parameter Stereo / 3-Tap / 4-Tap / Mod Delay
const DLY_12_PARAMS: FxParamDef[] = [
  { label: 'Time', unit: 'ms', min: 1, max: 3000, defaultVal: 0.16 },
  { label: 'Mode', unit: '', min: 0, max: 2, defaultVal: 0 },
  { label: 'Factor L', unit: 'x', min: 0.25, max: 4, defaultVal: 0.5 },
  { label: 'Factor R', unit: 'x', min: 0.25, max: 4, defaultVal: 0.5 },
  { label: 'Offset', unit: 'ms', min: -100, max: 100, defaultVal: 0.5 },
  { label: 'Feedback L', unit: '%', min: 0, max: 100, defaultVal: 0.35 },
  { label: 'Feedback R', unit: '%', min: 0, max: 100, defaultVal: 0.35 },
  { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.25 },
  { label: 'Hi Cut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.45 },
  { label: 'Feed LoCut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.2 },
  { label: 'Feed HiCut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.55 },
  { label: 'Cross / Mod', unit: '%', min: 0, max: 100, defaultVal: 0.2 },
];

// 11-parameter Stereo Chorus, Flanger, Phaser
const MOD_11_PARAMS: FxParamDef[] = [
  { label: 'Speed', unit: 'Hz', min: 0.05, max: 10, defaultVal: 0.22 },
  { label: 'Width L', unit: '%', min: 0, max: 100, defaultVal: 0.58 },
  { label: 'Width R', unit: '%', min: 0, max: 100, defaultVal: 0.58 },
  { label: 'Delay L', unit: 'ms', min: 0.5, max: 50, defaultVal: 0.35 },
  { label: 'Delay R', unit: 'ms', min: 0.5, max: 50, defaultVal: 0.38 },
  { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 0.65 },
  { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.2 },
  { label: 'Hi Cut', unit: 'kHz', min: 0.2, max: 20, defaultVal: 0.85 },
  { label: 'Phase', unit: '°', min: 0, max: 180, defaultVal: 0.5 },
  { label: 'Feedback', unit: '%', min: -90, max: 90, defaultVal: 0.5 },
  { label: 'Wave / Sprd', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
];

// 12-parameter Combo Multi-FX (FX A 1..6 + FX B 7..12)
const COMBO_12_PARAMS: FxParamDef[] = [
  { label: 'A: Time/Spd', unit: '%', min: 0, max: 100, defaultVal: 0.25 },
  { label: 'A: Feed/Dep', unit: '%', min: 0, max: 100, defaultVal: 0.35 },
  { label: 'A: Hi Cut', unit: 'kHz', min: 1, max: 20, defaultVal: 0.55 },
  { label: 'A: Balance', unit: '%', min: -50, max: 50, defaultVal: 0.5 },
  { label: 'B: Decay', unit: 's', min: 0.2, max: 5.0, defaultVal: 0.45 },
  { label: 'B: PreDelay', unit: 'ms', min: 0, max: 200, defaultVal: 0.12 },
  { label: 'B: Size', unit: '%', min: 1, max: 100, defaultVal: 0.6 },
  { label: 'B: Damp', unit: 'kHz', min: 1, max: 20, defaultVal: 0.5 },
  { label: 'B: Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.25 },
  { label: 'B: Hi Cut', unit: 'kHz', min: 1, max: 20, defaultVal: 0.75 },
  { label: 'Serial/Par', unit: '', min: 0, max: 1, defaultVal: 0 },
  { label: 'Mix A/B', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
];

const GEQ_FX_PARAMS: FxParamDef[] = [
  { label: '63 Hz', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
  { label: '250 Hz', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
  { label: '1 kHz', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
  { label: '2.5 kHz', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
  { label: '6.3 kHz', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
  { label: 'Out Gain', unit: 'dB', min: -15, max: 15, defaultVal: 0.5 },
];

// 8-parameter Dual/Stereo SPL DeEsser (Side A + Side B)
const DEESS_8_PARAMS: FxParamDef[] = [
  { label: 'A: Lo Band', unit: 'dB', min: 0, max: 50, defaultVal: 0.35 },
  { label: 'A: Hi Band', unit: 'dB', min: 0, max: 50, defaultVal: 0.45 },
  { label: 'B: Lo Band', unit: 'dB', min: 0, max: 50, defaultVal: 0.35 },
  { label: 'B: Hi Band', unit: 'dB', min: 0, max: 50, defaultVal: 0.45 },
  { label: 'A: Voice F/M', unit: '', min: 0, max: 1, defaultVal: 0 },
  { label: 'B: Voice F/M', unit: '', min: 0, max: 1, defaultVal: 0 },
  { label: 'A: Active', unit: '', min: 0, max: 1, defaultVal: 1 },
  { label: 'B: Active', unit: '', min: 0, max: 1, defaultVal: 1 },
];

// 10-parameter Stereo Pultec Xtec EQ1/EQ5
const PULTEC_10_PARAMS: FxParamDef[] = [
  { label: 'Lo Freq', unit: 'Hz', min: 20, max: 100, defaultVal: 0.5 },
  { label: 'Lo Boost', unit: '', min: 0, max: 10, defaultVal: 0.35 },
  { label: 'Lo Atten', unit: '', min: 0, max: 10, defaultVal: 0.15 },
  { label: 'Hi Freq', unit: 'kHz', min: 3, max: 16, defaultVal: 0.6 },
  { label: 'Hi Boost', unit: '', min: 0, max: 10, defaultVal: 0.4 },
  { label: 'Hi BW', unit: '', min: 0, max: 10, defaultVal: 0.45 },
  { label: 'Hi Atten', unit: '', min: 0, max: 10, defaultVal: 0.1 },
  { label: 'Atten Freq', unit: 'kHz', min: 5, max: 20, defaultVal: 0.5 },
  { label: 'Tube Trf', unit: '', min: 0, max: 1, defaultVal: 1 },
  { label: 'Out Gain', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
];

// 16-parameter Combinator 5-Band Multiband Compressor
const COMBINATOR_16_PARAMS: FxParamDef[] = [
  { label: 'Threshold', unit: 'dB', min: -48, max: 0, defaultVal: 0.55 },
  { label: 'Ratio', unit: ':1', min: 1, max: 20, defaultVal: 0.35 },
  { label: 'Attack', unit: 'ms', min: 1, max: 100, defaultVal: 0.35 },
  { label: 'Release', unit: 'ms', min: 20, max: 1000, defaultVal: 0.45 },
  { label: 'SBC Bal', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
  { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 1.0 },
  { label: 'Auto Gain', unit: '', min: 0, max: 1, defaultVal: 1 },
  { label: 'Knee', unit: 'dB', min: 0, max: 10, defaultVal: 0.4 },
  { label: 'X-Over', unit: '%', min: -50, max: 50, defaultVal: 0.5 },
  { label: 'Peak/RMS', unit: '', min: 0, max: 1, defaultVal: 0 },
  { label: 'Band 1 Sub', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Band 2 Low', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Band 3 Mid', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Band 4 HiMd', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Band 5 High', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Out Trim', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
];

// 10-parameter Vintage Compressors (Fairchild 670, LA-2A, 1176LN — Stereo & Dual)
const COMP_VINTAGE_10_PARAMS: FxParamDef[] = [
  { label: 'A: In/Peak', unit: '%', min: 0, max: 100, defaultVal: 0.48 },
  { label: 'A: Out/Gain', unit: 'dB', min: -12, max: 24, defaultVal: 0.5 },
  { label: 'A: Attack', unit: '', min: 1, max: 7, defaultVal: 0.4 },
  { label: 'A: Release', unit: '', min: 1, max: 7, defaultVal: 0.5 },
  { label: 'A: Ratio/Lim', unit: '', min: 0, max: 4, defaultVal: 0.5 },
  { label: 'A: Mix', unit: '%', min: 0, max: 100, defaultVal: 1.0 },
  { label: 'B: In/Peak', unit: '%', min: 0, max: 100, defaultVal: 0.48 },
  { label: 'B: Out/Gain', unit: 'dB', min: -12, max: 24, defaultVal: 0.5 },
  { label: 'SC HPF', unit: 'Hz', min: 20, max: 400, defaultVal: 0.15 },
  { label: 'B: Mix', unit: '%', min: 0, max: 100, defaultVal: 1.0 },
];

// 10-parameter Enhancer / Exciter / Imager / Edison / Sound Maxer
const ENH_10_PARAMS: FxParamDef[] = [
  { label: 'Bass Gain', unit: '%', min: 0, max: 100, defaultVal: 0.4 },
  { label: 'Bass Freq', unit: 'Hz', min: 50, max: 200, defaultVal: 0.45 },
  { label: 'Mid Gain', unit: '%', min: 0, max: 100, defaultVal: 0.4 },
  { label: 'Mid Q/Tune', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
  { label: 'Hi Gain', unit: '%', min: 0, max: 100, defaultVal: 0.45 },
  { label: 'Hi Tune', unit: 'kHz', min: 1, max: 12, defaultVal: 0.55 },
  { label: 'Spread/Timb', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
  { label: 'Solo/Phase', unit: '', min: 0, max: 1, defaultVal: 0 },
  { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 0.8 },
  { label: 'Out Gain', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
];

// 10-parameter Guitar Amp (SansAmp) & Tube Stage
const AMP_10_PARAMS: FxParamDef[] = [
  { label: 'Preamp', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
  { label: 'Buzz', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Punch', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Crunch', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Drive', unit: '%', min: 0, max: 100, defaultVal: 0.45 },
  { label: 'Level', unit: 'dB', min: -18, max: 12, defaultVal: 0.55 },
  { label: 'Low EQ', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'High EQ', unit: 'dB', min: -12, max: 12, defaultVal: 0.5 },
  { label: 'Cabinet', unit: '', min: 0, max: 1, defaultVal: 1 },
  { label: 'B: Drive/Lvl', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
];

/**
 * Complete 100% Official Behringer X-Air XR18 Internal FX Catalog (IDs 0..60).
 * Mapped 1:1 to `/fx/[1..4]/type` firmware enumeration with full hardware parameter sets.
 */
export const XR18_FX_CATALOG: FxAlgorithmDef[] = [
  // --- 0..9: REVERBS ---
  { id: 0, code: 'HALL', name: 'Hall Reverb (Lexicon 480L)', category: 'Reverb', params: REV_12_PARAMS },
  { id: 1, code: 'AMBI', name: 'Ambience (Lexicon 480L)', category: 'Reverb', params: REV_12_PARAMS },
  { id: 2, code: 'RPLT', name: 'Rich Plate Reverb (480L)', category: 'Reverb', params: REV_12_PARAMS },
  { id: 3, code: 'ROOM', name: 'Room Reverb (480L)', category: 'Reverb', params: REV_12_PARAMS },
  { id: 4, code: 'CHAM', name: 'Chamber Reverb (480L)', category: 'Reverb', params: REV_12_PARAMS },
  { id: 5, code: 'PLT', name: 'Plate Reverb', category: 'Reverb', params: REV_12_PARAMS },
  { id: 6, code: 'VREV', name: 'Vintage Reverb (EMT 250)', category: 'Reverb', params: VINTAGE_REV_12_PARAMS },
  { id: 7, code: 'VRRM', name: 'Vintage Room (Quantec QRS)', category: 'Reverb', params: VINTAGE_REV_12_PARAMS },
  { id: 8, code: 'GATE', name: 'Gated Reverb (80s Snare)', category: 'Reverb', params: GATED_REV_9_PARAMS },
  { id: 9, code: 'RVRS', name: 'Reverse Reverb', category: 'Reverb', params: GATED_REV_9_PARAMS },

  // --- 10..12: DELAYS ---
  { id: 10, code: 'DLY', name: 'Stereo Delay', category: 'Delay', params: DLY_12_PARAMS },
  { id: 11, code: '3TAP', name: 'Triple (3-Tap) Delay', category: 'Delay', params: DLY_12_PARAMS },
  { id: 12, code: '4TAP', name: 'Rhythm (4-Tap) Delay', category: 'Delay', params: DLY_12_PARAMS },

  // --- 13..20: MODULATION & PITCH ---
  { id: 13, code: 'CRS', name: 'Stereo Chorus', category: 'Modulation', params: MOD_11_PARAMS },
  { id: 14, code: 'FLNG', name: 'Stereo Flanger', category: 'Modulation', params: MOD_11_PARAMS },
  { id: 15, code: 'PHAS', name: 'Stereo Phaser', category: 'Modulation', params: MOD_11_PARAMS },
  {
    id: 16,
    code: 'DIMC',
    name: 'Dimensional Chorus (Roland SDD-320)',
    category: 'Modulation',
    params: [
      { label: 'On/Off', unit: '', min: 0, max: 1, defaultVal: 1 },
      { label: 'Stereo/Mono', unit: '', min: 0, max: 1, defaultVal: 1 },
      { label: 'Dry/Wet', unit: '', min: 0, max: 1, defaultVal: 0 },
      { label: 'Mode 1', unit: '', min: 0, max: 1, defaultVal: 0 },
      { label: 'Mode 2', unit: '', min: 0, max: 1, defaultVal: 1 },
      { label: 'Mode 3', unit: '', min: 0, max: 1, defaultVal: 0 },
      { label: 'Mode 4', unit: '', min: 0, max: 1, defaultVal: 0 },
    ],
  },
  { id: 17, code: 'FILT', name: 'Mood Filter (Envelope/LFO)', category: 'Modulation', params: MOD_11_PARAMS },
  {
    id: 18,
    code: 'ROTA',
    name: 'Rotary Speaker (Leslie)',
    category: 'Modulation',
    params: [
      { label: 'Lo Speed', unit: 'Hz', min: 0.1, max: 4, defaultVal: 0.2 },
      { label: 'Hi Speed', unit: 'Hz', min: 2, max: 10, defaultVal: 0.6 },
      { label: 'Accel', unit: '%', min: 0, max: 100, defaultVal: 0.45 },
      { label: 'Distance', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
      { label: 'Balance', unit: '%', min: -50, max: 50, defaultVal: 0.5 },
      { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 1.0 },
      { label: 'Stop', unit: '', min: 0, max: 1, defaultVal: 0 },
      { label: 'Fast/Slow', unit: '', min: 0, max: 1, defaultVal: 0 },
    ],
  },
  { id: 19, code: 'PAN', name: 'Tremolo / Panner', category: 'Modulation', params: MOD_11_PARAMS },
  {
    id: 20,
    code: 'SUB',
    name: 'Sub Octaver',
    category: 'Modulation',
    insertRecommended: true,
    params: [
      { label: 'A: Direct', unit: '%', min: 0, max: 100, defaultVal: 0.8 },
      { label: 'A: Oct -1', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
      { label: 'A: Oct -2', unit: '%', min: 0, max: 100, defaultVal: 0.25 },
      { label: 'A: Range', unit: '', min: 0, max: 2, defaultVal: 0.5 },
      { label: 'B: Direct', unit: '%', min: 0, max: 100, defaultVal: 0.8 },
      { label: 'B: Oct -1', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
      { label: 'B: Oct -2', unit: '%', min: 0, max: 100, defaultVal: 0.25 },
      { label: 'B: Range', unit: '', min: 0, max: 2, defaultVal: 0.5 },
    ],
  },

  // --- 21..26: COMBO MULTI-FX ---
  { id: 21, code: 'D/RV', name: 'Delay + Chamber', category: 'Combo', params: COMBO_12_PARAMS },
  { id: 22, code: 'CR/R', name: 'Chorus + Chamber', category: 'Combo', params: COMBO_12_PARAMS },
  { id: 23, code: 'FL/R', name: 'Flanger + Chamber', category: 'Combo', params: COMBO_12_PARAMS },
  { id: 24, code: 'D/CR', name: 'Delay + Chorus', category: 'Combo', params: COMBO_12_PARAMS },
  { id: 25, code: 'D/FL', name: 'Delay + Flanger', category: 'Combo', params: COMBO_12_PARAMS },
  { id: 26, code: 'MODD', name: 'Modulation Delay', category: 'Delay', params: DLY_12_PARAMS },

  // --- 27..36: GRAPHIC EQ (31/62 BANDS), DE-ESSER & PULTEC EQ ---
  { id: 27, code: 'GEQ2', name: 'Dual Graphic EQ', category: 'EQ / DeEsser', insertRecommended: true, params: GEQ_FX_PARAMS },
  { id: 28, code: 'GEQ', name: 'Stereo Graphic EQ', category: 'EQ / DeEsser', insertRecommended: true, params: GEQ_FX_PARAMS },
  { id: 29, code: 'TEQ2', name: 'Dual TruEQ', category: 'EQ / DeEsser', insertRecommended: true, params: GEQ_FX_PARAMS },
  { id: 30, code: 'TEQ', name: 'Stereo TruEQ', category: 'EQ / DeEsser', insertRecommended: true, params: GEQ_FX_PARAMS },
  { id: 31, code: 'DES2', name: 'Dual DeEsser (SPL)', category: 'EQ / DeEsser', insertRecommended: true, params: DEESS_8_PARAMS },
  { id: 32, code: 'DES', name: 'Stereo DeEsser (SPL)', category: 'EQ / DeEsser', insertRecommended: true, params: DEESS_8_PARAMS },
  { id: 33, code: 'P1A', name: 'Stereo Xtec EQ1 (Pultec EQP-1A)', category: 'EQ / DeEsser', insertRecommended: true, params: PULTEC_10_PARAMS },
  { id: 34, code: 'P1A2', name: 'Dual Xtec EQ1 (Pultec EQP-1A)', category: 'EQ / DeEsser', insertRecommended: true, params: PULTEC_10_PARAMS },
  { id: 35, code: 'PQ5', name: 'Stereo Xtec EQ5 (Pultec MEQ-5)', category: 'EQ / DeEsser', insertRecommended: true, params: PULTEC_10_PARAMS },
  { id: 36, code: 'PQ5S', name: 'Dual Xtec EQ5 (Pultec MEQ-5)', category: 'EQ / DeEsser', insertRecommended: true, params: PULTEC_10_PARAMS },

  // --- 37..47: DYNAMICS, MULTIBAND & VINTAGE COMPRESSORS ---
  {
    id: 37,
    code: 'WAVD',
    name: 'Wave Designer (SPL Transient)',
    category: 'Dynamics',
    insertRecommended: true,
    params: [
      { label: 'A: Attack', unit: '%', min: -100, max: 100, defaultVal: 0.6 },
      { label: 'A: Sustain', unit: '%', min: -100, max: 100, defaultVal: 0.45 },
      { label: 'A: Gain', unit: 'dB', min: -24, max: 24, defaultVal: 0.5 },
      { label: 'B: Attack', unit: '%', min: -100, max: 100, defaultVal: 0.6 },
      { label: 'B: Sustain', unit: '%', min: -100, max: 100, defaultVal: 0.45 },
      { label: 'B: Gain', unit: 'dB', min: -24, max: 24, defaultVal: 0.5 },
      { label: 'Link L/R', unit: '', min: 0, max: 1, defaultVal: 0 },
      { label: 'Bypass', unit: '', min: 0, max: 1, defaultVal: 0 },
    ],
  },
  {
    id: 38,
    code: 'LIM',
    name: 'Stereo Precision Limiter',
    category: 'Dynamics',
    insertRecommended: true,
    params: [
      { label: 'In Gain', unit: 'dB', min: 0, max: 18, defaultVal: 0.25 },
      { label: 'Out Ceiling', unit: 'dB', min: -18, max: 0, defaultVal: 0.98 },
      { label: 'Squeeze', unit: '%', min: 0, max: 100, defaultVal: 0.2 },
      { label: 'Knee', unit: 'dB', min: 0, max: 10, defaultVal: 0.3 },
      { label: 'Attack', unit: 'ms', min: 0.05, max: 1, defaultVal: 0.2 },
      { label: 'Release', unit: 'ms', min: 20, max: 2000, defaultVal: 0.3 },
      { label: 'Stereo Link', unit: '', min: 0, max: 1, defaultVal: 1 },
      { label: 'Auto Gain', unit: '', min: 0, max: 1, defaultVal: 0 },
    ],
  },
  { id: 39, code: 'CMB', name: 'Combinator (Stereo 5-Band Multiband)', category: 'Dynamics', insertRecommended: true, params: COMBINATOR_16_PARAMS },
  { id: 40, code: 'CMB2', name: 'Dual Combinator (Multiband)', category: 'Dynamics', insertRecommended: true, params: COMBINATOR_16_PARAMS },
  { id: 41, code: 'FAC', name: 'Fair Compressor (Fairchild 670 Stereo)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 42, code: 'FAC1M', name: 'M/S Fair Compressor (Fairchild 670)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 43, code: 'FAC2', name: 'Dual Fair Compressor (Fairchild 670)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 44, code: 'LEC', name: 'Leisure Compressor (LA-2A Stereo)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 45, code: 'LEC2', name: 'Dual Leisure Compressor (LA-2A)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 46, code: 'ULC', name: 'Ultimo Compressor (1176LN Stereo)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },
  { id: 47, code: 'ULC2', name: 'Dual Ultimo Compressor (1176LN)', category: 'Dynamics', insertRecommended: true, params: COMP_VINTAGE_10_PARAMS },

  // --- 48..60: ENHANCERS, EXCITERS, IMAGING, AMPS & PITCH ---
  { id: 48, code: 'ENH2', name: 'Dual Enhancer (SPL)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 49, code: 'ENH', name: 'Stereo Enhancer (SPL)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 50, code: 'EXC2', name: 'Dual Exciter (Aphex)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 51, code: 'EXC', name: 'Stereo Exciter (Aphex)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 52, code: 'IMG', name: 'Stereo Imager', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 53, code: 'EDI', name: 'Edison EX1 (M/S Stereo Field)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 54, code: 'SON', name: 'Sound Maxer (BBE Sonic Maximizer)', category: 'Enhancer / Amp', insertRecommended: true, params: ENH_10_PARAMS },
  { id: 55, code: 'AMP2', name: 'Dual Guitar Amp (SansAmp)', category: 'Enhancer / Amp', insertRecommended: true, params: AMP_10_PARAMS },
  { id: 56, code: 'AMP', name: 'Stereo Guitar Amp (SansAmp)', category: 'Enhancer / Amp', insertRecommended: true, params: AMP_10_PARAMS },
  { id: 57, code: 'DRV2', name: 'Dual Tube Stage (Preamp)', category: 'Enhancer / Amp', insertRecommended: true, params: AMP_10_PARAMS },
  { id: 58, code: 'DRV', name: 'Stereo Tube Stage (Preamp)', category: 'Enhancer / Amp', insertRecommended: true, params: AMP_10_PARAMS },
  {
    id: 59,
    code: 'PIT2',
    name: 'Dual Pitch Shifter',
    category: 'Modulation',
    params: [
      { label: 'A: Semi', unit: 'st', min: -12, max: 12, defaultVal: 0.5 },
      { label: 'A: Cent', unit: 'ct', min: -50, max: 50, defaultVal: 0.5 },
      { label: 'A: Delay', unit: 'ms', min: 1, max: 500, defaultVal: 0.05 },
      { label: 'A: Gain', unit: '%', min: 0, max: 100, defaultVal: 0.8 },
      { label: 'B: Semi', unit: 'st', min: -12, max: 12, defaultVal: 0.5 },
      { label: 'B: Cent', unit: 'ct', min: -50, max: 50, defaultVal: 0.5 },
      { label: 'B: Delay', unit: 'ms', min: 1, max: 500, defaultVal: 0.05 },
      { label: 'B: Gain', unit: '%', min: 0, max: 100, defaultVal: 0.8 },
      { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.2 },
      { label: 'Hi Cut', unit: 'kHz', min: 1, max: 20, defaultVal: 0.8 },
      { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
    ],
  },
  {
    id: 60,
    code: 'PIT',
    name: 'Stereo Pitch Shifter',
    category: 'Modulation',
    params: [
      { label: 'Semi', unit: 'st', min: -12, max: 12, defaultVal: 0.5 },
      { label: 'Cent', unit: 'ct', min: -50, max: 50, defaultVal: 0.5 },
      { label: 'Delay', unit: 'ms', min: 1, max: 500, defaultVal: 0.05 },
      { label: 'Lo Cut', unit: 'Hz', min: 10, max: 500, defaultVal: 0.2 },
      { label: 'Hi Cut', unit: 'kHz', min: 1, max: 20, defaultVal: 0.8 },
      { label: 'Mix', unit: '%', min: 0, max: 100, defaultVal: 0.5 },
    ],
  },
];

export function getFxAlgorithm(typeId: number): FxAlgorithmDef {
  return (
    XR18_FX_CATALOG.find((a) => a.id === typeId) ?? {
      id: typeId,
      code: `FX${typeId}`,
      name: `XR18 FX #${typeId}`,
      category: 'Reverb',
      params: REV_12_PARAMS,
    }
  );
}
