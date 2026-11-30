import {
  GEQ_BANDS_31,
  type ChannelIconId,
  type ChannelStripState,
  type EqBand,
  type HwSnapshotSlot,
  type MixerState,
  type RoutingMatrixState,
  type SendState,
  type Xr18ColorIndex,
  eqFreqHzToNorm,
  eqGainDbToNorm,
  eqQValToNorm,
  gainDbToNorm,
  hpfHzToNorm,
  dbToFader,
  getFxAlgorithm,
} from '@aura18/shared';
import type { OscArg } from './oscCodec.js';

function defaultBands(count: 4 | 6, preset?: Partial<EqBand>[]): EqBand[] {
  const baseFreqs = count === 4 ? [100, 450, 2200, 8000] : [80, 250, 800, 2200, 6000, 12000];
  return baseFreqs.map((hz, i) => ({
    type: i === 0 ? 1 : i === count - 1 ? 4 : 2,
    f: eqFreqHzToNorm(hz),
    g: 0.5,
    q: eqQValToNorm(1.4),
    ...(preset?.[i] ?? {}),
  }));
}

function defaultSends(): SendState[] {
  return Array.from({ length: 10 }, (_, idx) => ({
    level: idx < 6 ? dbToFader(-12) : dbToFader(-18),
    pan: 0.5,
    tap: idx < 6 ? 3 : 4, // PreFader (3) for monitor buses, PostFader (4) for FX
    on: true,
  }));
}

interface ChannelSeed {
  name: string;
  role: string;
  color: Xr18ColorIndex;
  gainDb: number;
  faderDb: number;
  pan?: number;
  phantom?: boolean;
  hpfOn?: boolean;
  hpfHz?: number;
  eqOn?: boolean;
  eq?: Partial<EqBand>[];
  compOn?: boolean;
  gateOn?: boolean;
  dca?: number;
  muteGrp?: number;
}

const BAND_SEEDS: ChannelSeed[] = [
  {
    name: 'Kick', role: 'Kick Drum', color: 1, gainDb: 18, faderDb: -1.5, hpfOn: false, eqOn: true,
    eq: [
      { type: 2, f: eqFreqHzToNorm(62), g: eqGainDbToNorm(4.5), q: eqQValToNorm(1.8) },
      { type: 2, f: eqFreqHzToNorm(320), g: eqGainDbToNorm(-5.5), q: eqQValToNorm(2.2) },
      { type: 2, f: eqFreqHzToNorm(3800), g: eqGainDbToNorm(3.5), q: eqQValToNorm(1.6) },
      { type: 4, f: eqFreqHzToNorm(9000), g: eqGainDbToNorm(0), q: eqQValToNorm(1.2) },
    ],
    compOn: true, gateOn: true, dca: 0b0001,
  },
  {
    name: 'Snare', role: 'Snare Top', color: 1, gainDb: 22, faderDb: -2.0, hpfOn: true, hpfHz: 95, eqOn: true,
    eq: [
      { type: 2, f: eqFreqHzToNorm(190), g: eqGainDbToNorm(3.0), q: eqQValToNorm(1.6) },
      { type: 2, f: eqFreqHzToNorm(680), g: eqGainDbToNorm(-3.5), q: eqQValToNorm(2.5) },
      { type: 2, f: eqFreqHzToNorm(4200), g: eqGainDbToNorm(2.5), q: eqQValToNorm(1.5) },
      { type: 4, f: eqFreqHzToNorm(8500), g: eqGainDbToNorm(2.0), q: eqQValToNorm(1.1) },
    ],
    compOn: true, gateOn: true, dca: 0b0001,
  },
  { name: 'Hi-Hat', role: 'Hi-Hat', color: 1, gainDb: 24, faderDb: -9.5, pan: 0.35, phantom: true, hpfOn: true, hpfHz: 280, eqOn: true, dca: 0b0001 },
  { name: 'OH L', role: 'Overhead L', color: 1, gainDb: 26, faderDb: -7.0, pan: 0.15, phantom: true, hpfOn: true, hpfHz: 220, eqOn: true, dca: 0b0001 },
  { name: 'OH R', role: 'Overhead R', color: 1, gainDb: 26, faderDb: -7.0, pan: 0.85, phantom: true, hpfOn: true, hpfHz: 220, eqOn: true, dca: 0b0001 },
  {
    name: 'Bass DI', role: 'Electric Bass', color: 4, gainDb: 14, faderDb: -2.5, hpfOn: true, hpfHz: 40, eqOn: true,
    eq: [
      { type: 1, f: eqFreqHzToNorm(85), g: eqGainDbToNorm(2.5), q: eqQValToNorm(1.0) },
      { type: 2, f: eqFreqHzToNorm(260), g: eqGainDbToNorm(-2.5), q: eqQValToNorm(2.0) },
      { type: 2, f: eqFreqHzToNorm(900), g: eqGainDbToNorm(2.0), q: eqQValToNorm(1.5) },
      { type: 5, f: eqFreqHzToNorm(6500), g: eqGainDbToNorm(0), q: eqQValToNorm(0.9) },
    ],
    compOn: true, dca: 0b0010,
  },
  { name: 'E.Gtr L', role: 'Electric Guitar', color: 3, gainDb: 16, faderDb: -5.0, pan: 0.28, hpfOn: true, hpfHz: 110, eqOn: true, dca: 0b0010 },
  { name: 'E.Gtr R', role: 'Electric Guitar', color: 3, gainDb: 16, faderDb: -5.5, pan: 0.72, hpfOn: true, hpfHz: 110, eqOn: true, dca: 0b0010 },
  { name: 'Ac.Gtr', role: 'Acoustic Guitar', color: 2, gainDb: 20, faderDb: -6.5, pan: 0.62, phantom: true, hpfOn: true, hpfHz: 125, eqOn: true, compOn: true, dca: 0b0010 },
  { name: 'Keys L', role: 'Keyboard L', color: 6, gainDb: 8, faderDb: -6.0, pan: 0.2, hpfOn: true, hpfHz: 80, dca: 0b0010 },
  { name: 'Keys R', role: 'Keyboard R', color: 6, gainDb: 8, faderDb: -6.0, pan: 0.8, hpfOn: true, hpfHz: 80, dca: 0b0010 },
  {
    name: 'Lead Vox', role: 'Lead Vocal', color: 5, gainDb: 34, faderDb: 0.0, hpfOn: true, hpfHz: 115, eqOn: true,
    eq: [
      { type: 2, f: eqFreqHzToNorm(240), g: eqGainDbToNorm(-2.5), q: eqQValToNorm(1.8) },
      { type: 2, f: eqFreqHzToNorm(1400), g: eqGainDbToNorm(1.0), q: eqQValToNorm(1.5) },
      { type: 2, f: eqFreqHzToNorm(3600), g: eqGainDbToNorm(3.0), q: eqQValToNorm(1.4) },
      { type: 4, f: eqFreqHzToNorm(10500), g: eqGainDbToNorm(2.5), q: eqQValToNorm(0.9) },
    ],
    compOn: true, dca: 0b0100, muteGrp: 0b0001,
  },
  { name: 'BVox 1', role: 'Backing Vocal', color: 13, gainDb: 30, faderDb: -6.0, pan: 0.35, hpfOn: true, hpfHz: 140, eqOn: true, compOn: true, dca: 0b0100, muteGrp: 0b0001 },
  { name: 'BVox 2', role: 'Backing Vocal', color: 13, gainDb: 30, faderDb: -6.5, pan: 0.65, hpfOn: true, hpfHz: 140, eqOn: true, compOn: true, dca: 0b0100, muteGrp: 0b0001 },
  { name: 'Sax', role: 'Tenor Sax', color: 11, gainDb: 24, faderDb: -4.5, pan: 0.58, phantom: true, hpfOn: true, hpfHz: 130, eqOn: true, compOn: true, dca: 0b0010 },
  { name: 'Click/Cue', role: 'Metronome', color: 7, gainDb: 6, faderDb: -90, pan: 0.5, dca: 0 },
];

const DEFAULT_CH_ICONS: ChannelIconId[] = [
  'kick', 'snare', 'hihat', 'ohl', 'ohr',
  'bass', 'egtr', 'egtr', 'agtr', 'keys', 'synth',
  'vox', 'bvox', 'bvox', 'band', 'click',
];

export function createDefaultMixerState(): MixerState {
  const channels: ChannelStripState[] = BAND_SEEDS.map((seed, i) => {
    const idx = i + 1;
    const pad = String(idx).padStart(2, '0');
    const sends = defaultSends();
    // Put some realistic FX reverb sends on vocals & snare
    if (idx === 12) sends[6].level = dbToFader(-4);
    if (idx === 12) sends[8].level = dbToFader(-9);
    if (idx === 13 || idx === 14) sends[6].level = dbToFader(-6);
    if (idx === 2) sends[7].level = dbToFader(-7);

    return {
      id: `ch/${pad}`,
      kind: 'ch',
      index: idx,
      name: seed.name,
      color: seed.color,
      icon: DEFAULT_CH_ICONS[i] ?? 'none',
      role: seed.role,
      fader: dbToFader(seed.faderDb),
      pan: seed.pan ?? 0.5,
      on: true,
      solo: false,
      stereoLink: idx === 4 || idx === 10,
      preamp: {
        gain: gainDbToNorm(seed.gainDb),
        phantom48v: seed.phantom ?? false,
        invert: false,
        hpfOn: seed.hpfOn ?? false,
        hpfFreq: hpfHzToNorm(seed.hpfHz ?? 80),
        usbReturn: false,
      },
      eq: {
        on: seed.eqOn ?? false,
        bands: defaultBands(4, seed.eq),
      },
      gate: {
        on: seed.gateOn ?? false,
        thr: 0.35,
        range: 0.45,
        attack: 0.08,
        hold: 0.25,
        release: 0.32,
        mode: 3,
      },
      dyn: {
        on: seed.compOn ?? false,
        mode: 0,
        thr: 0.62,
        ratio: 4, // 2.5:1
        knee: 0.4,
        mgain: 0.15,
        attack: 0.18,
        hold: 0.1,
        release: 0.35,
        mix: 1.0,
      },
      sends,
      muteGroups: seed.muteGrp ?? 0,
      dcaGroups: seed.dca ?? 0,
      insertSlot: 0,
      insertOn: false,
      automixGroup: 0,
      automixWeight: 0.5,
    };
  });

  const aux: ChannelStripState = {
    id: 'aux',
    kind: 'aux',
    index: 0,
    name: 'Backing 17/18',
    color: 14,
    icon: 'playback',
    role: 'Stereo Playback',
    fader: dbToFader(-8),
    pan: 0.5,
    on: true,
    solo: false,
    eq: { on: false, bands: defaultBands(4) },
    sends: defaultSends(),
    muteGroups: 0,
    dcaGroups: 0,
  };

  const fxNames = ['Hall Vox', 'Plate Drum', 'Tap Delay', 'Chorus'];
  const fxReturns: ChannelStripState[] = fxNames.map((name, i) => ({
    id: `fxrtn/${i + 1}`,
    kind: 'fxrtn',
    index: i + 1,
    name,
    color: 6,
    icon: 'fx',
    role: 'FX Return',
    fader: dbToFader(-6),
    pan: 0.5,
    on: true,
    solo: false,
    eq: { on: false, bands: defaultBands(4) },
    sends: defaultSends().slice(0, 6),
    muteGroups: 0b0010,
    dcaGroups: 0b1000,
  }));

  const busNames = ['IEM Vox', 'IEM Drums', 'IEM Bass', 'IEM Gtr', 'Wedge Keys', 'Sub / Aux'];
  const buses: ChannelStripState[] = busNames.map((name, i) => ({
    id: `bus/${i + 1}`,
    kind: 'bus',
    index: i + 1,
    name,
    color: 10,
    icon: 'monitor',
    role: 'Monitor Bus',
    fader: dbToFader(0),
    pan: 0.5,
    on: true,
    solo: false,
    eq: { on: true, bands: defaultBands(6), mode: 'peq', geq: new Array(31).fill(0.5) },
    dyn: {
      on: false, mode: 0, thr: 0.75, ratio: 3, knee: 0.4, mgain: 0,
      attack: 0.2, hold: 0.1, release: 0.35, mix: 1,
    },
    muteGroups: 0,
    dcaGroups: 0,
  }));

  const dcaNames = ['Drums', 'Band', 'Vocals', 'FX'];
  const dcaColors: Xr18ColorIndex[] = [1, 3, 5, 6];
  const dcas: ChannelStripState[] = dcaNames.map((name, i) => ({
    id: `dca/${i + 1}`,
    kind: 'dca',
    index: i + 1,
    name,
    color: dcaColors[i],
    icon: 'dca',
    role: 'DCA Group',
    fader: dbToFader(0),
    pan: 0.5,
    on: true,
    solo: false,
    muteGroups: 0,
    dcaGroups: 0,
  }));

  const lr: ChannelStripState = {
    id: 'lr',
    kind: 'lr',
    index: 0,
    name: 'MAIN LR',
    color: 7,
    icon: 'speaker',
    role: 'Master Output',
    fader: dbToFader(0),
    pan: 0.5,
    on: true,
    solo: false,
    eq: { on: true, bands: defaultBands(6), mode: 'peq', geq: new Array(31).fill(0.5) },
    dyn: {
      on: true, mode: 0, thr: 0.85, ratio: 2, knee: 0.5, mgain: 0.05,
      attack: 0.25, hold: 0.1, release: 0.4, mix: 1,
    },
    muteGroups: 0,
    dcaGroups: 0,
  };

  const defaultHwNames: Record<number, string> = {
    1: 'Band Base Live',
    2: 'Club Acustico',
    3: 'Piazza Estiva',
    4: 'Prova Sala IEM',
  };
  const hwSnapshots: HwSnapshotSlot[] = Array.from({ length: 64 }, (_, i) => ({
    slot: i + 1,
    name: defaultHwNames[i + 1] ?? '',
  }));

  return {
    connection: {
      mode: 'demo',
      connected: true,
      mixerIp: null,
      mixerName: 'XR18 Simulatore (Demo)',
      mixerModel: 'XR18',
      firmware: '1.22-sim',
      lastSeenMs: Date.now(),
      pingMs: 1,
      packetLossPct: 0,
    },
    channels,
    aux,
    fxReturns,
    buses,
    dcas,
    lr,
    muteGroups: [false, false, false, false],
    fxSlots: [0, 2, 10, 13].map((typeId, idx) => {
      const alg = getFxAlgorithm(typeId);
      return {
        index: idx + 1,
        type: alg.id,
        typeName: alg.name,
        insert: false,
        params: alg.params.map((p) => p.defaultVal),
      };
    }),
    rtaSource: 'lr',
    soloLevel: 0.75,
    soloConfig: { chMode: 'pfl', busMode: 'afl', dim: false, mono: false },
    linkCfg: { preamp: false, eq: true, dyn: true, fdrmute: true },
    hwSnapshots,
    activeHwSnapshot: 1,
    routing: createDefaultRoutingMatrix(),
    automixOn: false,
    autoFxSpeechOn: false,
    autoFxDuckingActive: false,
  };
}

/** Find a strip inside MixerState by its id */
export function findStrip(state: MixerState, stripId: string): ChannelStripState | undefined {
  if (stripId === 'lr') return state.lr;
  if (stripId === 'aux') return state.aux;
  if (stripId.startsWith('ch/')) return state.channels.find((c) => c.id === stripId);
  if (stripId.startsWith('fxrtn/')) return state.fxReturns.find((c) => c.id === stripId);
  if (stripId.startsWith('bus/')) return state.buses.find((c) => c.id === stripId);
  if (stripId.startsWith('dca/')) return state.dcas.find((c) => c.id === stripId);
  return undefined;
}

/**
 * Translate a UI (stripId, path, value) update into the official Behringer XR18 OSC address + argument.
 */
export function toXr18Osc(
  stripId: string,
  path: string,
  value: unknown,
): { address: string; arg: OscArg } | null {
  // Determine XR18 OSC prefix
  const prefix =
    stripId === 'aux'
      ? '/rtn/aux'
      : stripId.startsWith('fxrtn/')
        ? `/rtn/${stripId.split('/')[1]}`
        : `/${stripId}`;

  if (path === 'fader') {
    const addr = stripId.startsWith('dca/') ? `${prefix}/fader` : `${prefix}/mix/fader`;
    return { address: addr, arg: { type: 'f', value: Number(value) } };
  }
  if (path === 'pan') {
    return { address: `${prefix}/mix/pan`, arg: { type: 'f', value: Number(value) } };
  }
  if (path === 'on') {
    const addr = stripId.startsWith('dca/') ? `${prefix}/on` : `${prefix}/mix/on`;
    return { address: addr, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'solo') {
    const soloIdx = stripIdToSoloSwitch(stripId);
    if (soloIdx !== null) {
      return {
        address: `/-stat/solosw/${String(soloIdx).padStart(2, '0')}`,
        arg: { type: 'i', value: value ? 1 : 0 },
      };
    }
    return null;
  }
  if (path === 'name') {
    return { address: `${prefix}/config/name`, arg: { type: 's', value: String(value) } };
  }
  if (path === 'color') {
    return { address: `${prefix}/config/color`, arg: { type: 'i', value: Number(value) } };
  }
  if (path === 'preamp.gain' && stripId.startsWith('ch/')) {
    const chNum = stripId.split('/')[1];
    return { address: `/headamp/${chNum}/gain`, arg: { type: 'f', value: Number(value) } };
  }
  if (path === 'preamp.phantom48v' && stripId.startsWith('ch/')) {
    const chNum = stripId.split('/')[1];
    return { address: `/headamp/${chNum}/phantom`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'preamp.invert') {
    return { address: `${prefix}/preamp/invert`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'preamp.hpfOn') {
    return { address: `${prefix}/preamp/hpon`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'preamp.hpfFreq') {
    return { address: `${prefix}/preamp/hpf`, arg: { type: 'f', value: Number(value) } };
  }
  if (path === 'preamp.usbReturn') {
    return { address: `${prefix}/preamp/rtnsw`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'eq.on') {
    return { address: `${prefix}/eq/on`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'eq.mode') {
    return { address: `${prefix}/eq/mode`, arg: { type: 'i', value: value === 'geq' ? 1 : 0 } };
  }
  const geqMatch = /^eq\.geq\.(\d+)$/.exec(path);
  if (geqMatch) {
    const idx = Number(geqMatch[1]);
    const info = GEQ_BANDS_31[idx];
    if (info) {
      return { address: `${prefix}/geq/${info.oscKey}`, arg: { type: 'f', value: Number(value) } };
    }
  }
  const eqMatch = /^eq\.bands\.(\d+)\.(type|f|g|q)$/.exec(path);
  if (eqMatch) {
    const bandNum = Number(eqMatch[1]) + 1;
    const field = eqMatch[2];
    return {
      address: `${prefix}/eq/${bandNum}/${field}`,
      arg: field === 'type' ? { type: 'i', value: Number(value) } : { type: 'f', value: Number(value) },
    };
  }
  const gateMatch = /^gate\.(on|thr|range|attack|hold|release|mode|keysrc|filterOn|filterType|filterFreq)$/.exec(path);
  if (gateMatch) {
    const field = gateMatch[1];
    if (field === 'filterOn') return { address: `${prefix}/gate/filter/on`, arg: { type: 'i', value: value ? 1 : 0 } };
    if (field === 'filterType') return { address: `${prefix}/gate/filter/type`, arg: { type: 'i', value: Number(value) } };
    if (field === 'filterFreq') return { address: `${prefix}/gate/filter/f`, arg: { type: 'f', value: Number(value) } };
    const isInt = field === 'on' || field === 'mode' || field === 'keysrc';
    return {
      address: `${prefix}/gate/${field}`,
      arg: isInt ? { type: 'i', value: field === 'on' ? (value ? 1 : 0) : Number(value) } : { type: 'f', value: Number(value) },
    };
  }
  const dynMatch = /^dyn\.(on|mode|thr|ratio|knee|mgain|attack|hold|release|mix|keysrc|filterOn|filterType|filterFreq)$/.exec(path);
  if (dynMatch) {
    const field = dynMatch[1];
    if (field === 'filterOn') return { address: `${prefix}/dyn/filter/on`, arg: { type: 'i', value: value ? 1 : 0 } };
    if (field === 'filterType') return { address: `${prefix}/dyn/filter/type`, arg: { type: 'i', value: Number(value) } };
    if (field === 'filterFreq') return { address: `${prefix}/dyn/filter/f`, arg: { type: 'f', value: Number(value) } };
    const isInt = field === 'on' || field === 'mode' || field === 'ratio' || field === 'keysrc';
    return {
      address: `${prefix}/dyn/${field}`,
      arg: isInt ? { type: 'i', value: field === 'on' ? (value ? 1 : 0) : Number(value) } : { type: 'f', value: Number(value) },
    };
  }
  const sendMatch = /^sends\.(\d+)\.(level|pan|tap)$/.exec(path);
  if (sendMatch) {
    // NOTE: `sends.N.on` has no XR18 equivalent (it is an AURA mute rendered as level -oo by
    // MixerEngine), so it intentionally maps to nothing here. Never map it to `grpon`.
    const sendNum = String(Number(sendMatch[1]) + 1).padStart(2, '0');
    const field = sendMatch[2];
    return {
      address: `${prefix}/mix/${sendNum}/${field}`,
      arg: field === 'tap' ? { type: 'i', value: Number(value) } : { type: 'f', value: Number(value) },
    };
  }
  if (path === 'muteGroups') {
    return { address: `${prefix}/grp/mute`, arg: { type: 'i', value: Number(value) } };
  }
  if (path === 'dcaGroups') {
    return { address: `${prefix}/grp/dca`, arg: { type: 'i', value: Number(value) } };
  }
  if (path === 'insertOn') {
    return { address: `${prefix}/insert/on`, arg: { type: 'i', value: value ? 1 : 0 } };
  }
  if (path === 'insertSlot') {
    return { address: `${prefix}/insert/sel`, arg: { type: 'i', value: Number(value) } };
  }
  if (path === 'automixGroup' && stripId.startsWith('ch/')) {
    return { address: `${prefix}/automix/group`, arg: { type: 'i', value: Number(value) } };
  }
  if (path === 'automixWeight' && stripId.startsWith('ch/')) {
    return { address: `${prefix}/automix/weight`, arg: { type: 'f', value: Number(value) } };
  }
  return null;
}

export function createDefaultRoutingMatrix(): RoutingMatrixState {
  return {
    auxOut: Array.from({ length: 6 }, (_, i) => ({ src: 26 + i, pos: 8 })), // Bus 1..6 Post-Fader
    usbOut: Array.from({ length: 18 }, (_, i) =>
      i < 16 ? { src: i, pos: 0 } : { src: 36 + (i - 16), pos: 8 },
    ), // USB 1..16 = Ch 1..16 Analog In, USB 17..18 = Main L/R Post-Fader
    p16Out: Array.from({ length: 16 }, (_, i) => ({ src: i, pos: 4 })), // Ch 1..16 Post-EQ
    mainOut: [
      { src: 36, pos: 8 }, // Main L Post-Fader
      { src: 37, pos: 8 }, // Main R Post-Fader
    ],
  };
}

/** Map stripId <-> XR18 /-stat/solosw/01..54 index */
export function stripIdToSoloSwitch(stripId: string): number | null {
  if (stripId.startsWith('ch/')) return Number(stripId.split('/')[1]); // 1..16
  if (stripId === 'aux') return 17;
  if (stripId.startsWith('fxrtn/')) return 18 + Number(stripId.split('/')[1]); // 19..22
  if (stripId.startsWith('bus/')) return 39 + Number(stripId.split('/')[1]); // 40..45
  if (stripId === 'lr') return 50;
  if (stripId.startsWith('dca/')) return 50 + Number(stripId.split('/')[1]); // 51..54
  return null;
}

export function soloSwitchToStripId(sw: number): string | null {
  if (sw >= 1 && sw <= 16) return `ch/${String(sw).padStart(2, '0')}`;
  if (sw === 17 || sw === 18) return 'aux';
  if (sw >= 19 && sw <= 22) return `fxrtn/${sw - 18}`;
  if (sw >= 40 && sw <= 45) return `bus/${sw - 39}`;
  if (sw === 50) return 'lr';
  if (sw >= 51 && sw <= 54) return `dca/${sw - 50}`;
  return null;
}

/** Apply a dotted path update directly onto a ChannelStripState object; returns previous value */
export function applyPathToStrip(strip: ChannelStripState, path: string, value: unknown): unknown {
  const parts = path.split('.');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let cur: any = strip;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (cur[key] === undefined) return undefined;
    cur = cur[key];
  }
  const last = parts[parts.length - 1];
  const prev = cur[last];
  cur[last] = value;
  return prev;
}
