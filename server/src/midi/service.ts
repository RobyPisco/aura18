import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { tk, tx, type MidiDeviceProfile, type MidiServerStatus, type Song, type Txt } from '@aura18/shared';
import { cueMessages, matchPort, type MidiBackend, type MidiOutPort } from './port.js';
import { MidiClock, type ClockMode, type ClockTimer } from './clock.js';
import type { TransportEvent } from '../backing/player.js';
import { FRAME, OUTPUT_RATE } from '../backing/mixdown.js';

export interface MidiServiceDeps {
  /** Created lazily: the native MIDI component may be missing on some computers */
  createBackend(): Promise<{ backend: MidiBackend | null; error: string | null }>;
  getDevices(): MidiDeviceProfile[];
  getSong(songId: string): Song | undefined;
  /** Where "MIDI dal PC" is kept (none: not saved, e.g. in tests) */
  settingsFile?: string;
  clockMode?: ClockMode;
  clockTimer?: ClockTimer;
  /** How often the MIDI outputs are listed again (plugged/unplugged devices); 0 = never */
  rescanMs?: number;
}

/**
 * MIDI sent by the PC: the songs' Program Changes when a song becomes active and the MIDI Clock
 * locked to the backing track. Emits 'status' (MidiServerStatus) for the apps.
 */
export class MidiService extends EventEmitter {
  private backend: MidiBackend | null = null;
  private loadError: string | null = null;
  private enabled = true;
  private ports: string[] = [];
  private open = new Map<string, MidiOutPort>();
  /** Ports that could not be opened (e.g. held by another program: WinMM ports are exclusive) */
  private openFailed = new Set<string>();
  private message: Txt | null = null;
  private clock: MidiClock;
  private clockTargets: string[] = [];
  private rescanTimer: NodeJS.Timeout | null = null;
  private lastStatus = '';

  constructor(private readonly deps: MidiServiceDeps) {
    super();
    this.clock = new MidiClock((b) => this.sendClockBytes(b), {
      mode: deps.clockMode ?? 'scheduled',
      timer: deps.clockTimer,
      frameSec: FRAME / OUTPUT_RATE,
    });
  }

  public async init(): Promise<void> {
    try {
      if (this.deps.settingsFile && fs.existsSync(this.deps.settingsFile)) {
        const s = JSON.parse(fs.readFileSync(this.deps.settingsFile, 'utf8')) as { serverMidi?: unknown };
        if (typeof s.serverMidi === 'boolean') this.enabled = s.serverMidi;
      }
    } catch {
      // damaged settings: defaults
    }
    const r = await this.deps.createBackend().catch((e: Error) => ({ backend: null, error: e.message }));
    this.backend = r.backend;
    this.loadError = r.error;
    this.refresh();
    if (this.backend && (this.deps.rescanMs ?? 3000) > 0) {
      this.rescanTimer = setInterval(() => this.refresh(), this.deps.rescanMs ?? 3000);
      this.rescanTimer.unref();
    }
  }

  public dispose(): void {
    if (this.rescanTimer) clearInterval(this.rescanTimer);
    this.clock.stop();
    for (const p of this.open.values()) p.close();
    this.open.clear();
  }

  /** The PC sends MIDI (the browsers must not) */
  public isActive(): boolean {
    return this.backend !== null && this.enabled;
  }

  public getStatus(): MidiServerStatus {
    const devices: Record<string, string | null> = {};
    for (const d of this.deps.getDevices()) {
      const i = matchPort(this.ports, d.outputName ?? '');
      // A port the PC cannot open is left to the browser
      devices[d.id] = i >= 0 && !this.openFailed.has(this.ports[i]) ? this.ports[i] : null;
    }
    return {
      available: this.backend !== null,
      enabled: this.enabled,
      active: this.isActive(),
      ports: [...this.ports],
      devices,
      clockRunning: this.clock.isRunning(),
      message:
        this.message ??
        (this.backend ? null : tx('MIDI dal PC non disponibile: {err}', { err: this.loadError ?? tk('componente MIDI mancante') })),
    };
  }

  /** Tell the apps, only when something they show changed */
  public emitStatus(force = false): void {
    const s = this.getStatus();
    const sig = JSON.stringify(s);
    if (!force && sig === this.lastStatus) return;
    this.lastStatus = sig;
    this.emit('status', s);
  }

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.clock.stop();
      for (const p of this.open.values()) p.close();
      this.open.clear(); // free the ports for other programs / the browser
    }
    if (this.deps.settingsFile) {
      try {
        fs.writeFileSync(this.deps.settingsFile, JSON.stringify({ serverMidi: on }, null, 2), 'utf8');
      } catch {
        // kept for this session anyway
      }
    }
    if (on) this.refresh();
    else this.emitStatus();
  }

  /** List the outputs again; ports that disappeared are closed (they reopen when back) */
  public refresh(): void {
    if (!this.backend) {
      this.emitStatus();
      return;
    }
    try {
      this.ports = this.backend.listOutputs();
    } catch (e) {
      this.ports = [];
      this.message = tx('MIDI dal PC non disponibile: {err}', { err: (e as Error).message });
    }
    for (const [name, p] of this.open)
      if (!this.ports.includes(name)) {
        p.close();
        this.open.delete(name);
      }
    for (const name of this.openFailed) if (!this.ports.includes(name)) this.openFailed.delete(name);
    // Open the ports of the configured devices now, so the status says the truth before a song
    if (this.isActive()) for (const d of this.deps.getDevices()) this.portFor(d, false);
    this.emitStatus();
  }

  /** @param retry try again a port that failed before (a song is being sent) */
  private portFor(dev: MidiDeviceProfile, retry = true): MidiOutPort | null {
    const i = matchPort(this.ports, dev.outputName ?? '');
    if (i < 0 || !this.backend) return null;
    const name = this.ports[i];
    let p = this.open.get(name);
    if (!p) {
      if (!retry && this.openFailed.has(name)) return null;
      try {
        p = this.backend.open(i, name);
        this.open.set(name, p);
        this.openFailed.delete(name);
      } catch (e) {
        this.openFailed.add(name);
        this.message = tx('Porta MIDI “{port}” non apribile: {err}', { port: name, err: (e as Error).message });
        return null;
      }
    }
    return p;
  }

  private sendTo(name: string, p: MidiOutPort, bytes: number[]): boolean {
    try {
      p.send(bytes);
      return true;
    } catch (e) {
      // Unplugged while open: close it, the next send reopens it
      p.close();
      this.open.delete(name);
      this.message = tx('Invio MIDI su “{port}” non riuscito: {err}', { port: name, err: (e as Error).message });
      return false;
    }
  }

  /**
   * A song became active: send its cues (Bank Select + Program Change, Helix snapshot).
   * Devices with no matching PC output are left to the browsers (see status.devices).
   * Returns how many messages were sent.
   */
  public songActivated(song: Song): number {
    if (!this.isActive() || !song.midiCues?.length) return 0;
    this.refresh();
    this.message = null;
    let sent = 0;
    const devices = this.deps.getDevices();
    for (const cue of song.midiCues) {
      const dev = devices.find((d) => d.id === cue.deviceId);
      if (!dev) continue;
      const p = this.portFor(dev);
      if (!p) continue;
      const name = this.ports[matchPort(this.ports, dev.outputName)];
      for (const m of cueMessages(dev, cue)) if (this.sendTo(name, p, m)) sent++;
    }
    this.emitStatus();
    return sent;
  }

  /** Backing track transport: Start / position of every played frame / Stop */
  public onTransport(e: TransportEvent): void {
    if (e.kind === 'frame') {
      this.clock.position(e.frames / OUTPUT_RATE);
      return;
    }
    if (e.kind === 'stop') {
      this.clock.stop();
      this.clockTargets = [];
      this.emitStatus();
      return;
    }
    this.clock.stop();
    this.clockTargets = [];
    const song = this.deps.getSong(e.songId);
    if (this.isActive() && song?.midiClock) {
      const targets = new Set<string>();
      for (const d of this.deps.getDevices()) {
        if (!d.sendClock) continue;
        if (this.portFor(d)) targets.add(this.ports[matchPort(this.ports, d.outputName)]);
      }
      this.clockTargets = [...targets];
      if (this.clockTargets.length) this.clock.start(song.bpm, e.frames / OUTPUT_RATE, (e.fromFrames ?? 0) / OUTPUT_RATE);
    }
    this.emitStatus();
  }

  private sendClockBytes(bytes: number[]): void {
    for (const name of this.clockTargets) {
      const p = this.open.get(name);
      if (p) this.sendTo(name, p, bytes);
    }
  }
}
