import type { Lang, Txt } from './i18n/index.js';
import type { ChannelIconId } from './fxCatalog.js';

export type StripKind = 'ch' | 'aux' | 'fxrtn' | 'bus' | 'dca' | 'lr';

/** XR18 official 16 scribble-strip color indices (0..15) */
export type Xr18ColorIndex =
  | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7
  | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15;

export type EqBandType = 0 | 1 | 2 | 3 | 4 | 5;
// 0: LCut, 1: LShv, 2: PEQ, 3: VEQ, 4: HShv, 5: HCut

export type SendTap = 0 | 1 | 2 | 3 | 4 | 5;
// XR18 OSC values: 0: IN, 1: PreEQ, 2: PostEQ, 3: PreFader, 4: PostFader, 5: GRP (verified on XR18 fw 1.26)

export interface EqBand {
  type: EqBandType;
  /** Normalized 0..1 (20Hz .. 20kHz log) */
  f: number;
  /** Normalized 0..1 (-15dB .. +15dB, 0.5 = 0dB) */
  g: number;
  /** Normalized 0..1 (10.0 .. 0.3 log) */
  q: number;
}

export interface GateState {
  on: boolean;
  /** 0..1 (-80dB .. 0dB) */
  thr: number;
  /** 0..1 (3dB .. 60dB) */
  range: number;
  /** 0..1 (0ms .. 120ms) */
  attack: number;
  /** 0..1 (0.02ms .. 2000ms) */
  hold: number;
  /** 0..1 (5ms .. 4000ms) */
  release: number;
  /** 0: Exp2, 1: Exp3, 2: Exp4, 3: Gate, 4: Duck */
  mode: number;
  /** Sidechain key source: 0 = Self, 1..16 = CH 01..16, 17..22 = Bus 1..6 */
  keysrc?: number;
  filterOn?: boolean;
  /** 0: LC6, 1: LC12, 2: HC6, 3: HC12, 4: 1.0, 5: 2.0, 6: 3.0, 7: 5.0, 8: 10.0 */
  filterType?: number;
  /** 0..1 (20Hz .. 20kHz log) */
  filterFreq?: number;
}

export interface DynState {
  on: boolean;
  /** 0: Comp, 1: Exp */
  mode: number;
  /** 0..1 (-60dB .. 0dB) */
  thr: number;
  /** Ratio index 0..11 (1.1 .. 100) */
  ratio: number;
  /** 0..1 (0 .. 5 knee) */
  knee: number;
  /** 0..1 (0dB .. +24dB) */
  mgain: number;
  /** 0..1 (0ms .. 120ms) */
  attack: number;
  /** 0..1 (0.02ms .. 2000ms) */
  hold: number;
  /** 0..1 (5ms .. 4000ms) */
  release: number;
  /** 0..1 (0% .. 100%) */
  mix: number;
  /** Sidechain key source: 0 = Self, 1..16 = CH 01..16, 17..22 = Bus 1..6 */
  keysrc?: number;
  filterOn?: boolean;
  filterType?: number;
  filterFreq?: number;
}

export interface SendState {
  /** 0..1 fader level */
  level: number;
  /** 0..1 pan (only used on odd stereo-linked bus pairs) */
  pan: number;
  tap: SendTap;
  /**
   * AURA send mute. The XR18 has no per-send on/off: when false the mixer receives level -oo
   * while `level` keeps the value to restore on unmute.
   */
  on: boolean;
}

export interface ChannelStripState {
  id: string; // e.g. "ch/01", "aux", "fxrtn/1", "bus/1", "dca/1", "lr"
  kind: StripKind;
  index: number; // 1-based (0 for lr/aux)
  name: string;
  color: Xr18ColorIndex;
  /** Optional custom hex color overriding XR18 8-color palette (Mixing Station style) */
  customColor?: string;
  /** Instrument/channel icon identifier */
  icon?: ChannelIconId;
  role?: string; // Instrument/voice role tag (e.g. "Kick", "Lead Vox")
  /** Main fader 0..1 (0.75 = 0.0 dB) */
  fader: number;
  /** Pan 0..1 (0.5 = Center) */
  pan: number;
  /** True = unmuted (XR18 mix/on = 1), False = muted (0) */
  on: boolean;
  solo: boolean;
  /** Stereo linked with next odd/even channel */
  stereoLink?: boolean;
  /** Preamp (input channels 1..16) */
  preamp?: {
    /** 0..1 (-12dB .. +60dB) */
    gain: number;
    phantom48v: boolean;
    invert: boolean;
    hpfOn: boolean;
    /** 0..1 (20Hz .. 400Hz) */
    hpfFreq: number;
    usbReturn: boolean;
  };
  eq?: {
    on: boolean;
    bands: EqBand[]; // 4 bands on inputs/FX, 6 on bus/LR
    /** Bus 1..6 and Main LR support switching between 6-band PEQ and 31-band GEQ */
    mode?: 'peq' | 'geq';
    /** 31 ISO 1/3-octave normalized faders (0..1, 0.5 = 0 dB, -15..+15 dB) */
    geq?: number[];
  };
  gate?: GateState;
  dyn?: DynState;
  /** 6 Bus sends + 4 FX sends (indices 0..5 = Bus 1..6, 6..9 = FX 1..4) */
  sends?: SendState[];
  /** Bitmask 0..15 for Mute Groups 1..4 */
  muteGroups: number;
  /** Bitmask 0..15 for DCA 1..4 */
  dcaGroups: number;
  /** FX insert slot 0 (none) or 1..4 */
  insertSlot?: number;
  insertOn?: boolean;
  /** Hardware Dugan-style Automix group on XR18: 0 = Off, 1 = Group X, 2 = Group Y */
  automixGroup?: 0 | 1 | 2;
  /** Hardware Automix channel priority weight 0..1 (-12..+12 dB, 0.5 = 0 dB) */
  automixWeight?: number;
}

export interface FxSlotState {
  index: number; // 1..4
  type: number;
  typeName: string;
  insert: boolean;
  params: number[];
}

export interface ConnectionStatus {
  mode: 'demo' | 'live';
  connected: boolean;
  mixerIp: string | null;
  mixerName: string;
  mixerModel: string;
  firmware: string;
  lastSeenMs: number;
  /** Round-trip UDP /xinfo latency in ms */
  pingMs?: number;
  /** Rolling UDP packet loss percentage (0..100) */
  packetLossPct?: number;
  /** Physical link of the server PC towards the mixer (detected from the local network card) */
  linkType?: MixerLinkType;
  /** Local network card name used to reach the mixer (e.g. "Ethernet", "WiFi") */
  linkInterface?: string;
}

export type MixerLinkType = 'ethernet' | 'wifi' | 'unknown';

export interface HwSnapshotSlot {
  slot: number; // 1..64
  name: string;
}

export interface OutputRoutePatch {
  /** XR18 internal source index (0..15 Ch 1..16, 16..17 Aux L/R, 26..31 Bus 1..6, 36..37 Main L/R) */
  src: number;
  /** XR18 tap position (0: Analog, 2: PreEQ, 4: PostEQ, 6: PreFader, 8: PostFader) */
  pos: number;
}

export interface RoutingMatrixState {
  auxOut: OutputRoutePatch[]; // 6 Aux XLR outputs
  usbOut: OutputRoutePatch[]; // 18 USB recording sends
  p16Out: OutputRoutePatch[]; // 16 Ultranet P16 outputs
  mainOut: OutputRoutePatch[]; // 2 Main L/R XLR outputs
}

export interface CopyStripScope {
  preamp?: boolean;
  eq?: boolean;
  gate?: boolean;
  dyn?: boolean;
  sends?: boolean;
}

export interface StageLiveSync {
  leaderDeviceId: string | null;
  songId: string | null;
  playing: boolean;
  elapsedSec: number;
  scrollRatio: number;
  bpmFlash: boolean;
  updatedAt: number;
}

export interface StageCueMessage {
  id: string;
  text: string;
  color: 'amber' | 'cyan' | 'emerald' | 'rose';
  ts: number;
  durationMs: number;
}

export interface RecordingTrackMeta {
  /** 1..18 (1..16 = CH 01..16, 17..18 = USB 17/18 Main L/R) */
  usbChannel: number;
  stripId: string;
  name: string;
  fileName: string;
  bytesWritten: number;
  peak: number;
}

export interface RecordingMarker {
  id: string;
  timeSec: number;
  label: string;
  songId?: string;
}

export interface RecordingSession {
  id: string;
  name: string;
  folderPath: string;
  sampleRate: number;
  createdAt: number;
  durationSec: number;
  totalBytes: number;
  status: 'recording' | 'ready';
  tracks: RecordingTrackMeta[];
  markers: RecordingMarker[];
}

export interface RecorderStatus {
  activeSessionId: string | null;
  recording: boolean;
  elapsedSec: number;
  totalBytesWritten: number;
}

export interface MixerState {
  connection: ConnectionStatus;
  channels: ChannelStripState[]; // 16 inputs
  aux: ChannelStripState; // Aux 17/18
  fxReturns: ChannelStripState[]; // 4 FX returns
  buses: ChannelStripState[]; // 6 buses
  dcas: ChannelStripState[]; // 4 DCAs
  lr: ChannelStripState; // Main LR
  muteGroups: [boolean, boolean, boolean, boolean];
  fxSlots: FxSlotState[];
  rtaSource: string; // e.g. "ch/01" or "lr"
  /** XR18 hardware RTA tap position: Pre-EQ or Post-EQ (/-prefs/rta/pos) */
  rtaPos?: 'pre' | 'post';
  /** Solo/Phones output level 0..1 */
  soloLevel: number;
  /** Per Monitor Bus (0..5) real personal Solo, null = none */
  monitorSolo?: Array<MonitorSoloState | null>;
  /** Advanced Solo/Phones hardware options (/config/solo/*) */
  soloConfig?: {
    chMode: 'pfl' | 'afl';
    busMode: 'pfl' | 'afl';
    dim: boolean;
    mono: boolean;
  };
  /** Granular Stereo Link parameter sharing (/config/linkcfg/*) */
  linkCfg?: {
    preamp: boolean;
    eq: boolean;
    dyn: boolean;
    fdrmute: boolean;
  };
  /** Internal XR18 64 hardware snapshot names */
  hwSnapshots: HwSnapshotSlot[];
  activeHwSnapshot?: number;
  /** Hardware output & USB/P16 routing matrix */
  routing: RoutingMatrixState;
  /** Auto-balancing vocal/channel Automix active */
  automixOn: boolean;
  /** Auto-mute FX returns when band stops playing (speech/announcements) */
  autoFxSpeechOn: boolean;
  /** True when autoFxSpeech is currently ducking FX returns */
  autoFxDuckingActive: boolean;
}

export interface MeterFrame {
  /** Timestamp ms */
  ts: number;
  /** Peak levels 0..1 for 16 channels */
  ch: number[];
  /** Aux 17/18 L, R */
  aux: [number, number];
  /** 4 FX returns */
  fxrtn: number[];
  /** 6 Buses */
  bus: number[];
  /** Main LR [L, R] */
  lr: [number, number];
  /** Gain reduction 0..1 (0 = no GR, 1 = max GR) for 16 channels */
  gr: number[];
  /** Gate closed state (0..1, 1 = open) */
  gateOpen: number[];
  /** 6 Bus dynamics gain reduction 0..1 */
  busGr?: number[];
  /** Main LR dynamics gain reduction 0..1 */
  lrGr?: number;
  /** 16 Channel hardware Automix gain-sharing delta in dB (-12..+12) */
  automixGainDb?: number[];
  /** 100-band RTA magnitudes 0..1 (20Hz .. 20kHz) */
  rta: number[];
}

export interface UndoEntry {
  id: string;
  ts: number;
  label: string;
  stripId: string;
  path: string;
  prevValue: unknown;
  nextValue: unknown;
  /** Who made the change (main PC or a device): "Annulla" only undoes your own */
  owner?: string;
}

export type DeviceRole = 'admin' | 'engineer' | 'monitor_all' | 'monitor_bus';

export interface BandDevice {
  id: string;
  name: string;
  status: 'pending' | 'approved' | 'rejected';
  role: DeviceRole;
  /** 0..5 for Bus 1..6 when role === 'monitor_bus' (first assigned mix) */
  assignedBus?: number;
  /** All the mixes this device may control when role === 'monitor_bus' (e.g. one person running two IEM mixes) */
  assignedBuses?: number[];
  /** May start/stop the backing tracks (e.g. the singer's phone) */
  canControlBacking?: boolean;
  /** Optional list of stripIds chosen by Admin for this musician (undefined/empty = all) */
  allowedChannels?: string[];
  createdAt: number;
  lastSeenAt: number;
  ip?: string;
}

export interface AnnotationStroke {
  id: string;
  tool: 'pen' | 'highlighter';
  color: string;
  width: number;
  /** Normalized coordinates (0..1) relative to sheet container */
  points: Array<{ x: number; y: number }>;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  key: string;
  /** Starting note / pitch hint (e.g. "B3", "Mi") */
  startNote?: string;
  /** Who starts the song (e.g. "Chitarra acustica", "Batteria") */
  whoStarts?: string;
  /** Count-in cue (e.g. "1-2-3-4", "2 battute hi-hat") */
  countIn?: string;
  bpm: number;
  timeSig: string; // e.g. "4/4", "3/4", "6/8"
  durationSec: number;
  notes?: string;
  lyricsChords: string;
  /** Optional dedicated teleprompter script (falls back to lyricsChords stripped of chords) */
  prompterText?: string;
  /**
   * The song has a PDF score, stored as a separate file on the server
   * (GET /api/show/songs/:id/pdf). The number changes at every upload (cache busting).
   */
  pdfVersion?: number;
  /** @deprecated PDFs used to be embedded here; migrated to files on server start */
  pdfDataUrl?: string;
  /** Synchronized handwritten annotations & highlights */
  annotations?: AnnotationStroke[];
  /** Optional Snapshot ID to auto-recall when song becomes active */
  snapshotId?: string;
  /** Optional Sampler Bank ID to auto-select when song becomes active */
  samplerBankId?: string;
  /** Optional MIDI cues sent when the song becomes active (by the PC, or by the browser via WebMIDI) */
  midiCues?: SongMidiCue[];
  /** Send MIDI Clock (+ Start/Stop) at the song's BPM while its backing track plays, locked to the audio */
  midiClock?: boolean;
  /** Sync XR18 Delay FX time to this song's BPM */
  syncDelayBpm?: boolean;
  /** Extra words the in-ear voice says before this song (after title, key and who starts) */
  introAnnouncement?: string;
  /** Backing tracks: when this song ends, the next one in the setlist starts by itself (medley) */
  continueToNext?: boolean;
}

export interface MidiDeviceProfile {
  id: string;
  name: string;
  /** Port name substring to match WebMIDI output */
  outputName: string;
  channel: number; // 1..16
  kind: 'standard' | 'helix';
  /** This output receives MIDI Clock from the PC (only for songs with midiClock) */
  sendClock?: boolean;
}

/** MIDI sent by the PC (server) itself, as seen by the apps */
export interface MidiServerStatus {
  /** The native MIDI component works on this computer */
  available: boolean;
  /** Setting "MIDI dal PC" (default on) */
  enabled: boolean;
  /** available && enabled: the browsers must not send the song cues themselves */
  active: boolean;
  /** MIDI outputs seen by the PC */
  ports: string[];
  /** deviceId -> PC port it matches (null: not found, the browser may send it instead) */
  devices: Record<string, string | null>;
  /** MIDI Clock currently running */
  clockRunning: boolean;
  message: Txt | null;
}

export interface SongMidiCue {
  id: string;
  deviceId: string;
  program: number; // 0..127
  bankMsb?: number;
  bankLsb?: number;
  /** Optional Helix Snapshot 1..8 (sent via CC 69) */
  helixSnapshot?: number;
}

export type FixtureKind = 'par' | 'bar' | 'moving_head' | 'strobe' | 'blinder' | 'fog';
export type FixtureRole = 'front' | 'wash' | 'back' | 'moving' | 'strobe' | 'blinder' | 'fog';

export interface DmxFixture {
  id: string;
  name: string;
  kind: FixtureKind;
  role: FixtureRole;
  dmxAddress: number; // 1..512
  /** Stage normalized coordinates x (-1..1 left..right), z (-1..1 back..front), y (0..1 height) */
  x: number;
  y: number;
  z: number;
  enabled: boolean;
}

export interface LightScene {
  id: string;
  name: string;
  colorPrimary: string;
  colorSecondary: string;
  masterDimmer: number; // 0..1
  pan: number; // 0..1
  tilt: number; // 0..1
  movement: 'static' | 'circle' | 'figure8' | 'fan';
}

export type LightEnergy = 'off' | 'calm' | 'lively' | 'intense';

export interface LightingState {
  artNetIp: string; // e.g. "255.255.255.255" or node IP
  artNetUniverse: number;
  artNetEnabled: boolean;
  autoMusic: boolean;
  energy: LightEnergy;
  paletteIndex: number;
  masterDimmer: number;
  frontDimmer: number;
  blackout: boolean;
  blinderActive: boolean;
  strobeActive: boolean;
  fogActive: boolean;
  activeSceneId: string | null;
  fixtures: DmxFixture[];
  scenes: LightScene[];
}

export type PanelWidgetKind = 'button' | 'momentary' | 'fader' | 'song_banner' | 'bpm_led';

export interface PanelWidget {
  id: string;
  kind: PanelWidgetKind;
  label: string;
  color: string;
  colSpan: number; // 1..4
  /** Target action descriptor */
  actionType:
    | 'next_song'
    | 'prev_song'
    | 'mute_strip'
    | 'mute_group'
    | 'fader_strip'
    | 'fader_bus_send'
    | 'trigger_pad'
    | 'light_blackout'
    | 'light_blinder'
    | 'light_strobe'
    | 'light_fog'
    | 'light_auto'
    | 'light_scene'
    | 'info';
  targetId?: string;
  busIndex?: number;
  /** Optional learned MIDI binding: e.g. "note:36" or "cc:1" */
  midiBinding?: string;
}

export interface CustomControlPanel {
  id: string;
  name: string;
  cols: number;
  widgets: PanelWidget[];
}

export type PadSynthPreset =
  | 'none'
  | 'subdrop'
  | 'cinematic'
  | 'applause'
  | 'countin'
  | 'airhorn'
  | 'warmpad'
  | 'riser'
  | 'bell';

export interface SamplerPad {
  id: string;
  label: string;
  color: string;
  keyShortcut?: string;
  mode: 'oneshot' | 'hold' | 'loop';
  retrigger: 'restart' | 'stop' | 'overlap';
  volume: number; // 0..1
  fadeInSec: number;
  fadeOutSec: number;
  trimStart: number; // 0..1
  trimEnd: number; // 0..1
  /** Choke group 0 (none) or 1..8 */
  chokeGroup: number;
  synthPreset: PadSynthPreset;
  audioDataUrl?: string;
}

export interface SamplerBank {
  id: string;
  name: string;
  cols: number;
  rows: number;
  pads: SamplerPad[];
}

export interface SamplerState {
  banks: SamplerBank[];
  activeBankId: string;
  masterVolume: number;
}

export interface AiChangeProposal {
  stripId: string;
  stripName: string;
  path: string;
  value: number | boolean;
  /** Shown translated (tr) */
  humanSummary: Txt;
}

export interface AiSuggestionResponse {
  explanation: Txt;
  changes: AiChangeProposal[];
}

export interface Setlist {
  id: string;
  name: string;
  venue?: string;
  date?: string;
  songIds: string[];
  /** Dividers shown before the song at `index` ("Set 2", "Pausa", "Bis"); index = length: at the end */
  markers?: SetlistMarker[];
}

export interface SetlistMarker {
  id: string;
  /** Position: shown before songIds[index] */
  index: number;
  label: string;
}

export interface ShowState {
  songs: Song[];
  setlists: Setlist[];
  activeSetlistId: string | null;
  activeSongId: string | null;
}

export interface AuthConfig {
  pin: string;
  requirePin: boolean;
}

/** Real per-mix Solo on a Monitor Bus: other sends are switched off and restored on release */
export interface MonitorSoloState {
  /** Soloed source stripId (ch/xx, aux, fxrtn/x) */
  stripId: string;
  /** Original `sends[bus].on` of every source, restored when Solo is released */
  restore: Record<string, boolean>;
}

export interface MonitorBusConfig {
  /** Song/Snapshot recall never overwrites this Monitor Bus (sends + bus master) */
  protectFromSnapshots: boolean;
  /** IEM template assigned to this bus: defines what musicians see and may touch */
  templateId?: string | null;
}

/** One source (channel, aux, FX return) inside an IEM template */
export interface MonitorTemplateChannel {
  stripId: string;
  /** Shown to the musician */
  visible: boolean;
  /** The musician may move it (implies visible) */
  editable: boolean;
  /** Starting send level 0..1 (XR18 fader law) */
  level: number;
  /** Starting mute state (false = muted) */
  on: boolean;
  /** Starting pan 0..1 (stereo mixes only) */
  pan?: number;
}

/**
 * IEM template prepared by the engineer before the show: what a musician sees, what they may
 * touch and the starting mix. Permissions follow the assigned template live; levels are
 * written to the mixer only when the engineer applies it.
 */
export interface MonitorTemplate {
  id: string;
  name: string;
  channels: MonitorTemplateChannel[];
  /** Display order (stripIds) */
  order: string[];
  /** The musician's own channels ("Più me") */
  me: string[];
  /** May move the volume / mute of the whole mix */
  canMaster: boolean;
  /** May use "Più me" / "Meno me" */
  canMoreMe: boolean;
  /** Starting volume of the whole mix (0..1), if saved */
  masterLevel?: number;
  updatedAt: number;
}

/** Effective rules of a bus with a template (null fields = no restriction) */
export interface MonitorBusRules {
  visible: string[] | null;
  editable: string[] | null;
  canMaster: boolean;
  canMoreMe: boolean;
}

/** Personal channel order/visibility of one device on one Monitor Bus */
export interface MonitorLayout {
  order: string[];
  hidden: string[];
  /** The musician's own channels ("Più me"): pinned on top and raised together */
  me?: string[];
  /** Personal groups: one fader moves several sends keeping their balance */
  groups?: MonitorGroup[];
}

export interface MonitorGroup {
  id: string;
  name: string;
  /** Source stripIds (ch/xx, aux, fxrtn/x) */
  members: string[];
}

export interface MonitorConfigState {
  buses: MonitorBusConfig[];
  /** IEM templates prepared by the engineer */
  templates: MonitorTemplate[];
  /** deviceId -> busIndex (as string key) -> layout */
  layouts: Record<string, Record<string, MonitorLayout>>;
}

/** Backing-track player as seen by the apps */
export interface BackingState {
  /** False when the audio component could not be loaded on this computer */
  supported: boolean;
  /** The mixer's USB sound card (OUT 5-6) is present */
  outputAvailable: boolean;
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'error';
  songId: string | null;
  durationSec: number;
  positionSec: number;
  /** Server time when positionSec was measured (apps interpolate from it) */
  measuredAt: number;
  message: Txt | null;
  /** Problems to fix before playing (e.g. click going to the PA); shown translated */
  warnings: Txt[];
  /** songId -> which stems are in the backing folder */
  library: Record<string, { base: boolean; click: boolean; cue: boolean; /** Length of the longest stem, read from the files (absent = unknown) */ durationSec?: number }>;
  /** WAV files whose title matches no song */
  unmatched: string[];
  folder: string;
  /** Last thing the in-ear voice said (for 'Ripeti') */
  lastAnnouncement: string | null;
  /** The next song is announced in the in-ears when a song ends */
  announceNext: boolean;
  /** Language of the in-ear voice (one for the whole band) */
  announceLang: Lang;
  /**
   * AURA restarted after a crash in the middle of a song: the song is ready at `fromSec`
   * and waits for a tap ("Riprendi"). Null/absent = nothing to resume.
   */
  resume?: BackingResumeOffer | null;
  /**
   * Play pressed and not playing yet (checks, decoding): the show is already locked, as if the
   * song were playing. Null/absent = no Play in progress.
   */
  startingSongId?: string | null;
  /**
   * Song chosen (with a hold) while another one plays: it comes next, instead of the setlist's
   * next song, when the current one ends or is stopped. Nothing of it (scene, Program Change,
   * tempo) is recalled until then. Null/absent = the setlist order.
   */
  cuedNextSongId?: string | null;
  /** Setlist of the cued song when it is not the active one (it becomes active with the song) */
  cuedNextSetlistId?: string | null;
}

/**
 * POST /api/show/activate while a backing track plays: changing the song or the setlist is
 * refused with HTTP 409 and this body, unless the request has `confirm: true`
 */
export interface ShowLockedResponse {
  error: 'show_locked';
  playingSongId: string | null;
}

/**
 * POST /api/show/activate with `confirm: true` while a backing track plays (or is starting):
 * HTTP 200, the song is QUEUED as the next one (BackingState.cuedNextSongId), nothing changes
 * now. Cancel with POST /api/show/cue-next { songId: null } or the WS 'backing_cue_next'.
 */
export interface ShowCuedResponse {
  show: ShowState;
  cuedNextSongId: string;
  activeSong: Song | null;
}

/** Where to pick up a song interrupted by a crash of the server */
export interface BackingResumeOffer {
  songId: string;
  title: string;
  setlistId: string | null;
  /** Position reached before the crash (last value saved, at most ~1 s old) */
  positionSec: number;
  /** Where playback restarts: a short pre-roll before positionSec, on a bar start when possible */
  fromSec: number;
  /** When the position was saved (server time, ms) */
  savedAt: number;
}

/** Parts of a profile that can be restored independently */
export interface ProfileParts {
  /** Whole mixer: channels, EQ, dynamics, sends, effects, routing */
  mixer: boolean;
  /** IEM templates, their assignment to the mixes, protections */
  monitor: boolean;
  /** Roles and mixes of the band's devices (never PIN or session codes) */
  devices: boolean;
  /** Lighting scenes/fixtures, control panels and MIDI devices */
  lighting: boolean;
}

export interface ProfileSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Which parts the profile contains */
  parts: ProfileParts;
}

export interface SnapshotScope {
  fadersMute: boolean;
  eq: boolean;
  dynamics: boolean;
  preamp: boolean;
  sends: boolean;
  fx: boolean;
}

export interface SnapshotSummary {
  id: string;
  name: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MixerSnapshot extends SnapshotSummary {
  state: MixerState;
}

/** Client -> Server WebSocket messages */
export type ClientWsMessage =
  | { type: 'set_param'; stripId: string; path: string; value: unknown; label?: string }
  | { type: 'set_stereo_link'; kind: 'ch' | 'bus'; oddIndex: number; linked: boolean }
  | { type: 'apply_preset'; stripId: string; presetId: string }
  | { type: 'run_auto_gain'; stripIds: string[]; targetPeak?: number }
  | { type: 'apply_feedback_notch'; targetStripId: string; freqHz: number; gainDb?: number }
  | { type: 'set_automix'; on: boolean }
  | { type: 'set_auto_fx_speech'; on: boolean }
  | { type: 'plan_fx' }
  | { type: 'set_fx_param'; slotIndex: number; paramIndex: number; value: number }
  | { type: 'set_fx_type'; slotIndex: number; typeId: number }
  | { type: 'set_fx_insert'; slotIndex: number; insert: boolean }
  | { type: 'set_fx_insert_route'; slotIndex: number; side: 'L' | 'R' | 'stereo'; stripId: string | null }
  | { type: 'set_usb_mode'; usbMode: boolean }
  | { type: 'set_mute_group'; index: number; active: boolean }
  | { type: 'set_rta_source'; stripId: string }
  | { type: 'set_rta_pos'; pos: 'pre' | 'post' }
  | { type: 'set_mode'; mode: 'demo' | 'live'; ip?: string; syncDirection?: 'pull' | 'push' }
  | { type: 'sync_mixer_now'; direction: 'pull' | 'push' }
  | {
      type: 'set_routing_patch';
      target: 'aux' | 'usb' | 'p16' | 'main';
      index: number;
      src?: number;
      pos?: number;
    }
  | { type: 'apply_routing_preset'; preset: 'live_default' | 'rec_post_eq' | 'iem_prefader' }
  | { type: 'discover' }
  | { type: 'undo' }
  /** "Ripristina tutto": revert every value AURA changed since the reference point */
  | { type: 'reset_all' }
  /** "Mantieni modifiche": the current state becomes the reference point */
  | { type: 'keep_changes' }
  | { type: 'clear_solo' }
  | { type: 'set_solo_level'; level: number }
  | {
      type: 'set_solo_config';
      patch: Partial<{ chMode: 'pfl' | 'afl'; busMode: 'pfl' | 'afl'; dim: boolean; mono: boolean }>;
    }
  | {
      type: 'set_link_cfg';
      patch: Partial<{ preamp: boolean; eq: boolean; dyn: boolean; fdrmute: boolean }>;
    }
  | { type: 'tap_tempo'; bpm: number }
  | { type: 'copy_strip'; fromId: string; toId: string; scope: CopyStripScope }
  | { type: 'clone_bus_mix'; fromBusIndex: number; toBusIndex: number }
  | { type: 'hw_snap_load'; slot: number }
  | { type: 'hw_snap_save'; slot: number; name: string }
  | { type: 'stage_sync'; patch: Partial<StageLiveSync> }
  | { type: 'stage_cue'; text: string; color?: 'amber' | 'cyan' | 'emerald' | 'rose'; /** also say it in the in-ears */ speak?: boolean }
  /** Real Solo inside one Monitor Bus (stripId null = release) */
  | { type: 'monitor_solo'; busIndex: number; stripId: string | null }
  /** Set the send tap of every input channel feeding one Monitor Bus */
  | { type: 'set_monitor_tap'; busIndex: number; tap: SendTap }
  | { type: 'set_monitor_bus_config'; busIndex: number; patch: Partial<MonitorBusConfig> }
  /** Save the sender device's own layout for one Monitor Bus */
  | { type: 'set_monitor_layout'; busIndex: number; layout: MonitorLayout }
  /** Engineer: create/update an IEM template */
  | { type: 'save_monitor_template'; template: MonitorTemplate }
  | { type: 'delete_monitor_template'; templateId: string }
  /**
   * Engineer: assign a template to a bus (null = none). With `apply`, its starting mix is
   * written to the mixer and the musicians' personal layouts on that bus are reset.
   */
  | { type: 'assign_monitor_template'; busIndex: number; templateId: string | null; apply: boolean }
  /** Backing tracks: play a song (default: the active one). orce = play despite warnings */
  /**
   * Play. While a song is already playing it is ignored (command_ack ok: false, reason
   * 'already_playing') unless `restart` is true. While a crash resume is waiting, Play on that
   * same song (without `restart`) resumes from the resume point.
   */
  | ({ type: 'backing_play'; songId?: string; force?: boolean; restart?: boolean } & TimedCommand)
  | ({ type: 'backing_stop' } & TimedCommand)
  /** After a crash: play the interrupted song from its resume point (force = despite warnings) */
  | { type: 'backing_resume'; force?: boolean }
  /** Forget the resume point */
  | { type: 'backing_resume_dismiss' }
  | { type: 'backing_rescan' }
  /** Say the last in-ear announcement again */
  | { type: 'backing_repeat_announcement' }
  /** At the end of a song, announce the next one in the in-ears */
  | { type: 'backing_settings'; announceNext?: boolean; announceLang?: Lang }
  /** Queue a song as the next one while a song plays (null = cancel, back to the setlist order) */
  | { type: 'backing_cue_next'; songId: string | null; setlistId?: string | null }
  /** "MIDI dal PC": the server sends the song cues and the clock */
  | { type: 'midi_settings'; serverMidi: boolean };

/**
 * Play/Stop from a device: never executed late. A command stuck in a dying Wi-Fi connection
 * and delivered seconds later would start or stop a song at the wrong moment.
 */
export interface TimedCommand {
  /** Echoed back in 'command_ack' */
  cmdId?: string;
  /** Server time (ms) after which the command is dropped; from the 'heartbeat' clock */
  deadline?: number;
}

/** Server -> Client WebSocket messages */
export type ServerWsMessage =
  /** Every few seconds: proves the connection is alive and gives the server clock */
  | { type: 'heartbeat'; serverTime: number }
  /**
   * A Play/Stop arrived (ok) or was not executed (ok: false): reason 'late' = arrived after its
   * deadline, 'already_playing' = Play while a song plays (send restart: true to restart it)
   */
  | { type: 'command_ack'; cmdId: string; ok: boolean; reason?: string }
  | { type: 'full_state'; state: MixerState; undoCount: number }
  | { type: 'param_updated'; stripId: string; path: string; value: unknown; undoCount: number }
  | { type: 'fx_updated'; fxSlots: FxSlotState[] }
  | { type: 'mute_group_updated'; index: number; active: boolean }
  | { type: 'connection_updated'; connection: ConnectionStatus }
  | { type: 'meters'; data: MeterFrame }
  | { type: 'discovered'; mixers: Array<{ ip: string; name: string; model: string; firmware: string }> }
  | { type: 'devices_updated'; devices: BandDevice[]; pendingCount: number }
  | { type: 'show_updated'; show: ShowState }
  | { type: 'sampler_updated'; sampler: SamplerState }
  | { type: 'trigger_pad'; padId: string }
  | { type: 'lighting_updated'; lighting: LightingState; liveColors?: string[]; pan?: number; tilt?: number }
  | { type: 'panels_updated'; panels: CustomControlPanel[]; midiDevices: MidiDeviceProfile[] }
  | { type: 'stage_sync_updated'; sync: StageLiveSync }
  | { type: 'stage_cue_fired'; cue: StageCueMessage }
  | { type: 'recorder_updated'; status: RecorderStatus; sessions: RecordingSession[] }
  | { type: 'monitor_config_updated'; config: MonitorConfigState }
  | { type: 'monitor_solo_updated'; monitorSolo: Array<MonitorSoloState | null> }
  /** How many values AURA changed since the reference point (for "Ripristina tutto") */
  | { type: 'session_changes'; count: number }
  /** Your own changes that "Annulla" can undo, and what the next one would undo */
  | { type: 'undo_status'; count: number; label: string | null }
  | { type: 'backing_state'; state: BackingState }
  | { type: 'midi_status'; status: MidiServerStatus };
