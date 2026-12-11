import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { nextSongText, tk, tx, type BackingResumeOffer, type BackingState, type Lang, type ShowState, type Song, type Txt } from '@aura18/shared';

export { nextSongText, spokenKey } from '@aura18/shared';
import { BackingPlayer, type AudioSink } from './player.js';
export type { TransportEvent } from './player.js';
import type { Mixdown } from './mixdown.js';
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
  /** Voice for the in-ear announcements (none: announcements are skipped) */
  speech?: SpeechEngine | null;
  /** Where the backing settings are kept (none: not saved, e.g. in tests) */
  settingsFile?: string;
  /** How stems are read and mixed (production: a worker thread; default: in-process) */
  stemMixer?: (stems: SongStems) => Promise<Mixdown>;
  /** Pause between the end of a song and the announcement of the next one */
  announceDelayMs?: number;
}

/**
 * Backing tracks: the folder exported from Reaper, the player, the checks before Play and
 * the commands from the stage. Emits 'state' (BackingState) for the apps.
 */
export class BackingService extends EventEmitter {
  private player: BackingPlayer | null = null;
  private scan: BackingScan = { bySong: new Map(), unmatched: [] };
  private warnings: Txt[] = [];
  private ticker: NodeJS.Timeout | null = null;
  private watcher: fs.FSWatcher | null = null;
  private rescanTimer: NodeJS.Timeout | null = null;
  private lastAnnouncement: string | null = null;
  private announceNext = true;
  /** Language of the in-ear voice: one for the whole band */
  private announceLang: Lang = 'it';
  private announceTimer: NodeJS.Timeout | null = null;
  /** Song interrupted by a crash, ready to be resumed with a tap */
  private resumeOffer: BackingResumeOffer | null = null;

  constructor(private readonly deps: BackingDeps) {
    super();
  }

  public async init(): Promise<void> {
    try {
      if (this.deps.settingsFile && fs.existsSync(this.deps.settingsFile)) {
        const s = JSON.parse(fs.readFileSync(this.deps.settingsFile, 'utf8')) as { announceNext?: unknown; announceLang?: unknown };
        if (typeof s.announceNext === 'boolean') this.announceNext = s.announceNext;
        if (s.announceLang === 'it' || s.announceLang === 'en' || s.announceLang === 'es') this.announceLang = s.announceLang;
      }
    } catch {
      // damaged settings: defaults
    }
    try {
      fs.mkdirSync(this.deps.dir, { recursive: true });
    } catch {
      // folder on a missing drive: the scan reports nothing
    }
    const sink = await this.deps.createSink().catch(() => null);
    if (sink) {
      this.player = new BackingPlayer(sink, this.deps.stemMixer);
      this.player.on('state', () => this.onPlayerState());
      this.player.on('ended', (songId: string) => this.onEnded(songId));
      // MIDI Clock follows the played audio
      this.player.on('transport', (e) => this.emit('transport', e));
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
    if (this.announceTimer) clearTimeout(this.announceTimer);
    this.player?.stop();
  }

  public rescan(): void {
    this.scanNow();
    this.emitState();
  }

  /** Songs as seen by the last scan: files are matched by title, so a new/renamed song needs a new scan */
  private songsSig = '';

  private scanNow(): void {
    const songs = this.deps.getShow().songs;
    this.songsSig = songs.map((s) => `${s.id}\u0000${s.title}`).join('\u0001');
    this.scan = scanBackingDir(this.deps.dir, songs);
  }

  /** Re-match the folder when songs were added, renamed or removed (whatever the way) */
  private ensureFresh(): void {
    const sig = this.deps.getShow().songs.map((s) => `${s.id}\u0000${s.title}`).join('\u0001');
    if (sig !== this.songsSig) this.scanNow();
  }

  public stemsFor(songId: string): SongStems {
    this.ensureFresh();
    return this.scan.bySong.get(songId) ?? {};
  }

  public getState(): BackingState {
    this.ensureFresh();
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
      message: p?.message ?? (this.player ? null : tk('Il lettore delle basi non è disponibile su questo computer.')),
      warnings: this.warnings,
      library,
      unmatched: this.scan.unmatched,
      folder: this.deps.dir,
      lastAnnouncement: this.lastAnnouncement,
      announceNext: this.announceNext,
      announceLang: this.announceLang,
      resume: this.resumeOffer,
    };
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }

  private onPlayerState(): void {
    const playing = this.player?.getState().status === 'playing';
    // Any start (resume included) settles the crash: the resume point is no longer needed
    if (playing) this.resumeOffer = null;
    if (playing && !this.ticker) this.ticker = setInterval(() => this.emitState(), 250);
    if (!playing && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = null;
    }
    this.emitState();
  }

  /** Safety checks before Play: `blocking` stops the start unless the user forces it */
  public async check(): Promise<{ blocking: Txt[]; info: Txt[] }> {
    const blocking: Txt[] = [];
    const info: Txt[] = [];
    if (!this.player) blocking.push(tk('Il lettore delle basi non è disponibile su questo computer.'));
    else if (!this.player.isOutputAvailable())
      blocking.push(tk('La scheda audio del mixer non è disponibile: controlla il cavo USB e il driver Behringer.'));
    if (!this.deps.mixer.isLive()) {
      info.push(tk('AURA non è collegata al mixer: non posso controllare i canali 5 e 6.'));
      return { blocking, info };
    }
    for (const [ch, what] of [
      [CLICK_CHANNEL, tk('click e cue')],
      [BASE_CHANNEL, tk('base')],
    ] as const) {
      if (this.deps.mixer.usbReturn(ch) === false)
        blocking.push(tx('Il canale {ch} ({what}) non prende il segnale da USB: le basi non si sentirebbero.', { ch, what: tx(what) }));
    }
    if ((await this.deps.mixer.mainLr(CLICK_CHANNEL)) === 1)
      blocking.push(tx("Il canale {ch} (click e cue) va anche all'impianto: il pubblico sentirebbe il click.", { ch: CLICK_CHANNEL }));
    return { blocking, info };
  }

  /**
   * Say something in the in-ears (mixer channel 5 only). Problems become a warning: a missing
   * voice never stops the show.
   */
  public async announce(text: string): Promise<boolean> {
    const t = text.trim().slice(0, 200);
    if (!t) return false;
    this.lastAnnouncement = t;
    this.emitState();
    if (!this.player || !this.deps.speech) return false;
    try {
      const audio = await this.deps.speech.render(t, this.announceLang);
      return this.player.say(audio);
    } catch (e) {
      this.warnings = [tx('Annuncio non riuscito: {err}.', { err: tx((e as Error).message) })];
      this.emitState();
      return false;
    }
  }

  public repeatAnnouncement(): void {
    if (this.lastAnnouncement) void this.announce(this.lastAnnouncement);
  }

  public setAnnounceNext(on: boolean): void {
    this.setSettings({ announceNext: on });
  }

  public setSettings(s: { announceNext?: boolean; announceLang?: Lang }): void {
    if (typeof s.announceNext === 'boolean') this.announceNext = s.announceNext;
    if (s.announceLang === 'it' || s.announceLang === 'en' || s.announceLang === 'es') this.announceLang = s.announceLang;
    if (this.deps.settingsFile) {
      try {
        fs.writeFileSync(this.deps.settingsFile, JSON.stringify({ announceNext: this.announceNext, announceLang: this.announceLang }, null, 2), 'utf8');
      } catch {
        // kept for this session anyway
      }
    }
    this.emitState();
  }

  private cancelPendingAnnouncement(): void {
    if (this.announceTimer) clearTimeout(this.announceTimer);
    this.announceTimer = null;
  }

  /** Get the song ready (and the next one) so Play starts at once */
  public prepare(songId: string | null): void {
    // A new song on stage: old warnings no longer apply
    if (this.warnings.length && this.player?.getState().status !== 'playing') {
      this.warnings = [];
      this.emitState();
    }
    if (!this.player || !songId) return;
    const stems = this.stemsFor(songId);
    if (stems.base || stems.click || stems.cue) void this.player.prepare(songId, stems);
  }

  /** After a crash: offer to resume a song and get it ready at the resume point (null = forget) */
  public setResumeOffer(offer: BackingResumeOffer | null): void {
    this.resumeOffer = offer;
    if (offer && this.player) {
      const stems = this.stemsFor(offer.songId);
      if (stems.base || stems.click || stems.cue) void this.player.prepare(offer.songId, stems, offer.fromSec);
    }
    this.emitState();
  }

  public getResumeOffer(): BackingResumeOffer | null {
    return this.resumeOffer;
  }

  /** "Riprendi": play the interrupted song from its resume point */
  public async resume(force = false): Promise<void> {
    const o = this.resumeOffer;
    if (!o) return;
    await this.play(o.songId, force, o.fromSec);
  }

  public async play(songId?: string, force = false, fromSec = 0): Promise<void> {
    if (!this.player) {
      this.warnings = [tk('Il lettore delle basi non è disponibile su questo computer.')];
      this.emitState();
      return;
    }
    const show = this.deps.getShow();
    const id = songId ?? show.activeSongId;
    if (!id) {
      this.warnings = [tk('Nessun brano attivo: scegline uno dalla scaletta.')];
      this.emitState();
      return;
    }
    const stems = this.stemsFor(id);
    if (!stems.base && !stems.click && !stems.cue) {
      const title = show.songs.find((s) => s.id === id)?.title ?? id;
      this.warnings = [tx('Per “{title}” non ci sono basi nella cartella.', { title })];
      this.emitState();
      return;
    }
    const { blocking, info } = await this.check();
    this.warnings = [...blocking, ...info];
    if (blocking.length && !force) {
      this.emitState();
      return;
    }
    // Play wins over an announcement not said yet
    this.cancelPendingAnnouncement();
    if (id !== show.activeSongId) this.deps.activateSong(id);
    await this.player.play(id, stems, fromSec);
    this.preloadNext(id);
  }

  /** Stop: the song and any voice, at once */
  public stop(): void {
    this.cancelPendingAnnouncement();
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
      // Usual case: stop, get the next song ready and tell the band what comes next
      this.deps.activateSong(next.id);
      if (this.announceNext) {
        this.cancelPendingAnnouncement();
        this.announceTimer = setTimeout(() => {
          this.announceTimer = null;
          void this.announce(nextSongText(next, this.announceLang));
        }, this.deps.announceDelayMs ?? 1200);
      }
    }
  }
}