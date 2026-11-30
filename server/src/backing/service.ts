import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import type { BackingState, ShowState, Song } from '@aura18/shared';
import { BackingPlayer, type AudioSink, type VoiceClips } from './player.js';
import type { SpeechEngine } from './tts.js';
import { scanBackingDir, type BackingScan, type SongStems } from './library.js';

/** Mixer channels of the user's live setup: click + cue on 5 (in-ears only), backing on 6 */
export const CLICK_CHANNEL = 5;
export const BASE_CHANNEL = 6;

export interface BackingDeps {
  dir: string;
  getShow(): ShowState;
  /** Make a song the active one (same effects as tapping it in the setlist) */
  activateSong(songId: string): Song | null;
  /** Mixer facts for the safety checks */
  mixer: {
    isLive(): boolean;
    usbReturn(channel: number): boolean | null;
    /** 1 = the channel also goes to the main LR (PA); null = unknown */
    mainLr(channel: number): Promise<number | null>;
  };
  /** Created lazily: the native audio component may be missing on some computers */
  createSink(): Promise<AudioSink | null>;
  /** Voice for the spoken announcements (none: announcements are skipped) */
  speech?: SpeechEngine | null;
}

/**
 * Backing tracks: the folder exported from Reaper, the player, the checks before Play and
 * the commands from the stage. Emits 'state' (BackingState) for the apps.
 */
export class BackingService extends EventEmitter {
  private player: BackingPlayer | null = null;
  private scan: BackingScan = { bySong: new Map(), unmatched: [] };
  private warnings: string[] = [];
  private ticker: NodeJS.Timeout | null = null;
  private watcher: fs.FSWatcher | null = null;
  private rescanTimer: NodeJS.Timeout | null = null;

  constructor(private readonly deps: BackingDeps) {
    super();
  }

  public async init(): Promise<void> {
    try {
      fs.mkdirSync(this.deps.dir, { recursive: true });
    } catch {
      // folder on a missing drive: the scan reports nothing
    }
    const sink = await this.deps.createSink().catch(() => null);
    if (sink) {
      this.player = new BackingPlayer(sink);
      this.player.on('state', () => this.onPlayerState());
      this.player.on('ended', (songId: string) => this.onEnded(songId));
    }
    this.rescan();
    try {
      // New or re-exported files are picked up by themselves
      this.watcher = fs.watch(this.deps.dir, () => {
        if (this.rescanTimer) clearTimeout(this.rescanTimer);
        this.rescanTimer = setTimeout(() => this.rescan(), 600);
      });
    } catch {
      // watching not possible: "Aggiorna" in the app still works
    }
  }

  public dispose(): void {
    this.watcher?.close();
    if (this.ticker) clearInterval(this.ticker);
    this.player?.stop();
  }

  public rescan(): void {
    this.scan = scanBackingDir(this.deps.dir, this.deps.getShow().songs);
    this.emitState();
  }

  public stemsFor(songId: string): SongStems {
    return this.scan.bySong.get(songId) ?? {};
  }

  public getState(): BackingState {
    const p = this.player?.getState();
    const library: BackingState['library'] = {};
    for (const [id, s] of this.scan.bySong) library[id] = { base: !!s.base, click: !!s.click, cue: !!s.cue };
    return {
      supported: this.player !== null,
      outputAvailable: this.player?.isOutputAvailable() ?? false,
      status: p?.status ?? 'idle',
      songId: p?.songId ?? null,
      durationSec: p?.durationSec ?? 0,
      positionSec: p?.positionSec ?? 0,
      measuredAt: Date.now(),
      message: p?.message ?? (this.player ? null : 'Il lettore delle basi non è disponibile su questo computer.'),
      warnings: this.warnings,
      library,
      unmatched: this.scan.unmatched,
      folder: this.deps.dir,
    };
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private onPlayerState(): void {
    const playing = this.player?.getState().status === 'playing';
    if (playing && !this.ticker) this.ticker = setInterval(() => this.emitState(), 250);
    if (!playing && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    this.emitState();
  }

  /** Safety checks before Play: `blocking` stops the start unless the user forces it */
  public async check(): Promise<{ blocking: string[]; info: string[] }> {
    const blocking: string[] = [];
    const info: string[] = [];
    if (!this.player) blocking.push('Il lettore delle basi non è disponibile su questo computer.');
    else if (!this.player.isOutputAvailable())
      blocking.push('La scheda audio del mixer non è disponibile: controlla il cavo USB e il driver Behringer.');
    if (!this.deps.mixer.isLive()) {
      info.push('AURA non è collegata al mixer: non posso controllare i canali 5 e 6.');
      return { blocking, info };
    }
    for (const [ch, what] of [
      [CLICK_CHANNEL, 'click e cue'],
      [BASE_CHANNEL, 'base'],
    ] as const) {
      if (this.deps.mixer.usbReturn(ch) === false)
        blocking.push(`Il canale ${ch} (${what}) non prende il segnale da USB: le basi non si sentirebbero.`);
    }
    if ((await this.deps.mixer.mainLr(CLICK_CHANNEL)) === 1)
      blocking.push(`Il canale ${CLICK_CHANNEL} (click e cue) va anche all'impianto: il pubblico sentirebbe il click.`);
    return { blocking, info };
  }

  /** The song's announcements as audio; problems become a warning, never a stop */
  private async voiceFor(songId: string): Promise<{ voice?: VoiceClips; problem?: string }> {
    const song = this.deps.getShow().songs.find((s) => s.id === songId);
    const list = song?.announcements ?? [];
    if (!list.length) return {};
    if (!this.deps.speech) return { problem: 'Annunci non disponibili: su questo computer manca la voce.' };
    try {
      const clips = [];
      for (const a of list) clips.push({ atSec: a.timeSec, samples: await this.deps.speech.render(a.text) });
      return { voice: { key: JSON.stringify(list.map((a) => [a.timeSec, a.text])), clips } };
    } catch (e) {
      return { problem: `Annunci non disponibili: ${(e as Error).message}.` };
    }
  }

  /** Get the song ready (and the next one) so Play starts at once */
  public prepare(songId: string | null): void {
    void this.prepareAsync(songId);
  }

  private async prepareAsync(songId: string | null): Promise<void> {
    // A new song on stage: old warnings no longer apply
    if (this.warnings.length && this.player?.getState().status !== 'playing') {
      this.warnings = [];
      this.emitState();
    }
    if (!this.player || !songId) return;
    const stems = this.stemsFor(songId);
    if (!(stems.base || stems.click || stems.cue)) return;
    const { voice } = await this.voiceFor(songId);
    this.player.prepare(songId, stems, voice);
  }

  public async play(songId?: string, force = false): Promise<void> {
    if (!this.player) {
      this.warnings = ['Il lettore delle basi non è disponibile su questo computer.'];
      this.emitState();
      return;
    }
    const show = this.deps.getShow();
    const id = songId ?? show.activeSongId;
    if (!id) {
      this.warnings = ['Nessun brano attivo: scegline uno dalla scaletta.'];
      this.emitState();
      return;
    }
    const stems = this.stemsFor(id);
    if (!stems.base && !stems.click && !stems.cue) {
      const title = show.songs.find((s) => s.id === id)?.title ?? id;
      this.warnings = [`Per “${title}” non ci sono basi nella cartella.`];
      this.emitState();
      return;
    }
    const [{ blocking, info }, { voice, problem }] = await Promise.all([this.check(), this.voiceFor(id)]);
    this.warnings = [...blocking, ...info, ...(problem ? [problem] : [])];
    if (blocking.length && !force) {
      this.emitState();
      return;
    }
    if (id !== show.activeSongId) this.deps.activateSong(id);
    this.player.play(id, stems, voice);
    this.preloadNext(id);
  }

  public stop(): void {
    this.player?.stop();
  }

  private nextInSetlist(songId: string): Song | null {
    const show = this.deps.getShow();
    const sl = show.setlists.find((s) => s.id === show.activeSetlistId);
    const i = sl ? sl.songIds.indexOf(songId) : -1;
    const nextId = i >= 0 ? sl!.songIds[i + 1] : undefined;
    return nextId ? (show.songs.find((s) => s.id === nextId) ?? null) : null;
  }

  private preloadNext(songId: string): void {
    const next = this.nextInSetlist(songId);
    if (next) this.prepare(next.id);
  }

  private onEnded(songId: string): void {
    const song = this.deps.getShow().songs.find((s) => s.id === songId);
    const next = this.nextInSetlist(songId);
    if (song?.continueToNext && next) {
      // Medley: go on without stopping on warnings already accepted for this show
      void this.play(next.id, true);
    } else if (next) {
      // Usual case: stop and get the next song ready
      this.deps.activateSong(next.id);
    }
  }
}
