import { EventEmitter } from 'node:events';
import {
  GEQ_BANDS_31,
  SOUND_PRESETS,
  dbToFader,
  eqFreqHzToNorm,
  eqGainDbToNorm,
  eqQValToNorm,
  getFxAlgorithm,
  type CopyStripScope,
  type MeterFrame,
  type MixerState,
  type MonitorSoloState,
  type MonitorTemplate,
  type SendTap,
  type UndoEntry,
} from '@aura18/shared';
import {
  applyPathToStrip,
  createDefaultMixerState,
  createDefaultRoutingMatrix,
  findStrip,
  soloSwitchToStripId,
  toXr18Osc,
} from './xr18/defaultState.js';
import { Xr18OscClient, type DiscoveredMixer } from './xr18/xr18Client.js';
import { Xr18Simulator } from './xr18/xr18Simulator.js';
import type { OscMessage } from './xr18/oscCodec.js';
import { detectLinkToIp } from './netLink.js';
import type { SendMutePersistence } from './sendMuteStore.js';

/** Human description of a change, shown on the "Annulla" button ("Kick: invio a Voce 1") */
export function describeChange(state: MixerState, strip: { name?: string; id: string }, path: string): string {
  const who = strip.name?.trim() || strip.id;
  const busName = (n: number) => (n < 6 ? state.buses[n]?.name?.trim() || `Bus ${n + 1}` : `FX ${n - 5}`);
  const send = /^sends\.(\d+)\.(level|on|pan|tap)$/.exec(path);
  if (send) {
    const to = busName(Number(send[1]));
    const what = { level: 'invio a', on: 'mute verso', pan: 'pan verso', tap: 'prelievo verso' }[send[2] as 'level'];
    return `${who}: ${what} ${to}`;
  }
  const first = path.split('.')[0];
  const simple: Record<string, string> = {
    fader: 'volume',
    on: 'mute',
    pan: 'pan',
    name: 'nome',
    color: 'colore',
    customColor: 'colore',
    icon: 'icona',
    eq: 'equalizzatore',
    gate: 'gate',
    dyn: 'compressore',
    muteGroups: 'gruppi di mute',
    dcaGroups: 'DCA',
    solo: 'solo',
    stereoLink: 'collegamento stereo',
    automixGroup: 'automix',
    automixWeight: 'automix',
  };
  if (path === 'preamp.gain') return `${who}: guadagno`;
  if (path === 'preamp.phantom') return `${who}: alimentazione 48V`;
  if (path === 'preamp.invert') return `${who}: inversione di fase`;
  if (path.startsWith('preamp.hpf')) return `${who}: filtro passa-alto`;
  if (path.startsWith('eq.geq')) return `${who}: equalizzatore grafico`;
  if (path.startsWith('insert')) return `${who}: insert effetto`;
  return `${who}: ${simple[first] ?? path}`;
}

export class MixerEngine extends EventEmitter {
  private state: MixerState;
  private baseline: MixerState;
  private undoStack: UndoEntry[] = [];
  private oscClient = new Xr18OscClient();
  private simulator = new Xr18Simulator();
  private meterLoop: NodeJS.Timeout | null = null;
  private discoveredMap = new Map<string, DiscoveredMixer>();
  private liveMeters1: number[] = [];
  private liveRta: number[] = new Array(100).fill(0);
  private liveDyn: { gateOpen: number[]; gr: number[]; busGr: number[]; lrGr: number } = {
    gateOpen: new Array(16).fill(1),
    gr: new Array(16).fill(0),
    busGr: new Array(6).fill(0),
    lrGr: 0,
  };
  private liveAutomixDb: number[] = new Array(16).fill(0);
  private lastMeterFrame: MeterFrame | null = null;
  private automixTargets = new Map<string, number>();
  private tickCounter = 0;
  /** True while applying values received from the XR18 (they must not be echoed back) */
  private applyingIncoming = false;

  /**
   * @param persist where AURA send mutes and active Monitor Solos survive a server restart
   *   (the XR18 itself only knows "level -oo"). Omitted in tests.
   */
  constructor(private readonly persist?: SendMutePersistence) {
    super();
    this.state = createDefaultMixerState();
    this.baseline = structuredClone(this.state);
    this.bindOscEvents();
  }

  public start(): void {
    this.oscClient.start();
    // Run automatic multi-subnet LAN discovery shortly after startup
    setTimeout(() => this.discoverMixers(), 300);
    // 30fps meter broadcast loop + gentle Automix / Auto-FX Speech ticks
    this.meterLoop = setInterval(() => {
      const frame =
        this.state.connection.mode === 'demo'
          ? this.enrichDemoMeters(this.simulator.sample(this.state))
          : this.buildLiveMeterFrame();
      this.lastMeterFrame = frame;
      this.tickCounter++;
      if (this.tickCounter % 6 === 0) {
        this.runBackgroundAutomations(frame);
      }
      this.emit('meters', frame);
    }, 33);
  }

  public stop(): void {
    if (this.meterLoop) clearInterval(this.meterLoop);
    this.oscClient.close();
  }

  public getState(): MixerState {
    return this.state;
  }

  /**
   * Ask the XR18 one value directly (e.g. "/ch/05/mix/lr", which AURA does not track).
   * Resolves null if not connected or no answer within the timeout.
   */
  public queryMixer(address: string, timeoutMs = 800): Promise<number | string | null> {
    if (this.state.connection.mode !== 'live' || !this.state.connection.connected) return Promise.resolve(null);
    return new Promise((resolve) => {
      const onOsc = (msg: OscMessage) => {
        if (msg.address !== address) return;
        clearTimeout(timer);
        this.oscClient.off('osc', onOsc);
        const a = msg.args[0];
        resolve(a && (a.type === 'i' || a.type === 'f' || a.type === 's') ? (a.value as number | string) : null);
      };
      const timer = setTimeout(() => {
        this.oscClient.off('osc', onOsc);
        resolve(null);
      }, timeoutMs);
      this.oscClient.on('osc', onOsc);
      this.oscClient.send(address);
    });
  }

  /** OSC packets waiting to be sent to the XR18 (connection health) */
  public get oscPending(): number {
    return this.oscClient.pendingSends;
  }

  public getUndoCount(): number {
    return this.undoStack.length;
  }

  public discoverMixers(): void {
    this.discoveredMap.clear();
    this.oscClient.discover();
  }

  public setMode(mode: 'demo' | 'live', ip?: string, syncDirection: 'pull' | 'push' = 'pull'): void {
    if (mode === 'demo') {
      this.oscClient.disconnect();
      this.state.connection = {
        mode: 'demo',
        connected: true,
        mixerIp: null,
        mixerName: 'XR18 Simulatore (Demo)',
        mixerModel: 'XR18',
        firmware: '1.22-sim',
        lastSeenMs: Date.now(),
        pingMs: 1,
        packetLossPct: 0,
      };
      this.emit('connection_updated', this.state.connection);
      this.emit('full_state', this.state, this.undoStack.length);
      return;
    }

    let targetIp = ip?.trim();
    if ((!targetIp || targetIp === '192.168.1.1') && this.discoveredMap.size === 1) {
      targetIp = Array.from(this.discoveredMap.keys())[0];
    }
    if (!targetIp) {
      this.discoverMixers();
      return;
    }

    this.state.connection = {
      mode: 'live',
      connected: false,
      mixerIp: targetIp,
      mixerName: `XR18 (${targetIp})`,
      mixerModel: 'XR18',
      firmware: '',
      lastSeenMs: Date.now(),
      pingMs: undefined,
      packetLossPct: 0,
      ...detectLinkToIp(targetIp),
    };
    // A new connection is the new reference point for "Ripristina tutto"
    this.keepChanges();
    // A Monitor Solo that was active when the server stopped is still applied on the mixer:
    // restore it so "Torna al mix" brings back the right sends.
    const savedSolo = this.persist?.getSolo();
    if (savedSolo?.some(Boolean) && !this.state.monitorSolo?.some(Boolean)) {
      this.state.monitorSolo = Array.from({ length: 6 }, (_, i) => savedSolo[i] ?? null);
      this.emit('monitor_solo_updated', this.state.monitorSolo);
    }
    this.oscClient.connect(targetIp, syncDirection);
    this.emit('connection_updated', this.state.connection);
  }

  public syncMixerNow(direction: 'pull' | 'push'): void {
    if (this.state.connection.mode !== 'live') return;
    if (direction === 'pull') {
      this.oscClient.requestInitialSync();
    } else {
      this.pushStateToLiveHardware();
    }
  }

  public setRtaSource(stripId: string): void {
    this.state.rtaSource = stripId;
    if (this.state.connection.mode === 'live') {
      // Map stripId to XR18 /-stat/rta/source index (0..15 ch, 16 aux, 18..25 fx, 26..31 bus, 32 LR)
      let srcIdx = 32;
      if (stripId.startsWith('ch/')) srcIdx = Math.max(0, Math.min(15, Number(stripId.split('/')[1]) - 1));
      else if (stripId === 'aux') srcIdx = 16;
      else if (stripId.startsWith('fxrtn/')) srcIdx = 16 + Number(stripId.split('/')[1]) * 2;
      else if (stripId.startsWith('bus/')) srcIdx = 25 + Number(stripId.split('/')[1]);
      this.oscClient.send('/-stat/rta/source', [{ type: 'i', value: srcIdx }]);
    }
  }

  public setRtaPos(pos: 'pre' | 'post'): void {
    this.state.rtaPos = pos;
    if (this.state.connection.mode === 'live') {
      this.oscClient.send('/-stat/rta/pos', [{ type: 'i', value: pos === 'post' ? 1 : 0 }]);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public setParam(stripId: string, path: string, value: unknown, label?: string, recordUndo = true): boolean {
    const strip = findStrip(this.state, stripId);
    if (!strip) return false;
    const prevValue = applyPathToStrip(strip, path, value);
    if (prevValue === value) return false;
    this.recordChange(stripId, path, prevValue, value);

    if (recordUndo) {
      const owner = this.undoOwner;
      const last = this.undoStack[this.undoStack.length - 1];
      // Coalesce continuous drags on the same parameter (same person) within 900ms
      if (last && last.owner === owner && last.stripId === stripId && last.path === path && Date.now() - last.ts < 900) {
        last.nextValue = value;
        last.ts = Date.now();
      } else {
        this.undoStack.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ts: Date.now(),
          label: label?.startsWith('Modello ') ? `${describeChange(this.state, strip, path)} (${label})` : describeChange(this.state, strip, path),
          stripId,
          path,
          prevValue,
          nextValue: value,
          owner,
        });
        if (this.undoStack.length > 400) this.undoStack.shift();
      }
      this.emitUndoSoon();
    }

    if (this.state.connection.mode === 'live' && !this.applyingIncoming) {
      const osc = this.oscFor(stripId, path, value);
      if (osc) this.oscClient.send(osc.address, [osc.arg]);
      if (path === 'automixGroup') {
        const hasX = this.state.channels.some((c) => (c.automixGroup ?? 0) === 1);
        const hasY = this.state.channels.some((c) => (c.automixGroup ?? 0) === 2);
        this.oscClient.send('/config/amixenable/X', [{ type: 'i', value: hasX ? 1 : 0 }]);
        this.oscClient.send('/config/amixenable/Y', [{ type: 'i', value: hasY ? 1 : 0 }]);
      }
    }

    this.persistSendMute(stripId, path);
    if (recordUndo) this.scheduleReadbackFor(stripId, path);
    this.emit('param_updated', stripId, path, value, this.undoStack.length);

    // Stereo link mirroring respecting granular linkCfg (/config/linkcfg/*)
    const lcfg = this.state.linkCfg ?? { preamp: false, eq: true, dyn: true, fdrmute: true };
    const shouldMirror =
      recordUndo &&
      (((path === 'fader' || path === 'on') && lcfg.fdrmute) ||
        (path.startsWith('eq.') && lcfg.eq) ||
        ((path.startsWith('dyn.') || path.startsWith('gate.')) && lcfg.dyn) ||
        (path.startsWith('preamp.') && lcfg.preamp));
    if (shouldMirror) {
      const partner = this.getStereoPartner(stripId);
      if (partner) {
        this.setParam(partner.id, path, value, undefined, false);
      }
    }

    return true;
  }

  /**
   * OSC message for a state change (call after the state is updated).
   * Send mute/level are combined: the XR18 has no per-send on/off, so a muted send is written
   * as level 0 (-oo) and the stored level comes back on unmute.
   */
  private oscFor(stripId: string, path: string, value: unknown) {
    const m = /^sends\.(\d+)\.(level|on)$/.exec(path);
    if (m) {
      const snd = findStrip(this.state, stripId)?.sends?.[Number(m[1])];
      if (!snd) return null;
      return toXr18Osc(stripId, `sends.${m[1]}.level`, snd.on ? snd.level : 0);
    }
    return toXr18Osc(stripId, path, value);
  }

  /**
   * Incoming send level from the XR18. While a send is muted by AURA the mixer holds level 0:
   * our own echo (0) is ignored, a real raise from another app/device (X AIR, Mixing Station)
   * unmutes it with that level.
   */
  private applyIncomingSendLevel(stripId: string, sendIdx: number, level: number): void {
    const snd = findStrip(this.state, stripId)?.sends?.[sendIdx];
    if (!snd) return;
    // After a server restart: the mixer says -oo where AURA had muted the send -> restore the
    // mute together with the level it will come back to.
    const remembered = this.persist?.getMuted(`${stripId}|${sendIdx}`);
    if (snd.on && level <= 0.0001 && remembered !== undefined) {
      this.setParam(stripId, `sends.${sendIdx}.on`, false, undefined, false);
      this.setParam(stripId, `sends.${sendIdx}.level`, remembered, undefined, false);
      return;
    }
    if (!snd.on) {
      if (level <= 0.0001) return;
      this.setParam(stripId, `sends.${sendIdx}.level`, level, undefined, false);
      this.setParam(stripId, `sends.${sendIdx}.on`, true, undefined, false);
      return;
    }
    this.setParam(stripId, `sends.${sendIdx}.level`, level, undefined, false);
  }

  /**
   * Read-back: UDP gives no delivery guarantee, so shortly after the last user change on a
   * Monitor Bus (send level/mute/pan or its master) AURA queries that bus's values from the XR18.
   * The replies flow through the normal incoming handler, so anything lost on the way is
   * corrected in AURA to what the musicians really hear.
   */
  private readbackTimers = new Map<number, NodeJS.Timeout>();
  public static readonly READBACK_DELAY_MS = 700;

  private scheduleReadbackFor(stripId: string, path: string): void {
    if (this.state.connection.mode !== 'live') return;
    let bus: number | null = null;
    const m = /^sends\.(\d+)\./.exec(path);
    if (m && Number(m[1]) < 6) bus = Number(m[1]);
    const strip = findStrip(this.state, stripId);
    if (strip?.kind === 'bus' && (path === 'fader' || path === 'on')) bus = strip.index - 1;
    if (bus === null) return;
    clearTimeout(this.readbackTimers.get(bus));
    const b = bus;
    this.readbackTimers.set(
      b,
      setTimeout(() => {
        this.readbackTimers.delete(b);
        this.readBackBus(b);
      }, MixerEngine.READBACK_DELAY_MS),
    );
  }

  /**
   * After a big push (profile load) re-read the whole mixer. The queries ride the bulk lane, so
   * they go out after the pending writes; replies correct AURA to what really arrived.
   */
  public verifyAllFromMixer(): void {
    if (this.state.connection.mode === 'live') this.oscClient.requestInitialSync();
  }

  /** Query from the XR18 every send level/pan feeding a Monitor Bus, plus its master */
  public readBackBus(busIndex: number): void {
    if (this.state.connection.mode !== 'live') return;
    for (const s of this.monitorSources()) {
      if (!s.sends?.[busIndex]) continue;
      const lvl = toXr18Osc(s.id, `sends.${busIndex}.level`, 0);
      if (lvl) this.oscClient.send(lvl.address);
      if (busIndex % 2 === 0) {
        const pan = toXr18Osc(s.id, `sends.${busIndex}.pan`, 0);
        if (pan) this.oscClient.send(pan.address);
      }
    }
    const bus = this.state.buses[busIndex];
    if (bus) {
      for (const p of ['fader', 'on'] as const) {
        const q = toXr18Osc(bus.id, p, 0);
        if (q) this.oscClient.send(q.address);
      }
    }
  }

  /** Remember (live mode only) which sends are muted by AURA and at which level */
  private persistSendMute(stripId: string, path: string): void {
    if (!this.persist || this.state.connection.mode !== 'live') return;
    const m = /^sends\.(\d+)\.(on|level)$/.exec(path);
    if (!m) return;
    const snd = findStrip(this.state, stripId)?.sends?.[Number(m[1])];
    if (!snd) return;
    this.persist.setMuted(`${stripId}|${m[1]}`, snd.on ? null : snd.level);
  }

  /** Re-align the persisted mutes with the whole state (after snapshot recall / reset) */
  private syncAllSendMutes(): void {
    if (!this.persist || this.state.connection.mode !== 'live') return;
    for (const s of this.monitorSources()) {
      s.sends?.forEach((snd, i) => this.persist!.setMuted(`${s.id}|${i}`, snd.on ? null : snd.level));
    }
  }

  private getStereoPartner(stripId: string) {
    const strip = findStrip(this.state, stripId);
    if (!strip) return null;
    if (strip.kind === 'ch') {
      const isOdd = strip.index % 2 === 1;
      const oddIdx = isOdd ? strip.index : strip.index - 1;
      const oddStrip = this.state.channels[oddIdx - 1];
      const evenStrip = this.state.channels[oddIdx];
      if (!oddStrip?.stereoLink || !evenStrip) return null;
      return isOdd ? evenStrip : oddStrip;
    }
    if (strip.kind === 'bus') {
      const isOdd = strip.index % 2 === 1;
      const oddIdx = isOdd ? strip.index : strip.index - 1;
      const oddStrip = this.state.buses[oddIdx - 1];
      const evenStrip = this.state.buses[oddIdx];
      if (!oddStrip?.stereoLink || !evenStrip) return null;
      return isOdd ? evenStrip : oddStrip;
    }
    return null;
  }

  public setStereoLink(kind: 'ch' | 'bus', oddIndex: number, linked: boolean): void {
    const list = kind === 'ch' ? this.state.channels : this.state.buses;
    const odd = list[oddIndex - 1];
    const even = list[oddIndex];
    if (!odd || !even) return;
    odd.stereoLink = linked;
    even.stereoLink = linked;
    if (linked) {
      odd.pan = 0.0;
      even.pan = 1.0;
      even.fader = odd.fader;
      even.on = odd.on;
    }
    if (this.state.connection.mode === 'live') {
      const pair = `${oddIndex}-${oddIndex + 1}`;
      this.oscClient.send(`/config/${kind}link/${pair}`, [{ type: 'i', value: linked ? 1 : 0 }]);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public applyPreset(stripId: string, presetId: string): void {
    const strip = findStrip(this.state, stripId);
    const preset = SOUND_PRESETS.find((p) => p.id === presetId);
    if (!strip || !preset) return;

    if (strip.preamp) {
      this.setParam(stripId, 'preamp.hpfOn', preset.hpfOn, `Preset ${preset.name}`);
      this.setParam(stripId, 'preamp.hpfFreq', preset.hpfFreq, `Preset ${preset.name}`, false);
    }
    if (strip.eq) {
      this.setParam(stripId, 'eq.on', preset.eqOn, `Preset ${preset.name}`, false);
      preset.bands.forEach((band, i) => {
        if (!strip.eq!.bands[i]) return;
        this.setParam(stripId, `eq.bands.${i}.type`, band.type, undefined, false);
        this.setParam(stripId, `eq.bands.${i}.f`, band.f, undefined, false);
        this.setParam(stripId, `eq.bands.${i}.g`, band.g, undefined, false);
        this.setParam(stripId, `eq.bands.${i}.q`, band.q, undefined, false);
      });
    }
    if (strip.gate && preset.gate) {
      for (const [k, v] of Object.entries(preset.gate)) {
        this.setParam(stripId, `gate.${k}`, v, undefined, false);
      }
    }
    if (strip.dyn && preset.dyn) {
      for (const [k, v] of Object.entries(preset.dyn)) {
        this.setParam(stripId, `dyn.${k}`, v, undefined, false);
      }
    }
    if (preset.icon !== 'none') {
      this.setParam(stripId, 'icon', preset.icon, undefined, false);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  private isMeasurementMic(name: string): boolean {
    return /(mess|meas|rta|spl)/i.test(name);
  }

  private inferIconFromName(name: string): string {
    const n = name.trim().toLowerCase();
    if (!n) return 'none';
    if (/(rta|meas|mess|spl)/i.test(n)) return 'rta';
    if (/(kick|cassa|bd)/i.test(n)) return 'kick';
    if (/(snare|rull|sd)/i.test(n)) return 'snare';
    if (/(timp|floor|ftom)/i.test(n)) return 'floortom';
    if (/(tom)/i.test(n)) return 'toms';
    if (/(hat|hh|charl)/i.test(n)) return 'hihat';
    if (/(oh\s*l|oh\s*sx|over.*l|over.*sx|batt\s*sx)/i.test(n)) return 'ohl';
    if (/(oh\s*r|oh\s*dx|over.*r|over.*dx|batt\s*dx)/i.test(n)) return 'ohr';
    if (/(oh|over|piatt|cymb|crash|ride)/i.test(n)) return 'cymbals';
    if (/(perc|conga|bongo|cajon|shaker|tamb)/i.test(n)) return 'perc';
    if (/(batt|drum)/i.test(n)) return 'drums';
    if (/(bass|basso)/i.test(n)) return 'bass';
    if (/(ac\.|acust|acoustic)/i.test(n)) return 'agtr';
    if (/(chit|gtr|guit)/i.test(n)) return 'egtr';
    if (/(synth|pad|lead\s*syn|arp)/i.test(n)) return 'synth';
    if (/(organ|hammond|rhodes)/i.test(n)) return 'organ';
    if (/(key|tast|piano)/i.test(n)) return 'keys';
    if (/(radio|wire|wl|gelato)/i.test(n)) return 'wireless';
    if (/(coro|cori|bvox|back|bakin)/i.test(n)) return 'bvox';
    if (/(voce|vox|vocal|mic|cant)/i.test(n)) return 'vox';
    if (/(sub)/i.test(n)) return 'sub';
    if (/(dj|deck|sampl|loop)/i.test(n)) return 'dj';
    if (/(usb|daw|mac|laptop)/i.test(n)) return 'usb';
    if (/(^di\b|\bdi\b|line)/i.test(n)) return 'di';
    if (/(click|metro|cue)/i.test(n)) return 'click';
    if (/(base|basi|music|play|track|pc|aux)/i.test(n)) return 'playback';
    if (/(band|mix|all)/i.test(n)) return 'band';
    return 'none';
  }

  public runAutoGain(stripIds: string[], targetPeak = 0.72): void {
    const frame = this.lastMeterFrame;
    if (!frame) return;
    for (const stripId of stripIds) {
      const strip = findStrip(this.state, stripId);
      if (!strip || strip.kind !== 'ch' || !strip.preamp) continue;
      if (this.isMeasurementMic(strip.name)) continue; // Exclude measurement mic (Bandimo safety rule)
      const measured = frame.ch[strip.index - 1] ?? 0;
      if (measured < 0.04) continue; // Ignore silent/disconnected inputs
      const err = targetPeak - measured;
      const nextGain = Math.max(0.05, Math.min(0.88, strip.preamp.gain + err * 0.45));
      this.setParam(stripId, 'preamp.gain', nextGain, `Auto-Gain ${strip.name}`);
    }
  }

  public applyFeedbackNotch(targetStripId: string, freqHz: number, gainDb = -6.0): void {
    const strip = findStrip(this.state, targetStripId);
    if (!strip?.eq) return;
    // Pick the band closest to 0dB (least used) to place a narrow feedback notch
    let bestIdx = 0;
    let smallestAbs = Infinity;
    strip.eq.bands.forEach((b, idx) => {
      const absG = Math.abs(b.g - 0.5);
      if (absG < smallestAbs) {
        smallestAbs = absG;
        bestIdx = idx;
      }
    });
    this.setParam(targetStripId, 'eq.on', true, 'Notch Anti-Larsen');
    this.setParam(targetStripId, `eq.bands.${bestIdx}.type`, 2, 'Notch PEQ', false);
    this.setParam(targetStripId, `eq.bands.${bestIdx}.f`, eqFreqHzToNorm(freqHz), 'Notch Freq', false);
    this.setParam(targetStripId, `eq.bands.${bestIdx}.g`, eqGainDbToNorm(gainDb), 'Notch Gain', false);
    this.setParam(targetStripId, `eq.bands.${bestIdx}.q`, eqQValToNorm(8.0), 'Notch Q', false);
  }

  public setAutomix(on: boolean): void {
    this.state.automixOn = on;
    this.automixTargets.clear();
    if (on) {
      for (const ch of this.state.channels) {
        if (this.isMeasurementMic(ch.name)) continue;
        if (ch.on && ch.fader > 0.15) this.automixTargets.set(ch.id, ch.fader);
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public setAutoFxSpeech(on: boolean): void {
    this.state.autoFxSpeechOn = on;
    if (!on && this.state.autoFxDuckingActive) {
      this.state.autoFxDuckingActive = false;
      this.state.fxReturns.forEach((fx) => this.setParam(fx.id, 'on', true, undefined, false));
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public planFx(): void {
    const hasDrums = this.state.channels.some((c) => c.icon === 'kick' || c.icon === 'snare');
    const hasVocals = this.state.channels.some((c) => c.icon === 'vox' || c.icon === 'bvox');
    const plan = [
      hasVocals ? 0 : 7, // Hall Reverb (480L) for vocals or Vintage Room
      hasDrums ? 2 : 5, // Rich Plate (480L) for drums
      10, // Stereo Delay
      13, // Stereo Chorus
    ];
    plan.forEach((typeId, slotIdx) => {
      this.setFxType(slotIdx, typeId);
      const rtn = this.state.fxReturns[slotIdx];
      if (rtn) {
        rtn.on = true;
        if (rtn.fader < dbToFader(-12)) rtn.fader = dbToFader(-6);
      }
    });
    this.emit('full_state', this.state, this.undoStack.length);
  }

  private runBackgroundAutomations(frame: MeterFrame): void {
    // 1. Gentle Automix balancing
    if (this.state.automixOn) {
      for (const [id, targetFader] of this.automixTargets.entries()) {
        const ch = findStrip(this.state, id);
        if (!ch || ch.kind !== 'ch' || !ch.on) continue;
        const level = frame.ch[ch.index - 1] ?? 0;
        if (level < 0.08) continue;
        // Gently pull loud peaks slightly down and bring quiet phrases back toward baseline
        const delta = level > 0.72 ? -0.004 : level < 0.42 ? 0.003 : (targetFader - ch.fader) * 0.04;
        const next = Math.max(targetFader - 0.12, Math.min(targetFader + 0.08, ch.fader + delta));
        if (Math.abs(next - ch.fader) > 0.001) {
          this.setParam(id, 'fader', next, undefined, false);
        }
      }
    }

    // 2. Auto-FX Speech detection (mute FX returns if instruments are silent while vocal speaks)
    if (this.state.autoFxSpeechOn) {
      const bandEnergy = Math.max(frame.ch[0] ?? 0, frame.ch[1] ?? 0, frame.ch[5] ?? 0);
      const voxEnergy = frame.ch[11] ?? 0;
      const shouldDuck = bandEnergy < 0.14 && voxEnergy > 0.25;
      if (shouldDuck !== this.state.autoFxDuckingActive) {
        this.state.autoFxDuckingActive = shouldDuck;
        this.state.fxReturns.slice(0, 3).forEach((fx) => {
          this.setParam(fx.id, 'on', !shouldDuck, undefined, false);
        });
        this.emit('full_state', this.state, this.undoStack.length);
      }
    }
  }

  public setMuteGroup(index: number, active: boolean): void {
    if (index < 0 || index > 3) return;
    this.state.muteGroups[index] = active;
    if (this.state.connection.mode === 'live') {
      this.oscClient.send(`/config/mute/${index + 1}`, [{ type: 'i', value: active ? 1 : 0 }]);
    }
    this.emit('mute_group_updated', index, active);
  }

  public setFxParam(slotIndex: number, paramIndex: number, value: number): void {
    const slot = this.state.fxSlots[slotIndex];
    if (!slot || paramIndex < 0 || paramIndex >= 64) return;
    while (slot.params.length <= paramIndex) slot.params.push(0.5);
    slot.params[paramIndex] = Math.max(0, Math.min(1, value));
    if (this.state.connection.mode === 'live') {
      const pNum = String(paramIndex + 1).padStart(2, '0');
      this.oscClient.send(`/fx/${slot.index}/par/${pNum}`, [{ type: 'f', value: slot.params[paramIndex] }]);
    }
    this.emit('fx_updated', this.state.fxSlots);
  }

  public setFxType(slotIndex: number, typeId: number): void {
    const slot = this.state.fxSlots[slotIndex];
    if (!slot) return;
    const alg = getFxAlgorithm(typeId);
    slot.type = alg.id;
    slot.typeName = alg.name;
    if (alg.id === 27 || alg.id === 29) {
      slot.params = new Array(64).fill(0.5);
    } else if (alg.id === 28 || alg.id === 30) {
      slot.params = new Array(32).fill(0.5);
    } else {
      slot.params = alg.params.map((p) => p.defaultVal);
    }
    if (this.state.connection.mode === 'live') {
      this.oscClient.send(`/fx/${slot.index}/type`, [{ type: 'i', value: alg.id }]);
    }
    this.emit('fx_updated', this.state.fxSlots);
  }

  public setFxInsert(slotIndex: number, insert: boolean): void {
    const slot = this.state.fxSlots[slotIndex];
    if (!slot) return;
    slot.insert = insert;
    if (this.state.connection.mode === 'live') {
      this.oscClient.send(`/fx/${slot.index}/insert`, [{ type: 'i', value: insert ? 1 : 0 }]);
    }
    this.emit('fx_updated', this.state.fxSlots);
  }

  /**
   * Assign independent Left (A) or Right (B) side of an XR18 FX slot (1..4) to any mono Channel or Bus,
   * OR assign the full Stereo FX slot to Main LR.
   * Hardware XR18 enum:
   * - Mono ch/bus `/insert/sel`: 0=Off, 1=FX1L, 2=FX1R, 3=FX2L, 4=FX2R, 5=FX3L, 6=FX3R, 7=FX4L, 8=FX4R
   * - Stereo Main LR `/lr/insert/sel`: 0=Off, 1=FX1, 2=FX2, 3=FX3, 4=FX4
   */
  public setFxInsertRoute(slotIndex: number, side: 'L' | 'R' | 'stereo', stripId: string | null): void {
    if (slotIndex < 0 || slotIndex > 3) return;
    const fxNum = slotIndex + 1;
    const monoSelL = slotIndex * 2 + 1;
    const monoSelR = slotIndex * 2 + 2;
    const targetMonoSel = side === 'L' ? monoSelL : monoSelR;

    const monoStrips = [...this.state.channels, ...this.state.buses];

    // If assigning Main LR (stereo), detach both L & R mono strips on this slot first
    if (stripId === 'lr' || side === 'stereo') {
      for (const s of monoStrips) {
        if (s.insertSlot === monoSelL || s.insertSlot === monoSelR) {
          this.setParam(s.id, 'insertOn', false, undefined, false);
          this.setParam(s.id, 'insertSlot', 0, undefined, false);
        }
      }
      if (stripId === 'lr') {
        this.setFxInsert(slotIndex, true);
        this.setParam('lr', 'insertSlot', fxNum, `Insert FX ${fxNum} su MAIN LR`);
        this.setParam('lr', 'insertOn', true, undefined, false);
      } else if (this.state.lr.insertSlot === fxNum) {
        this.setParam('lr', 'insertOn', false, undefined, false);
        this.setParam('lr', 'insertSlot', 0, undefined, false);
      }
      this.emit('full_state', this.state, this.undoStack.length);
      return;
    }

    // Assigning or clearing a mono side (L or R):
    // 1. If Main LR currently owns this stereo FX slot, detach LR first
    if (this.state.lr.insertSlot === fxNum) {
      this.setParam('lr', 'insertOn', false, undefined, false);
      this.setParam('lr', 'insertSlot', 0, undefined, false);
    }

    // 2. Detach any previous mono strip currently using this exact L/R side
    for (const s of monoStrips) {
      if (s.insertSlot === targetMonoSel && s.id !== stripId) {
        this.setParam(s.id, 'insertOn', false, undefined, false);
        this.setParam(s.id, 'insertSlot', 0, undefined, false);
      }
    }

    // 3. Attach new strip (if any) and make sure the FX slot is switched to INSERT mode
    if (stripId) {
      this.setFxInsert(slotIndex, true);
      this.setParam(stripId, 'insertSlot', targetMonoSel, `Insert FX ${fxNum} ${side}`);
      this.setParam(stripId, 'insertOn', true, undefined, false);
    }

    this.emit('full_state', this.state, this.undoStack.length);
  }

  /** 1-click switch all 16 inputs between Analog Live and USB Virtual Soundcheck */
  public setUsbMode(usbMode: boolean): void {
    for (const ch of this.state.channels) {
      if (ch.preamp) {
        ch.preamp.usbReturn = usbMode;
        if (this.state.connection.mode === 'live') {
          this.oscClient.send(`/${ch.id}/preamp/rtnsw`, [{ type: 'i', value: usbMode ? 1 : 0 }]);
        }
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public applyState(next: MixerState): void {
    const conn = this.state.connection;
    this.recordStateDiff(this.state, next);
    this.state = next;
    this.state.connection = conn;
    if (!this.state.hwSnapshots) {
      this.state.hwSnapshots = Array.from({ length: 64 }, (_, i) => ({ slot: i + 1, name: '' }));
    }
    if (!this.state.routing) {
      this.state.routing = createDefaultRoutingMatrix();
    }
    if (this.state.soloLevel === undefined) this.state.soloLevel = 0.75;
    // A recalled/imported state defines the sends itself: no Monitor Solo survives it
    // (callers release active Solos first so the musicians' real mutes are restored).
    this.state.monitorSolo = Array.from({ length: 6 }, () => null);
    this.syncAllSendMutes();
    if (this.state.connection.mode === 'live') {
      this.pushStateToLiveHardware();
    }
    this.emit('full_state', this.state, this.undoStack.length);
    this.emitMonitorSolo();
  }

  /** Push full state parameters gently to physical XR18 when recalling a snapshot or .scn file */
  private pushStateToLiveHardware(): void {
    const msgs: Array<{ address: string; arg: NonNullable<ReturnType<typeof toXr18Osc>>['arg'] }> = [];
    const collect = (stripId: string, path: string, val: unknown) => {
      const osc = toXr18Osc(stripId, path, val);
      if (osc) msgs.push(osc);
    };

    const allStrips = [
      ...this.state.channels,
      this.state.aux,
      ...this.state.fxReturns,
      ...this.state.buses,
      ...this.state.dcas,
      this.state.lr,
    ];
    for (const s of allStrips) {
      collect(s.id, 'name', s.name);
      collect(s.id, 'color', s.color);
      collect(s.id, 'fader', s.fader);
      collect(s.id, 'on', s.on);
      if (s.kind !== 'dca') collect(s.id, 'pan', s.pan);
      if (s.preamp) {
        collect(s.id, 'preamp.gain', s.preamp.gain);
        collect(s.id, 'preamp.invert', s.preamp.invert);
        collect(s.id, 'preamp.hpfOn', s.preamp.hpfOn);
        collect(s.id, 'preamp.hpfFreq', s.preamp.hpfFreq);
      }
      if (s.eq) {
        collect(s.id, 'eq.on', s.eq.on);
        if (s.eq.mode) collect(s.id, 'eq.mode', s.eq.mode);
        s.eq.bands.forEach((b, bi) => {
          collect(s.id, `eq.bands.${bi}.type`, b.type);
          collect(s.id, `eq.bands.${bi}.f`, b.f);
          collect(s.id, `eq.bands.${bi}.g`, b.g);
          collect(s.id, `eq.bands.${bi}.q`, b.q);
        });
        s.eq.geq?.forEach((gv, gi) => collect(s.id, `eq.geq.${gi}`, gv));
      }
      s.sends?.forEach((snd, si) => {
        // Muted sends go out as level -oo (no per-send on/off on the XR18)
        collect(s.id, `sends.${si}.level`, snd.on ? snd.level : 0);
        collect(s.id, `sends.${si}.tap`, snd.tap);
      });
    }
    msgs.forEach((m, idx) => {
      setTimeout(() => this.oscClient.send(m.address, [m.arg]), Math.floor(idx / 20) * 12);
    });
  }

  public clearSolo(): void {
    const allStrips = [
      ...this.state.channels,
      this.state.aux,
      ...this.state.fxReturns,
      ...this.state.buses,
      ...this.state.dcas,
      this.state.lr,
    ];
    for (const s of allStrips) {
      if (s.solo) {
        s.solo = false;
        if (this.state.connection.mode === 'live') {
          const osc = toXr18Osc(s.id, 'solo', false);
          if (osc) this.oscClient.send(osc.address, [osc.arg]);
        }
      }
    }
    if (this.state.connection.mode === 'live') {
      this.oscClient.send('/-action/clearsolo', [{ type: 'i', value: 1 }]);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public setSoloLevel(level: number): void {
    this.state.soloLevel = Math.max(0, Math.min(1, level));
    if (this.state.connection.mode === 'live') {
      this.oscClient.send('/config/solo/level', [{ type: 'f', value: this.state.soloLevel }]);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public setSoloConfig(
    patch: Partial<{ chMode: 'pfl' | 'afl'; busMode: 'pfl' | 'afl'; dim: boolean; mono: boolean }>,
  ): void {
    const cur = this.state.soloConfig ?? { chMode: 'pfl', busMode: 'afl', dim: false, mono: false };
    this.state.soloConfig = { ...cur, ...patch };
    if (this.state.connection.mode === 'live') {
      if (patch.chMode !== undefined) {
        this.oscClient.send('/config/solo/chmode', [{ type: 'i', value: patch.chMode === 'afl' ? 1 : 0 }]);
      }
      if (patch.busMode !== undefined) {
        this.oscClient.send('/config/solo/busmode', [{ type: 'i', value: patch.busMode === 'afl' ? 1 : 0 }]);
      }
      if (patch.dim !== undefined) {
        this.oscClient.send('/config/solo/dim', [{ type: 'i', value: patch.dim ? 1 : 0 }]);
      }
      if (patch.mono !== undefined) {
        this.oscClient.send('/config/solo/mono', [{ type: 'i', value: patch.mono ? 1 : 0 }]);
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public setLinkCfg(
    patch: Partial<{ preamp: boolean; eq: boolean; dyn: boolean; fdrmute: boolean }>,
  ): void {
    const cur = this.state.linkCfg ?? { preamp: false, eq: true, dyn: true, fdrmute: true };
    this.state.linkCfg = { ...cur, ...patch };
    if (this.state.connection.mode === 'live') {
      if (patch.preamp !== undefined) {
        this.oscClient.send('/config/linkcfg/hadly', [{ type: 'i', value: patch.preamp ? 1 : 0 }]);
      }
      if (patch.eq !== undefined) {
        this.oscClient.send('/config/linkcfg/eq', [{ type: 'i', value: patch.eq ? 1 : 0 }]);
      }
      if (patch.dyn !== undefined) {
        this.oscClient.send('/config/linkcfg/dyn', [{ type: 'i', value: patch.dyn ? 1 : 0 }]);
      }
      if (patch.fdrmute !== undefined) {
        this.oscClient.send('/config/linkcfg/fdrmute', [{ type: 'i', value: patch.fdrmute ? 1 : 0 }]);
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  /** Sync Delay FX slot time (ms) to a tapped or song BPM */
  public tapTempo(bpm: number): void {
    const safeBpm = Math.max(30, Math.min(280, bpm));
    const delayMs = Math.max(1, Math.min(3000, 60000 / safeBpm));
    const normTime = (delayMs - 1) / (3000 - 1);
    const delayIds = new Set([10, 11, 12, 21, 24, 25, 26]);
    const delaySlotIdx = this.state.fxSlots.findIndex((s) => delayIds.has(s.type));
    if (delaySlotIdx >= 0) {
      this.setFxParam(delaySlotIdx, 0, normTime);
    }
  }

  /** Hardware Output / USB / Ultranet P16 Patch Matrix update */
  public setRoutingPatch(
    target: 'aux' | 'usb' | 'p16' | 'main',
    index: number,
    src?: number,
    pos?: number,
  ): void {
    if (!this.state.routing) this.state.routing = createDefaultRoutingMatrix();
    const list =
      target === 'aux'
        ? this.state.routing.auxOut
        : target === 'usb'
          ? this.state.routing.usbOut
          : target === 'p16'
            ? this.state.routing.p16Out
            : this.state.routing.mainOut;
    const item = list[index];
    if (!item) return;

    const pad = String(index + 1).padStart(2, '0');
    if (src !== undefined) {
      item.src = src;
      if (this.state.connection.mode === 'live') {
        this.oscClient.send(`/routing/${target}/${pad}/src`, [{ type: 'i', value: src }]);
      }
    }
    if (pos !== undefined) {
      item.pos = pos;
      if (this.state.connection.mode === 'live') {
        this.oscClient.send(`/routing/${target}/${pad}/pos`, [{ type: 'i', value: pos }]);
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  public applyRoutingPreset(preset: 'live_default' | 'rec_post_eq' | 'iem_prefader'): void {
    if (preset === 'live_default') {
      for (let i = 0; i < 16; i++) this.setRoutingPatch('usb', i, i, 0);
      this.setRoutingPatch('usb', 16, 36, 8);
      this.setRoutingPatch('usb', 17, 37, 8);
      for (let a = 0; a < 6; a++) this.setRoutingPatch('aux', a, 26 + a, 8);
    } else if (preset === 'rec_post_eq') {
      for (let i = 0; i < 16; i++) this.setRoutingPatch('usb', i, i, 4);
      this.setRoutingPatch('usb', 16, 36, 8);
      this.setRoutingPatch('usb', 17, 37, 8);
    } else if (preset === 'iem_prefader') {
      for (let a = 0; a < 6; a++) this.setRoutingPatch('aux', a, 26 + a, 6);
    }
  }

  /** Mixing Station style Copy & Paste between channels/buses */
  public copyStrip(fromId: string, toId: string, scope: CopyStripScope): void {
    if (fromId === toId) return;
    const src = findStrip(this.state, fromId);
    const dst = findStrip(this.state, toId);
    if (!src || !dst) return;

    if (scope.preamp && src.preamp && dst.preamp) {
      this.setParam(toId, 'preamp.gain', src.preamp.gain, `Copia Preamp da ${src.name}`);
      this.setParam(toId, 'preamp.invert', src.preamp.invert, undefined, false);
      this.setParam(toId, 'preamp.hpfOn', src.preamp.hpfOn, undefined, false);
      this.setParam(toId, 'preamp.hpfFreq', src.preamp.hpfFreq, undefined, false);
    }
    if (scope.eq && src.eq && dst.eq) {
      this.setParam(toId, 'eq.on', src.eq.on, `Copia EQ da ${src.name}`);
      const maxB = Math.min(src.eq.bands.length, dst.eq.bands.length);
      for (let i = 0; i < maxB; i++) {
        this.setParam(toId, `eq.bands.${i}.type`, src.eq.bands[i].type, undefined, false);
        this.setParam(toId, `eq.bands.${i}.f`, src.eq.bands[i].f, undefined, false);
        this.setParam(toId, `eq.bands.${i}.g`, src.eq.bands[i].g, undefined, false);
        this.setParam(toId, `eq.bands.${i}.q`, src.eq.bands[i].q, undefined, false);
      }
      if (src.eq.mode && dst.eq.mode !== undefined) {
        this.setParam(toId, 'eq.mode', src.eq.mode, undefined, false);
      }
      if (src.eq.geq && dst.eq.geq) {
        src.eq.geq.forEach((v, gi) => this.setParam(toId, `eq.geq.${gi}`, v, undefined, false));
      }
    }
    if (scope.gate && src.gate && dst.gate) {
      for (const [k, v] of Object.entries(src.gate)) {
        this.setParam(toId, `gate.${k}`, v, undefined, false);
      }
    }
    if (scope.dyn && src.dyn && dst.dyn) {
      for (const [k, v] of Object.entries(src.dyn)) {
        this.setParam(toId, `dyn.${k}`, v, undefined, false);
      }
    }
    if (scope.sends && src.sends && dst.sends) {
      const maxS = Math.min(src.sends.length, dst.sends.length);
      for (let i = 0; i < maxS; i++) {
        this.setParam(toId, `sends.${i}.level`, src.sends[i].level, undefined, false);
        this.setParam(toId, `sends.${i}.on`, src.sends[i].on, undefined, false);
        this.setParam(toId, `sends.${i}.tap`, src.sends[i].tap, undefined, false);
      }
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  /** Clone all channel/aux/fx sends from one Monitor Bus (0..5) to another Monitor Bus (0..5) */
  public cloneBusMix(fromBusIndex: number, toBusIndex: number): void {
    if (fromBusIndex === toBusIndex || fromBusIndex < 0 || fromBusIndex > 5 || toBusIndex < 0 || toBusIndex > 5) {
      return;
    }
    // Never copy (or overwrite) a temporarily soloed mix
    if (this.state.monitorSolo?.[fromBusIndex]) this.setMonitorSolo(fromBusIndex, null);
    if (this.state.monitorSolo?.[toBusIndex]) this.setMonitorSolo(toBusIndex, null);
    const sendStrips = [...this.state.channels, this.state.aux, ...this.state.fxReturns];
    for (const st of sendStrips) {
      const srcSend = st.sends?.[fromBusIndex];
      if (!srcSend || !st.sends?.[toBusIndex]) continue;
      this.setParam(st.id, `sends.${toBusIndex}.level`, srcSend.level, undefined, false);
      this.setParam(st.id, `sends.${toBusIndex}.on`, srcSend.on, undefined, false);
      this.setParam(st.id, `sends.${toBusIndex}.tap`, srcSend.tap, undefined, false);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  // ---------------------------------------------------------------------------
  // Personal Monitoring (Monitor Bus 0..5)
  // ---------------------------------------------------------------------------

  /** Sources that can feed a Monitor Bus: 16 channels, Aux 17/18, 4 FX returns */
  private monitorSources() {
    return [...this.state.channels, this.state.aux, ...this.state.fxReturns];
  }

  private ensureMonitorSolo(): Array<MonitorSoloState | null> {
    const cur = this.state.monitorSolo;
    if (!cur || cur.length !== 6) {
      this.state.monitorSolo = Array.from({ length: 6 }, (_, i) => cur?.[i] ?? null);
    }
    return this.state.monitorSolo!;
  }

  private emitMonitorSolo(): void {
    const solos = this.ensureMonitorSolo();
    if (this.state.connection.mode === 'live') this.persist?.setSolo(solos);
    this.emit('monitor_solo_updated', solos);
  }

  /**
   * Real Solo inside one Monitor Bus: every other send to that bus is switched off on the
   * mixer and the original on/off states are kept server-side, so they are restored when Solo
   * is released (even if the musician's phone disconnects meanwhile). Other buses are untouched.
   * A stereo-linked channel keeps its partner audible.
   */
  public setMonitorSolo(busIndex: number, stripId: string | null): void {
    if (!Number.isInteger(busIndex) || busIndex < 0 || busIndex > 5) return;
    const solos = this.ensureMonitorSolo();
    const sources = this.monitorSources();
    if (stripId !== null && !sources.some((s) => s.id === stripId && s.sends?.[busIndex])) return;

    const current = solos[busIndex];
    const restore: Record<string, boolean> = current ? current.restore : {};
    if (!current) {
      for (const s of sources) {
        const snd = s.sends?.[busIndex];
        if (snd) restore[s.id] = snd.on;
      }
    }

    if (stripId === null) {
      for (const s of sources) {
        if (restore[s.id] !== undefined) this.setParam(s.id, `sends.${busIndex}.on`, restore[s.id], undefined, false);
      }
      solos[busIndex] = null;
    } else {
      const partnerId = this.getStereoPartner(stripId)?.id;
      for (const s of sources) {
        if (!s.sends?.[busIndex]) continue;
        const audible = s.id === stripId || s.id === partnerId;
        this.setParam(s.id, `sends.${busIndex}.on`, audible, undefined, false);
      }
      solos[busIndex] = { stripId, restore };
    }
    this.emitMonitorSolo();
  }

  /** Release every active Monitor Solo restoring the original sends (before snapshot recalls) */
  public releaseAllMonitorSolos(): void {
    const solos = this.state.monitorSolo;
    if (!solos?.some(Boolean)) return;
    solos.forEach((s, bus) => {
      if (s) this.setMonitorSolo(bus, null);
    });
  }

  /**
   * While a Monitor Solo is active, a Mute toggle coming from a client on a non-soloed source
   * only updates the value that will be restored, instead of un-muting it during the Solo.
   * Returns true when the command was consumed.
   */
  public interceptMonitorSoloSendOn(stripId: string, path: string, value: unknown): boolean {
    const m = /^sends\.([0-5])\.on$/.exec(path);
    if (!m) return false;
    const bus = Number(m[1]);
    const solo = this.state.monitorSolo?.[bus];
    if (!solo || !(stripId in solo.restore)) return false;
    solo.restore[stripId] = Boolean(value);
    const partnerId = this.getStereoPartner(solo.stripId)?.id;
    if (stripId === solo.stripId || stripId === partnerId) return false; // really mute/unmute the soloed one
    // Re-sync the client that optimistically flipped the switch with the real mixer value
    const real = this.monitorSources().find((s) => s.id === stripId)?.sends?.[bus]?.on;
    this.emit('param_updated', stripId, path, real, this.undoStack.length);
    this.emitMonitorSolo();
    return true;
  }

  /**
   * Monitor Bus pickup point: set the send tap of all 16 input channels feeding this bus.
   * (Pre-Fader keeps FOH fader moves out of the musicians' ears.)
   */
  public setMonitorTap(busIndex: number, tap: SendTap): void {
    if (!Number.isInteger(busIndex) || busIndex < 0 || busIndex > 5) return;
    if (!Number.isInteger(tap) || tap < 0 || tap > 5) return;
    for (const ch of this.state.channels) {
      if (ch.sends?.[busIndex]) this.setParam(ch.id, `sends.${busIndex}.tap`, tap, undefined, false);
    }
  }

  /**
   * Write an IEM template's starting mix to a Monitor Bus: send level, mute and (on the odd bus
   * of a stereo pair, where the XR18 has per-send pan) pan of each listed source, plus the mix
   * volume if the template saved one. One undo step per parameter, labelled with the template.
   */
  public applyMonitorTemplate(busIndex: number, template: MonitorTemplate): void {
    if (!Number.isInteger(busIndex) || busIndex < 0 || busIndex > 5) return;
    if (this.state.monitorSolo?.[busIndex]) this.setMonitorSolo(busIndex, null);
    const bus = this.state.buses[busIndex];
    const stereoPan = Boolean(bus?.stereoLink) && busIndex % 2 === 0;
    const label = `Modello ${template.name}`;
    for (const c of template.channels) {
      const src = this.monitorSources().find((s) => s.id === c.stripId);
      if (!src?.sends?.[busIndex]) continue;
      // Level first, then mute: a muted send stores the level and writes -oo to the mixer
      this.setParam(src.id, `sends.${busIndex}.level`, c.level, label);
      this.setParam(src.id, `sends.${busIndex}.on`, c.on, label);
      if (stereoPan && typeof c.pan === 'number') this.setParam(src.id, `sends.${busIndex}.pan`, c.pan, label);
    }
    if (bus && typeof template.masterLevel === 'number') this.setParam(bus.id, 'fader', template.masterLevel, label);
  }

  /** Recall internal XR18 Hardware Snapshot slot 1..64 */
  public loadHwSnapshot(slot: number): void {
    if (slot < 1 || slot > 64) return;
    this.state.activeHwSnapshot = slot;
    if (this.state.connection.mode === 'live') {
      this.oscClient.send('/-snap/load', [{ type: 'i', value: slot }]);
      setTimeout(() => this.oscClient.requestInitialSync(), 350);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  /** Save current XR18 state into internal XR18 Hardware Snapshot slot 1..64 */
  public saveHwSnapshot(slot: number, name: string): void {
    if (slot < 1 || slot > 64) return;
    const cleanName = name.trim().slice(0, 16) || `Snap ${slot}`;
    const entry = this.state.hwSnapshots.find((s) => s.slot === slot);
    if (entry) entry.name = cleanName;
    this.state.activeHwSnapshot = slot;
    if (this.state.connection.mode === 'live') {
      const pad = String(slot).padStart(2, '0');
      this.oscClient.send(`/-snap/${pad}/name`, [{ type: 's', value: cleanName }]);
      this.oscClient.send('/-snap/save', [{ type: 'i', value: slot }]);
    }
    this.emit('full_state', this.state, this.undoStack.length);
  }

  /**
   * Who is making the current changes (set by the server around each client command), so that
   * "Annulla" undoes only your own changes and never a musician's (or vice versa).
   */
  public undoOwner = 'system';
  private undoTimer: NodeJS.Timeout | null = null;

  private emitUndoSoon(): void {
    if (this.undoTimer) return;
    this.undoTimer = setTimeout(() => {
      this.undoTimer = null;
      this.emit('undo_changed');
    }, 120);
  }

  /** How many own changes can be undone, and what the next "Annulla" would undo */
  public undoInfo(owner: string): { count: number; label: string | null } {
    let count = 0;
    let label: string | null = null;
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      if (this.undoStack[i].owner !== owner) continue;
      if (label === null) label = this.undoStack[i].label;
      count++;
    }
    return { count, label };
  }

  /** Undo the last change made by `owner` (default: whoever is acting now) */
  public undo(owner: string = this.undoOwner): void {
    let i = this.undoStack.length - 1;
    while (i >= 0 && this.undoStack[i].owner !== owner) i--;
    if (i < 0) return;
    const [entry] = this.undoStack.splice(i, 1);
    this.emitUndoSoon();
    if (!entry) return;
    this.setParam(entry.stripId, entry.path, entry.prevValue, undefined, false);
    this.scheduleReadbackFor(entry.stripId, entry.path);
  }

  // ---------------------------------------------------------------------------
  // "Ripristina tutto" / "Mantieni modifiche" (like Bandimo): AURA remembers the original
  // value of everything IT changed on the mixer since the reference point (connection or the
  // last "Mantieni modifiche"). Changes made by other apps (X AIR, X Air Edit) are not tracked.
  // ---------------------------------------------------------------------------

  private changeLog = new Map<string, { stripId: string; path: string; original: unknown }>();
  private revertingChanges = false;
  private changesTimer: NodeJS.Timeout | null = null;

  public get sessionChangeCount(): number {
    return this.changeLog.size;
  }

  private recordChange(stripId: string, path: string, prev: unknown, next: unknown): void {
    if (this.applyingIncoming || this.revertingChanges) return;
    const key = `${stripId}|${path}`;
    const entry = this.changeLog.get(key);
    if (!entry) this.changeLog.set(key, { stripId, path, original: prev });
    else if (entry.original === next) this.changeLog.delete(key); // back where it started
    this.emitChangesSoon();
  }

  /** Recalls (snapshots, profiles, imports) replace the whole state: log what they changed */
  private recordStateDiff(before: MixerState, after: MixerState): void {
    const flatten = (obj: unknown, prefix: string, out: Map<string, unknown>) => {
      if (obj === null || typeof obj !== 'object') {
        out.set(prefix, obj);
        return;
      }
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (!prefix && (k === 'id' || k === 'kind' || k === 'index')) continue;
        flatten(v, prefix ? `${prefix}.${k}` : k, out);
      }
    };
    const strips = (s: MixerState) => [...s.channels, s.aux, ...s.fxReturns, ...s.buses, ...s.dcas, s.lr];
    const afterById = new Map(strips(after).map((s) => [s.id, s]));
    for (const a of strips(before)) {
      const b = afterById.get(a.id);
      if (!b) continue;
      const fa = new Map<string, unknown>();
      const fb = new Map<string, unknown>();
      flatten(a, '', fa);
      flatten(b, '', fb);
      for (const [path, prev] of fa) {
        const next = fb.get(path);
        if (next !== undefined && next !== prev) this.recordChange(a.id, path, prev, next);
      }
    }
  }

  private emitChangesSoon(): void {
    if (this.changesTimer) return;
    this.changesTimer = setTimeout(() => {
      this.changesTimer = null;
      this.emit('session_changes', this.changeLog.size);
    }, 150);
  }

  /** "Mantieni modifiche": the current state becomes the new reference point */
  public keepChanges(): void {
    this.changeLog.clear();
    this.emitChangesSoon();
  }

  /**
   * "Ripristina tutto": put back every value AURA changed since the reference point, then read
   * those values back from the XR18 to confirm what really arrived.
   */
  public resetAll(): void {
    this.releaseAllMonitorSolos();
    const entries = [...this.changeLog.values()];
    this.revertingChanges = true;
    try {
      for (const e of entries) this.setParam(e.stripId, e.path, e.original, 'Ripristina tutto', false);
    } finally {
      this.revertingChanges = false;
    }
    this.changeLog.clear();
    this.syncAllSendMutes();
    this.emit('full_state', this.state, this.undoStack.length);
    this.emitChangesSoon();
    if (this.state.connection.mode === 'live') {
      setTimeout(() => {
        for (const e of entries) {
          const q = this.oscFor(e.stripId, e.path, e.original);
          if (q) this.oscClient.send(q.address);
        }
      }, MixerEngine.READBACK_DELAY_MS);
    }
  }

  private bindOscEvents(): void {
    this.oscClient.on('discovered', (mixer: DiscoveredMixer) => {
      this.discoveredMap.set(mixer.ip, mixer);
      if (this.state.connection.mode === 'live' && this.state.connection.mixerIp === mixer.ip) {
        this.state.connection = {
          ...this.state.connection,
          connected: true,
          mixerName: mixer.name,
          mixerModel: mixer.model,
          firmware: mixer.firmware,
          lastSeenMs: Date.now(),
          // Re-detected on every keepalive reply: follows cable unplug -> Wi-Fi fallback
          ...detectLinkToIp(mixer.ip),
        };
        this.emit('connection_updated', this.state.connection);
      }
      this.emit('discovered', Array.from(this.discoveredMap.values()));
    });

    this.oscClient.on('meters1', (levels: number[]) => {
      this.liveMeters1 = levels;
    });

    this.oscClient.on('meters4', (rta: number[]) => {
      if (rta.length >= 100) this.liveRta = rta.slice(0, 100);
    });

    this.oscClient.on(
      'meters6',
      (dyn: { gateOpen: number[]; gr: number[]; busGr: number[]; lrGr: number }) => {
        this.liveDyn = dyn;
      },
    );

    this.oscClient.on('meters7', (amx: number[]) => {
      this.liveAutomixDb = amx;
    });

    this.oscClient.on('ready_for_push', () => {
      if (this.state.connection.mode === 'live') {
        this.pushStateToLiveHardware();
      }
    });

    this.oscClient.on('telemetry', (t: { ok: boolean; pingMs?: number; packetLossPct: number }) => {
      if (this.state.connection.mode !== 'live') return;
      this.state.connection.packetLossPct = t.packetLossPct;
      if (t.ok && t.pingMs !== undefined) {
        this.state.connection.pingMs = t.pingMs;
        this.state.connection.connected = true;
        this.state.connection.lastSeenMs = Date.now();
      } else if (!t.ok && Date.now() - this.state.connection.lastSeenMs > 6000) {
        this.state.connection.connected = false;
      }
      this.emit('connection_updated', this.state.connection);
    });

    this.oscClient.on('osc', (msg: OscMessage) => {
      if (this.state.connection.mode !== 'live') return;
      this.state.connection.connected = true;
      this.state.connection.lastSeenMs = Date.now();
      // The mixer already has these values: update AURA only, never write them back
      this.applyingIncoming = true;
      try {
        this.applyIncomingOsc(msg);
      } finally {
        this.applyingIncoming = false;
      }
    });
  }

  private applyIncomingOsc(msg: OscMessage): void {
    const { address, args } = msg;
    if (!args.length) return;
    const val = args[0].value;

    // Mute groups
    const mg = /^\/config\/mute\/([1-4])$/.exec(address);
    if (mg) {
      const idx = Number(mg[1]) - 1;
      const active = Number(val) === 1;
      this.state.muteGroups[idx] = active;
      this.emit('mute_group_updated', idx, active);
      return;
    }

    // Stereo Links (/config/chlink/1-2, /config/buslink/1-2)
    const linkM = /^\/config\/(ch|bus)link\/(\d+)-\d+$/.exec(address);
    if (linkM) {
      const kind = linkM[1] as 'ch' | 'bus';
      const oddIdx = Number(linkM[2]);
      const list = kind === 'ch' ? this.state.channels : this.state.buses;
      const odd = list[oddIdx - 1];
      const even = list[oddIdx];
      if (odd && even) {
        const on = Number(val) === 1;
        odd.stereoLink = on;
        even.stereoLink = on;
        this.emit('full_state', this.state, this.undoStack.length);
      }
      return;
    }

    // Solo Switches, Solo Config & Link Config
    if (address === '/config/solo/level') {
      this.state.soloLevel = Number(val);
      return;
    }
    if (address === '/config/solo/chmode' || address === '/config/solo/busmode' || address === '/config/solo/dim' || address === '/config/solo/mono') {
      const cur = this.state.soloConfig ?? { chMode: 'pfl', busMode: 'afl', dim: false, mono: false };
      if (address.endsWith('/chmode')) cur.chMode = Number(val) === 1 ? 'afl' : 'pfl';
      if (address.endsWith('/busmode')) cur.busMode = Number(val) === 1 ? 'afl' : 'pfl';
      if (address.endsWith('/dim')) cur.dim = Number(val) === 1;
      if (address.endsWith('/mono')) cur.mono = Number(val) === 1;
      this.state.soloConfig = cur;
      return;
    }
    if (address.startsWith('/config/linkcfg/')) {
      const cur = this.state.linkCfg ?? { preamp: false, eq: true, dyn: true, fdrmute: true };
      const on = Number(val) === 1;
      if (address.endsWith('/hadly')) cur.preamp = on;
      if (address.endsWith('/eq')) cur.eq = on;
      if (address.endsWith('/dyn')) cur.dyn = on;
      if (address.endsWith('/fdrmute')) cur.fdrmute = on;
      this.state.linkCfg = cur;
      return;
    }
    const soloM = /^\/-stat\/solosw\/(\d{2})$/.exec(address);
    if (soloM) {
      const sId = soloSwitchToStripId(Number(soloM[1]));
      if (sId) this.setParam(sId, 'solo', Number(val) === 1, undefined, false);
      return;
    }

    // Hardware Snapshots (/-snap/index, /-snap/01..64/name)
    if (address === '/-snap/index') {
      this.state.activeHwSnapshot = Number(val);
      return;
    }
    const snapM = /^\/-snap\/(\d{2})\/name$/.exec(address);
    if (snapM) {
      const slotNum = Number(snapM[1]);
      const slotEntry = this.state.hwSnapshots.find((s) => s.slot === slotNum);
      if (slotEntry) slotEntry.name = String(val);
      return;
    }

    // FX Slots (/fx/1..4/type|insert|par/01..16)
    const fxM = /^\/fx\/([1-4])\/(type|insert|par\/(\d{2}))$/.exec(address);
    if (fxM) {
      const slot = this.state.fxSlots[Number(fxM[1]) - 1];
      if (!slot) return;
      if (fxM[2] === 'type') {
        const alg = getFxAlgorithm(Number(val));
        slot.type = alg.id;
        slot.typeName = alg.name;
      } else if (fxM[2] === 'insert') {
        slot.insert = Number(val) === 1;
      } else if (fxM[3]) {
        const pIdx = Number(fxM[3]) - 1;
        const num = Number(val);
        if (pIdx >= 0 && pIdx < 64 && Number.isFinite(num)) {
          while (slot.params.length <= pIdx) slot.params.push(0.5);
          slot.params[pIdx] = num;
        }
      }
      this.emit('fx_updated', this.state.fxSlots);
      return;
    }

    // Hardware Output Routing (/routing/aux|usb|p16|main/XX/src|pos)
    const rtM = /^\/routing\/(aux|usb|p16|main)\/(\d{2})\/(src|pos)$/.exec(address);
    if (rtM) {
      if (!this.state.routing) this.state.routing = createDefaultRoutingMatrix();
      const target = rtM[1] as 'aux' | 'usb' | 'p16' | 'main';
      const idx = Number(rtM[2]) - 1;
      const list =
        target === 'aux'
          ? this.state.routing.auxOut
          : target === 'usb'
            ? this.state.routing.usbOut
            : target === 'p16'
              ? this.state.routing.p16Out
              : this.state.routing.mainOut;
      if (list[idx]) {
        if (rtM[3] === 'src') list[idx].src = Number(val);
        else list[idx].pos = Number(val);
      }
      return;
    }

    // Headamp gain/phantom
    const ha = /^\/headamp\/(\d{2})\/(gain|phantom)$/.exec(address);
    if (ha) {
      const stripId = `ch/${ha[1]}`;
      const path = ha[2] === 'gain' ? 'preamp.gain' : 'preamp.phantom48v';
      this.setParam(stripId, path, ha[2] === 'gain' ? Number(val) : Number(val) === 1, undefined, false);
      return;
    }

    // Channel / Bus / LR / DCA / Aux / FXRtn
    let stripId: string | null = null;
    let rest = '';
    const chM = /^\/(ch\/\d{2}|bus\/[1-6]|dca\/[1-4]|lr)\/(.+)$/.exec(address);
    const auxM = /^\/rtn\/aux\/(.+)$/.exec(address);
    const fxrM = /^\/rtn\/([1-4])\/(.+)$/.exec(address);

    if (chM) {
      stripId = chM[1];
      rest = chM[2];
    } else if (auxM) {
      stripId = 'aux';
      rest = auxM[1];
    } else if (fxrM) {
      stripId = `fxrtn/${fxrM[1]}`;
      rest = fxrM[2];
    }
    if (!stripId) return;

    if (rest === 'mix/fader' || rest === 'fader') this.setParam(stripId, 'fader', Number(val), undefined, false);
    else if (rest === 'mix/pan') this.setParam(stripId, 'pan', Number(val), undefined, false);
    else if (rest === 'mix/on' || rest === 'on') this.setParam(stripId, 'on', Number(val) === 1, undefined, false);
    else if (rest === 'config/name') {
      const cleanName = String(val);
      this.setParam(stripId, 'name', cleanName, undefined, false);
      if (stripId.startsWith('ch/') || stripId === 'aux') {
        this.setParam(stripId, 'role', '', undefined, false);
        this.setParam(stripId, 'icon', this.inferIconFromName(cleanName), undefined, false);
      }
    }
    else if (rest === 'config/color') this.setParam(stripId, 'color', Number(val), undefined, false);
    else if (rest === 'preamp/invert') this.setParam(stripId, 'preamp.invert', Number(val) === 1, undefined, false);
    else if (rest === 'preamp/hpon') this.setParam(stripId, 'preamp.hpfOn', Number(val) === 1, undefined, false);
    else if (rest === 'preamp/hpf') this.setParam(stripId, 'preamp.hpfFreq', Number(val), undefined, false);
    else if (rest === 'preamp/rtnsw') this.setParam(stripId, 'preamp.usbReturn', Number(val) === 1, undefined, false);
    else if (rest === 'eq/on') this.setParam(stripId, 'eq.on', Number(val) === 1, undefined, false);
    else if (rest === 'eq/mode') this.setParam(stripId, 'eq.mode', Number(val) === 1 ? 'geq' : 'peq', undefined, false);
    else if (rest === 'grp/dca') this.setParam(stripId, 'dcaGroups', Number(val), undefined, false);
    else if (rest === 'grp/mute') this.setParam(stripId, 'muteGroups', Number(val), undefined, false);
    else if (rest === 'insert/on') this.setParam(stripId, 'insertOn', Number(val) === 1, undefined, false);
    else if (rest === 'insert/sel') this.setParam(stripId, 'insertSlot', Number(val), undefined, false);
    else if (rest === 'automix/group') this.setParam(stripId, 'automixGroup', Number(val), undefined, false);
    else if (rest === 'automix/weight') this.setParam(stripId, 'automixWeight', Number(val), undefined, false);
    else {
      const eqB = /^eq\/([1-6])\/(type|f|g|q)$/.exec(rest);
      if (eqB) {
        const path = `eq.bands.${Number(eqB[1]) - 1}.${eqB[2]}`;
        this.setParam(stripId, path, Number(val), undefined, false);
        return;
      }
      const geqB = /^geq\/(.+)$/.exec(rest);
      if (geqB) {
        const gIdx = GEQ_BANDS_31.findIndex((g) => g.oscKey === geqB[1]);
        if (gIdx >= 0) this.setParam(stripId, `eq.geq.${gIdx}`, Number(val), undefined, false);
        return;
      }
      const gateM = /^gate\/(on|mode|thr|range|attack|hold|release|keysrc|filter\/on|filter\/type|filter\/f)$/.exec(rest);
      if (gateM) {
        const f = gateM[1];
        if (f === 'filter/on') this.setParam(stripId, 'gate.filterOn', Number(val) === 1, undefined, false);
        else if (f === 'filter/type') this.setParam(stripId, 'gate.filterType', Number(val), undefined, false);
        else if (f === 'filter/f') this.setParam(stripId, 'gate.filterFreq', Number(val), undefined, false);
        else this.setParam(stripId, `gate.${f}`, f === 'on' ? Number(val) === 1 : Number(val), undefined, false);
        return;
      }
      const dynM = /^dyn\/(on|mode|thr|ratio|knee|mgain|attack|hold|release|mix|keysrc|filter\/on|filter\/type|filter\/f)$/.exec(rest);
      if (dynM) {
        const f = dynM[1];
        if (f === 'filter/on') this.setParam(stripId, 'dyn.filterOn', Number(val) === 1, undefined, false);
        else if (f === 'filter/type') this.setParam(stripId, 'dyn.filterType', Number(val), undefined, false);
        else if (f === 'filter/f') this.setParam(stripId, 'dyn.filterFreq', Number(val), undefined, false);
        else this.setParam(stripId, `dyn.${f}`, f === 'on' ? Number(val) === 1 : Number(val), undefined, false);
        return;
      }
      // `grpon` (group enable) is NOT a send mute on the XR18: deliberately ignored.
      const sendM = /^mix\/(\d{2})\/(level|pan|tap)$/.exec(rest);
      if (sendM) {
        const sIdx = Number(sendM[1]) - 1;
        if (sendM[2] === 'level') this.applyIncomingSendLevel(stripId, sIdx, Number(val));
        else this.setParam(stripId, `sends.${sIdx}.${sendM[2]}`, Number(val), undefined, false);
      }
    }
  }

  private enrichDemoMeters(frame: MeterFrame): MeterFrame {
    // Simulate Dugan gain-sharing delta in dB when channels are assigned to Automix X (1) or Y (2)
    const automixGainDb = new Array(16).fill(0);
    for (const grp of [1, 2] as const) {
      const members = this.state.channels.filter((c) => c.automixGroup === grp && c.on);
      if (members.length === 0) continue;
      let sumEnergy = 0.001;
      for (const m of members) {
        const w = 0.5 + (m.automixWeight ?? 0.5);
        sumEnergy += (frame.ch[m.index - 1] ?? 0) * w;
      }
      for (const m of members) {
        const w = 0.5 + (m.automixWeight ?? 0.5);
        const share = ((frame.ch[m.index - 1] ?? 0) * w) / sumEnergy;
        automixGainDb[m.index - 1] = Number(Math.max(-12, Math.min(3, 10 * Math.log10(Math.max(0.06, share)))).toFixed(1));
      }
    }
    frame.automixGainDb = automixGainDb;
    return frame;
  }

  private buildLiveMeterFrame(): MeterFrame {
    const m = this.liveMeters1;
    const ch = Array.from({ length: 16 }, (_, i) => m[i] ?? 0);
    const aux: [number, number] = [m[16] ?? 0, m[17] ?? 0];
    const fxrtn = Array.from({ length: 4 }, (_, i) => m[18 + i * 2] ?? 0);
    const bus = Array.from({ length: 6 }, (_, i) => m[26 + i] ?? 0);
    const lr: [number, number] = [m[36] ?? 0, m[37] ?? 0];
    return {
      ts: Date.now(),
      ch,
      aux,
      fxrtn,
      bus,
      lr,
      gr: this.liveDyn.gr,
      gateOpen: this.liveDyn.gateOpen,
      busGr: this.liveDyn.busGr,
      lrGr: this.liveDyn.lrGr,
      automixGainDb: this.liveAutomixDb,
      rta: this.liveRta,
    };
  }
}
