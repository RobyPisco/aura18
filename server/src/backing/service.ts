import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { nextSongText, tk, tx, type BackingResumeOffer, type BackingState, type Lang, type ShowState, type Song, type Txt } from '@aura18/shared';

export { nextSongText, spokenKey } from '@aura18/shared';
import { BackingPlayer, type AudioSink } from './player.js';
export type { TransportEvent } from './player.js';
import type { Mixdown } from './mixdown.js';
import type { SpeechEngine } from './tts.js';
import { scanBackingDir, stemDurationSec, type BackingScan, type SongStems } from './library.js';

/** Mixer channels of the user's live setup: click + cue on 5 (in-ears only), backing on 6 */
export const CLICK_CHANNEL = 5;
export const BASE_CHANNEL = 6;

export interface BackingDeps {
  dir: string;
  getShow(): ShowState;
  /**
   * Make a song the active one (same effects as tapping it in the setlist). `setlistId`: also
   * switch to that setlist (a cued song from another setlist)
   */
  activateSong(songId: string, setlistId?: string): Song | null;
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
  /** Song of a Play being started (checks, decoding): a second Play for it is a duplicate */
  private starting: string | null = null;
  /** Bumped by every Play and Stop: a Play still in its checks when Stop comes never starts */
  private playGen = 0;
  /** Problems of the computer itself (e.g. the crash journal cannot be written): until fixed */
  private systemWarnings = new Map<string, Txt>();
  /**
   * Song chosen (held) while another one plays: it comes next instead of the setlist's next one.
   * Nothing of it is recalled until it becomes the active song (end of the song, Stop, medley).
   */
  private cued: { songId: string; setlistId: string | null } | null = null;
  /** Stem lengths read from the file headers, by path (size + mtime: re-read when re-exported) */
  private durations = new Map<string, { stamp: string; sec: number | null }>();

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
      this.player.on('advanced', (from: string | null, to: string) => this.onAdvanced(from, to));
      // Medleys go on in the same stream, with no gap (the next song is decoded in advance)
      this.player.setFollowOn((songId) => this.medleyNext(songId));
      // The song playing and the one coming next are never dropped from the decoded songs
      this.player.setPinned(() => this.pinnedSongs());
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
    for (const [id, s] of this.scan.bySong) {
      const durationSec = this.songDuration(s);
      library[id] = { base: !!s.base, click: !!s.click, cue: !!s.cue, ...(durationSec ? { durationSec } : {}) };
    }
    return {
      supported: this.player !== null,
      outputAvailable: this.player?.isOutputAvailable() ?? false,
      status: p?.status ?? 'idle',
      songId: p?.songId ?? null,
      durationSec: p?.durationSec ?? 0,
      positionSec: p?.positionSec ?? 0,
      measuredAt: Date.now(),
      message: p?.message ?? (this.player ? null : tk('Il lettore delle basi non è disponibile su questo computer.')),
      warnings: this.systemWarnings.size ? [...this.warnings, ...this.systemWarnings.values()] : this.warnings,
      library,
      unmatched: this.scan.unmatched,
      folder: this.deps.dir,
      lastAnnouncement: this.lastAnnouncement,
      announceNext: this.announceNext,
      announceLang: this.announceLang,
      resume: this.resumeOffer,
      startingSongId: this.starting,
      cuedNextSongId: this.cued?.songId ?? null,
      cuedNextSetlistId: this.cued?.setlistId ?? null,
    };
  }

  /** Length of a song's longest stem (header only, cached per file version); 0 = unknown */
  private songDuration(s: SongStems): number {
    let best = 0;
    for (const f of [s.base, s.click, s.cue]) {
      if (!f) continue;
      let stamp = '?';
      try {
        const st = fs.statSync(f);
        stamp = `${st.size}:${st.mtimeMs}`;
      } catch {
        continue;
      }
      let d = this.durations.get(f);
      if (!d || d.stamp !== stamp) {
        d = { stamp, sec: stemDurationSec(f) };
        this.durations.set(f, d);
      }
      if (d.sec && d.sec > best) best = d.sec;
    }
    return Math.round(best * 10) / 10;
  }

  // ---------------------------------------------------------------- next song

  /** The song that comes after `songId`: the cued one, else the setlist's next one */
  private upcoming(songId: string | null): Song | null {
    const show = this.deps.getShow();
    if (this.cued) {
      const cuedSong = show.songs.find((s) => s.id === this.cued!.songId);
      if (cuedSong && cuedSong.id !== songId) return cuedSong;
    }
    return songId ? this.nextInSetlist(songId) : null;
  }

  /** Decoded songs that must stay in memory: the one playing and the one coming next */
  private pinnedSongs(): string[] {
    const st = this.player?.getState();
    const current = st?.songId ?? null;
    const ids = new Set<string>();
    if (current) ids.add(current);
    if (this.starting) ids.add(this.starting);
    for (const id of [current, this.starting]) {
      const n = id ? this.upcoming(id) : null;
      if (n) ids.add(n.id);
    }
    return [...ids];
  }

  public getCuedNext(): { songId: string; setlistId: string | null } | null {
    return this.cued;
  }

  /**
   * Queue `songId` as the next song (while a song plays or is starting). No scene, Program
   * Change or tempo now: those come when it becomes the active song. null = cancel.
   * Returns false when the song does not exist.
   */
  public cueNext(songId: string | null, setlistId: string | null = null): boolean {
    if (songId === null) {
      if (this.cued) {
        this.cued = null;
        this.emitState();
        // Back to the setlist order: the setlist's next song is the one to have decoded
        const cur = this.player?.getState().songId ?? null;
        if (cur && this.player?.getState().status === 'playing') this.preloadNext(cur);
      }
      return true;
    }
    const show = this.deps.getShow();
    if (!show.songs.some((s) => s.id === songId)) return false;
    this.cued = { songId, setlistId: setlistId && setlistId !== show.activeSetlistId ? setlistId : null };
    this.emitState();
    // Decoded while the current song plays (never during a Play being started: a prepare then
    // would cancel that Play; the start itself preloads the upcoming song)
    if (this.player?.getState().status === 'playing') this.prepare(songId);
    return true;
  }

  /** Make `songId` active; when it is the cued song, with its setlist, and the cue is used up */
  private activate(songId: string): void {
    const cue = this.cued;
    if (cue && cue.songId === songId) {
      this.cued = null;
      this.deps.activateSong(songId, cue.setlistId ?? undefined);
      this.emitState();
      return;
    }
    this.deps.activateSong(songId);
  }

  /** Tell the band in the in-ears what comes next (after a short pause) */
  private scheduleAnnouncement(next: Song): void {
    if (!this.announceNext) return;
    this.cancelPendingAnnouncement();
    this.announceTimer = setTimeout(() => {
      this.announceTimer = null;
      void this.announce(nextSongText(next, this.announceLang));
    }, this.deps.announceDelayMs ?? 1200);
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

  /**
   * A problem of the computer (not of a song) shown with the warnings until it is cleared.
   * The state is sent only when it changes, so a failure repeated every second is shown once.
   */
  public setSystemWarning(key: string, warning: Txt | null): void {
    const had = this.systemWarnings.get(key);
    if (warning) {
      if (had && JSON.stringify(had) === JSON.stringify(warning)) return;
      this.systemWarnings.set(key, warning);
    } else {
      if (!had) return;
      this.systemWarnings.delete(key);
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

  /**
   * Play pressed on a device. While a song plays it is ignored (a second tablet pressing Play
   * must not restart the song from 0) unless `restart`. While a crash resume is waiting, Play on
   * that same song resumes it from the resume point. Returns the answer for the device.
   */
  public playCommand(cmd: { songId?: string; force?: boolean; restart?: boolean }): { ok: boolean; reason?: 'already_playing' } {
    const id = cmd.songId ?? this.deps.getShow().activeSongId ?? undefined;
    const force = cmd.force === true;
    if (cmd.restart !== true) {
      if (this.player?.getState().status === 'playing') return { ok: false, reason: 'already_playing' };
      if (id && this.starting === id) return { ok: false, reason: 'already_playing' };
      if (this.resumeOffer && id === this.resumeOffer.songId) {
        void this.resume(force);
        return { ok: true };
      }
    }
    void this.play(id, force);
    return { ok: true };
  }

  public async play(songId?: string, force = false, fromSec = 0, opts: { skipCheck?: boolean } = {}): Promise<void> {
    const id = songId ?? this.deps.getShow().activeSongId ?? undefined;
    // From now until the song plays (or fails) the show is locked: a tap on another song in
    // this window would start a prepare that cancels this Play
    const gen = ++this.playGen;
    this.starting = id ?? null;
    this.emitState();
    try {
      await this.playNow(id, force, fromSec, opts, gen);
    } finally {
      if (this.playGen === gen && this.starting !== null) {
        this.starting = null;
        this.emitState();
      }
    }
  }

  private async playNow(songId: string | undefined, force: boolean, fromSec: number, opts: { skipCheck?: boolean }, gen: number): Promise<void> {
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
    // Medley step: the checks were done (and accepted) when the medley started; no mixer round
    // trip here, a lost UDP packet would mean up to 800 ms of silence between the songs
    if (!opts.skipCheck) {
      const { blocking, info } = await this.check();
      this.warnings = [...blocking, ...info];
      if (blocking.length && !force) {
        this.emitState();
        return;
      }
    }
    // Stop (or another Play) came while the mixer was being checked: this Play is over
    if (gen !== this.playGen) return;
    // Play wins over an announcement not said yet
    this.cancelPendingAnnouncement();
    if (this.cued?.songId === id && id === show.activeSongId) {
      this.cued = null; // the cued song is the one starting: used up
    } else if (id !== show.activeSongId) this.activate(id);
    await this.player.play(id, stems, fromSec);
    this.preloadNext(id);
  }

  /**
   * Stop: the song and any voice, at once. A song cued while it played becomes the active one
   * now (with its automations) and is announced.
   */
  public stop(): void {
    this.cancelPendingAnnouncement();
    const wasLocked = this.player?.getState().status === 'playing' || this.starting !== null;
    this.playGen++;
    if (this.starting !== null) {
      this.starting = null;
      this.emitState();
    }
    this.player?.stop();
    if (wasLocked && this.cued) {
      const show = this.deps.getShow();
      const next = show.songs.find((s) => s.id === this.cued!.songId);
      if (!next) {
        this.cued = null;
        this.emitState();
        return;
      }
      try {
        this.activate(next.id);
      } catch {
        // automations failing never block Stop
      }
      this.scheduleAnnouncement(next);
    }
  }

  private nextInSetlist(songId: string): Song | null {
    const show = this.deps.getShow();
    const sl = show.setlists.find((s) => s.id === show.activeSetlistId);
    const i = sl ? sl.songIds.indexOf(songId) : -1;
    const nextId = i >= 0 ? sl!.songIds[i + 1] : undefined;
    return nextId ? (show.songs.find((s) => s.id === nextId) ?? null) : null;
  }

  private preloadNext(songId: string): void {
    const next = this.upcoming(songId);
    if (next) this.prepare(next.id);
  }

  /** The song that follows `songId` with no stop (medley: the cued one first) and has backing tracks, or null */
  private medleyNext(songId: string): { songId: string; stems: SongStems } | null {
    const song = this.deps.getShow().songs.find((s) => s.id === songId);
    if (!song?.continueToNext) return null;
    const next = this.upcoming(songId);
    if (!next) return null;
    const stems = this.stemsFor(next.id);
    return stems.base || stems.click || stems.cue ? { songId: next.id, stems } : null;
  }

  /** A medley went on into its next song in the same stream: it is now the active song */
  private onAdvanced(_from: string | null, to: string): void {
    this.cancelPendingAnnouncement();
    try {
      if (this.deps.getShow().activeSongId !== to) this.activate(to);
      else if (this.cued?.songId === to) {
        this.cued = null;
        this.emitState();
      }
    } catch {
      // the music goes on whatever happens to the automations
    }
    this.preloadNext(to);
  }

  private onEnded(songId: string): void {
    const song = this.deps.getShow().songs.find((s) => s.id === songId);
    // The song cued during this one, else the setlist's next one
    const next = this.upcoming(songId);
    if (song?.continueToNext && next) {
      // Medley whose next song was not decoded in time: start it now, without the checks
      // (accepted for this show) and without waiting for the mixer
      void this.play(next.id, true, 0, { skipCheck: true });
    } else if (next) {
      // Usual case: stop, get the next song ready and tell the band what comes next
      this.activate(next.id);
      this.scheduleAnnouncement(next);
    }
  }
}