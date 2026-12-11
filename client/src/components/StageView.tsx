import React, { useEffect, useState } from 'react';
import {
  convertUltimateGuitarToChordPro,
  nextSongText,
  type SamplerBank,
  type ShowState,
  type SnapshotSummary,
  type Song,
  type StageLiveSync,
  type Lang,
  tr,
} from '@aura18/shared';
import {
  ListMusic,
  BookOpen,
  Timer,
  ScrollText,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Printer,
  Upload,
  Sparkles,
  Check,
  Radio,
  MessageSquareWarning,
  Send,
  Zap,
  Wand2,
  Lock,
  LockOpen,
  WifiOff,
} from 'lucide-react';
import type { LinkStatus } from '../hooks/useMixerStore';
import { MetronomeTimerPanel } from './MetronomeTimerPanel';
import { MusicStandView } from './MusicStandView';
import { SetlistPanel, formatDuration } from './SetlistPanel';
import { BackingBar, type BackingView } from './BackingBar';
import { ResumeBanner, type ResumeAction } from './ResumeBanner';
import { TeleprompterView } from './TeleprompterView';

type StageSubTab = 'setlist' | 'stand' | 'prompter' | 'metronome';

const QUICK_STAGE_CUES: Array<{ label: string; color: 'amber' | 'cyan' | 'emerald' | 'rose' }> = [
  { label: tr("RITORNELLO ×2!"), color: 'amber' },
  { label: 'ULTIMO GIRO & FINE', color: 'rose' },
  { label: tr("ALLUNGA ASSOLO!"), color: 'cyan' },
  { label: tr("TAGLIA STROFA → RIT."), color: 'amber' },
  { label: tr("PIANO / DINAMICA GIÙ"), color: 'emerald' },
  { label: tr("PRONTI PER IL BIS!"), color: 'cyan' },
];

interface StageViewProps {
  show: ShowState;
  /** Backing tracks (null until the server answers) */
  backing?: BackingView | null;
  canControlBacking?: boolean;
  onBackingPlay?: (songId?: string, force?: boolean, restart?: boolean) => void;
  onBackingStop?: () => void;
  onBackingRescan?: () => void;
  /** After a crash: resume the interrupted song / forget it */
  onBackingResume?: (action: ResumeAction) => void;
  isLocalhost?: boolean;
  stageSync?: StageLiveSync | null;
  onSendStageSync?: (patch: Partial<StageLiveSync>) => void;
  onSendStageCue?: (text: string, color?: 'amber' | 'cyan' | 'emerald' | 'rose', speak?: boolean) => void;
  onBackingRepeat?: () => void;
  onBackingSettings?: (s: { announceNext?: boolean; announceLang?: Lang }) => void;
  onRefreshShow: (next: ShowState) => void;
  /** Link to AURA (offline banner, transport disabled) */
  link?: LinkStatus;
}

/** The link must stay down this long before the stage shows OFFLINE (a Wi-Fi blip shows nothing) */
const OFFLINE_AFTER_MS = 1500;

export const StageView: React.FC<StageViewProps> = ({
  show,
  backing = null,
  canControlBacking = false,
  onBackingPlay,
  onBackingStop,
  onBackingRescan,
  onBackingResume,
  onBackingRepeat,
  onBackingSettings,
  isLocalhost = false,
  stageSync = null,
  onSendStageSync,
  onSendStageCue,
  onRefreshShow,
  link,
}) => {
  const [subTab, setSubTab] = useState<StageSubTab>(() => {
    const v = new URLSearchParams(window.location.search).get('view');
    if (v === 'prompter') return 'prompter';
    if (v === 'setlist') return 'setlist';
    return 'stand';
  });
  const [search, setSearch] = useState('');
  const [editingSong, setEditingSong] = useState<Partial<Song> | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [samplerBanks, setSamplerBanks] = useState<SamplerBank[]>([]);
  const [autoNotice, setAutoNotice] = useState<string | null>(null);
  const [isLeader, setIsLeader] = useState<boolean>(isLocalhost);
  const [followLeader, setFollowLeader] = useState<boolean>(!isLocalhost);
  const [bpmFlash, setBpmFlash] = useState<boolean>(false);
  const [cueMenuOpen, setCueMenuOpen] = useState<boolean>(false);
  /** "Avviso Band" also spoken in the in-ears (remembered on this device) */
  const [cueSpeak, setCueSpeakState] = useState<boolean>(() => localStorage.getItem('aura18.cueSpeak') !== '0');
  const setCueSpeak = (v: boolean) => {
    setCueSpeakState(v);
    localStorage.setItem('aura18.cueSpeak', v ? '1' : '0');
  };
  const [customCueText, setCustomCueText] = useState<string>('');
  /** PDF chosen for a song not saved yet: uploaded right after the first save */
  const [pendingPdf, setPendingPdf] = useState<File | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);
  /** Performance mode chosen by hand (remembered on this device); also on by itself while the backing plays */
  const [manualLock, setManualLockState] = useState<boolean>(() => localStorage.getItem('aura18.performanceMode') === '1');
  const setManualLock = (v: boolean) => {
    setManualLockState(v);
    localStorage.setItem('aura18.performanceMode', v ? '1' : '0');
  };
  const [lockNotice, setLockNotice] = useState<{ text: string; tone: 'info' | 'warn' } | null>(null);
  const lockNoticeTimer = React.useRef<number | null>(null);
  const flashLockNotice = (text: string, tone: 'info' | 'warn' = 'info', ms = 3200) => {
    setLockNotice({ text, tone });
    if (lockNoticeTimer.current) window.clearTimeout(lockNoticeTimer.current);
    lockNoticeTimer.current = window.setTimeout(() => setLockNotice(null), ms);
  };
  useEffect(() => () => {
    if (lockNoticeTimer.current) window.clearTimeout(lockNoticeTimer.current);
  }, []);

  // Offline: link down for more than a blip
  const [linkNow, setLinkNow] = useState(() => Date.now());
  const linkDown = Boolean(link && link.status !== 'online');
  useEffect(() => {
    if (!linkDown) return;
    setLinkNow(Date.now());
    const t = window.setInterval(() => setLinkNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [linkDown, link?.since]);
  const offline = Boolean(link && linkDown && linkNow - link.since >= OFFLINE_AFTER_MS);

  useEffect(() => {
    fetch('/api/snapshots')
      .then((r) => r.json())
      .then((d) => setSnapshots(d.snapshots ?? []))
      .catch(() => {});
    fetch('/api/sampler')
      .then((r) => r.json())
      .then((d) => setSamplerBanks(d.sampler?.banks ?? []))
      .catch(() => {});
  }, []);

  const activeSetlist =
    show.setlists.find((s) => s.id === show.activeSetlistId) ?? show.setlists[0] ?? null;
  const setlistSongs: Song[] = (activeSetlist?.songIds ?? [])
    .map((id) => show.songs.find((s) => s.id === id))
    .filter((s): s is Song => Boolean(s));

  const activeSong = show.songs.find((s) => s.id === show.activeSongId) ?? setlistSongs[0] ?? null;
  /** Real lengths of the backing files, when the server could read them */
  const stemDurations = React.useMemo(() => {
    const out: Record<string, number | undefined> = {};
    for (const [id, l] of Object.entries(backing?.library ?? {})) if (l.durationSec) out[id] = l.durationSec;
    return out;
  }, [backing?.library]);
  /** Lyrics and stand follow the backing tracks while they play the song on screen */
  const backingFollows = Boolean(backing && backing.status === 'playing' && backing.songId === activeSong?.id);
  const activeIdx = activeSong ? setlistSongs.findIndex((s) => s.id === activeSong.id) : -1;
  const prevSong = activeIdx > 0 ? setlistSongs[activeIdx - 1] : null;
  /** Song chosen (held) while another plays: it comes next instead of the setlist order */
  const cuedNext = backing?.cuedNextSongId ? (show.songs.find((s) => s.id === backing.cuedNextSongId) ?? null) : null;
  const nextSong = cuedNext && cuedNext.id !== activeSong?.id ? cuedNext : activeIdx >= 0 && activeIdx < setlistSongs.length - 1 ? setlistSongs[activeIdx + 1] : null;

  /**
   * Backing tracks playing, or Play pressed and still starting (checks, decoding): the show is
   * locked (a hold only queues the next song, no editing)
   */
  const showLocked = backing?.status === 'playing' || Boolean(backing?.startingSongId);
  /** Also no editing right after a crash, while the resume offer waits */
  const performanceMode = manualLock || showLocked || Boolean(backing?.resume);

  const cancelCue = async () => {
    try {
      const r = await fetch('/api/show/cue-next', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ songId: null }) });
      if (!r.ok) throw new Error(String(r.status));
      flashLockNotice(tr("Prossimo brano: di nuovo l'ordine della scaletta."));
    } catch {
      flashLockNotice(tr("AURA non raggiungibile: scelta non annullata."), 'warn');
    }
  };

  /**
   * held: the user held the control on purpose. Only then, while the backing plays, is the change
   * sent with confirm (the server refuses it otherwise with 409 show_locked).
   */
  const activateSong = async (song: Song, held = false) => {
    if (showLocked && song.id === activeSong?.id) return;
    if (showLocked && !held) {
      flashLockNotice(tr("Base in riproduzione: tieni premuto un brano per sceglierlo come prossimo."));
      return;
    }
    let r: Response;
    try {
      r = await fetch('/api/show/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeSetlistId: activeSetlist?.id ?? null, activeSongId: song.id, ...(held ? { confirm: true } : {}) }),
      });
    } catch {
      flashLockNotice(tr("AURA non raggiungibile: brano non cambiato."), 'warn');
      return;
    }
    const d = await r.json().catch(() => ({}));
    if (r.status === 409 || d.error === 'show_locked') {
      const playingTitle = show.songs.find((s) => s.id === d.playingSongId)?.title;
      flashLockNotice(
        held
          ? tr("AURA ha rifiutato il cambio: la base sta suonando. Fermala prima di cambiare brano.")
          : playingTitle
            ? tr("Brano non cambiato: sta suonando “{title}”. Tieni premuto per cambiare.", { title: playingTitle })
            : tr("Brano non cambiato: la base sta suonando. Tieni premuto per cambiare."),
        'warn',
        5000,
      );
      return;
    }
    if (!r.ok) {
      flashLockNotice(tr("Brano non cambiato."), 'warn');
      return;
    }
    if (d.show) onRefreshShow(d.show);
    if (d.cuedNextSongId) {
      // Queued: the song playing goes on, nothing of the chosen one was recalled yet
      const title = show.songs.find((s) => s.id === d.cuedNextSongId)?.title ?? song.title;
      flashLockNotice(tr("“{title}” sarà il prossimo brano (alla fine di questo o con Stop).", { title }), 'info', 4500);
      return;
    }
    const notes: string[] = [];
    if (song.snapshotId) notes.push('Snapshot XR18 caricato');
    if (song.syncDelayBpm) notes.push(`Delay sincronizzato a ${song.bpm} BPM`);
    if (notes.length) {
      setAutoNotice(`${song.title}: ${notes.join(' · ')}`);
      window.setTimeout(() => setAutoNotice(null), 2600);
    }
  };

  const saveSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSong) return;
    const r = await fetch('/api/show/songs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(editingSong),
    });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
    const savedId: string | undefined = d.song?.id ?? editingSong.id;
    if (pendingPdf && savedId) await uploadPdf(savedId, pendingPdf);
    setPendingPdf(null);
    setPdfMessage(null);
    setEditingSong(null);
  };

  /** Upload a song's PDF as a file (never embedded in the setlist again) */
  const uploadPdf = async (songId: string, file: File): Promise<boolean> => {
    setPdfMessage(tr("Caricamento del PDF…"));
    try {
      const r = await fetch(`/api/show/songs/${songId}/pdf`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setPdfMessage(d.error ? tr(d.error) : tr("Caricamento del PDF non riuscito."));
        return false;
      }
      if (d.show) onRefreshShow(d.show);
      if (d.song) setEditingSong((cur) => (cur && cur.id === songId ? { ...cur, pdfVersion: d.song.pdfVersion } : cur));
      setPdfMessage(tr("PDF caricato."));
      return true;
    } catch {
      setPdfMessage(tr("Server non raggiungibile: PDF non caricato."));
      return false;
    }
  };

  const removePdf = async (songId: string) => {
    const r = await fetch(`/api/show/songs/${songId}/pdf`, { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (d.show) onRefreshShow(d.show);
    setEditingSong((cur) => (cur && cur.id === songId ? { ...cur, pdfVersion: undefined } : cur));
    setPdfMessage(tr("PDF rimosso."));
  };

  const deleteSong = async (id: string) => {
    if (!window.confirm(tr("Eliminare questo brano dal repertorio?"))) return;
    const r = await fetch(`/api/show/songs/${id}`, { method: 'DELETE' });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
  };

  const updateSetlistSongs = async (nextIds: string[]) => {
    if (!activeSetlist) return;
    const r = await fetch('/api/show/setlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...activeSetlist, songIds: nextIds }),
    });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
  };

  const handlePdfUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingSong) return;
    if (editingSong.id) void uploadPdf(editingSong.id, file);
    else {
      setPendingPdf(file);
      setPdfMessage(tr("“{name}” verrà caricato quando salvi il brano.", { name: file.name }));
    }
  };

  const filteredSongs = show.songs.filter(
    (s) =>
      s.title.toLowerCase().includes(search.toLowerCase()) ||
      s.artist.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-stage-bg">
      {offline && (
        <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-red-600 text-white flex items-center gap-3" role="alert">
          <WifiOff className="w-7 h-7 shrink-0" />
          <div className="min-w-0">
            <div className="text-xl sm:text-2xl font-extrabold tracking-wide leading-none">{tr("OFFLINE")}</div>
            <div className="text-xs sm:text-sm font-semibold text-red-100">
              {tr("AURA non raggiungibile: Play e Stop disattivati, tempo fermo all’ultimo dato. La base continua sul PC.")}
            </div>
          </div>
        </div>
      )}
      <ResumeBanner backing={backing} canControl={canControlBacking} onAction={onBackingResume} offline={offline} />
      {lockNotice && (
        <div
          className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-5 py-3 rounded-2xl border shadow-2xl text-sm sm:text-base font-bold flex items-center gap-2 ${
            lockNotice.tone === 'warn' ? 'bg-amber-950/95 border-amber-400/70 text-amber-100' : 'bg-cyan-950/95 border-cyan-400/60 text-cyan-100'
          }`}
          role="status"
        >
          <Lock className="w-5 h-5 shrink-0" />
          {lockNotice.text}
        </div>
      )}
      {autoNotice && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-cyan-950/95 border border-cyan-400/60 text-cyan-200 text-xs font-semibold shadow-2xl flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          {autoNotice}
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="h-12 sm:h-14 shrink-0 px-2 sm:px-4 bg-stage-panel border-b border-stage-line flex items-center justify-between gap-1.5 sm:gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 sm:gap-1.5">
          {(
            [
              ['setlist', tr('Scaletta'), ListMusic],
              ['stand', tr('Leggio'), BookOpen],
              ['prompter', tr('Gobbo'), ScrollText],
              ['metronome', tr('Metro'), Timer],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              aria-pressed={subTab === id}
              className={`h-10 sm:h-11 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 border whitespace-nowrap cursor-pointer transition-all ${
                subTab === id
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/60'
                  : 'bg-stage-raised text-slate-300 border-stage-line hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Performance mode: hides editing on the stage screen (always on while the backing plays) */}
          <button
            type="button"
            onClick={() => setManualLock(!manualLock)}
            aria-pressed={performanceMode}
            className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 border whitespace-nowrap cursor-pointer transition-all ${
              performanceMode ? 'bg-rose-500/20 text-rose-100 border-rose-400/60' : 'bg-stage-raised text-slate-400 border-stage-line hover:text-white'
            }`}
            title={
              showLocked && !manualLock
                ? tr("Modalità concerto attiva da sola mentre suona la base")
                : tr("Modalità concerto: nasconde modifica, elimina e riordino della scaletta")
            }
          >
            {performanceMode ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{tr("Concerto")}</span>
          </button>
          {/* Leader / Follow Sync Toggle */}
          <button
            type="button"
            onClick={() => {
              if (isLeader) {
                setIsLeader(false);
                setFollowLeader(true);
              } else if (followLeader) {
                setFollowLeader(false);
              } else {
                setIsLeader(true);
                setFollowLeader(false);
              }
            }}
            className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 border whitespace-nowrap cursor-pointer transition-all ${
              isLeader
                ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                : followLeader
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                  : 'bg-stage-raised text-slate-400 border-stage-line'
            }`}
            title={tr("Cicla tra: Regia Leader (guida gli altri tablet), Segui Leader (sincronizzato) o Libero")}
          >
            <Radio className="w-3.5 h-3.5" />
            {isLeader ? tr("Regia Leader") : followLeader ? tr("Segui Leader") : tr("Sync Off")}
          </button>

          {/* Silent Visual BPM Flash Toggle */}
          <button
            type="button"
            onClick={() => {
              const next = !bpmFlash;
              setBpmFlash(next);
              if (isLeader && onSendStageSync) onSendStageSync({ bpmFlash: next });
            }}
            className={`h-10 px-2.5 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 border whitespace-nowrap cursor-pointer transition-all ${
              bpmFlash
                ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60 shadow-[0_0_10px_rgba(6,182,212,0.3)]'
                : 'bg-stage-raised text-slate-400 border-stage-line hover:text-white'
            }`}
            title={tr("Lampeggio visivo silenzioso del BPM sul leggio")}
          >
            <Zap className="w-3.5 h-3.5" />
            {tr("BPM Flash")}
          </button>

          {/* Silent Stage Cue Flash Message Launcher */}
          {onSendStageCue && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setCueMenuOpen((v) => !v)}
                className="h-10 px-2.5 sm:px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-rose-200 text-[11px] sm:text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                title={tr("Invia un avviso gigante silenzioso di 4 secondi a tutti gli schermi della band")}
              >
                <MessageSquareWarning className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">{tr("Avviso Band")}</span>
              </button>

              {cueMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCueMenuOpen(false)} />
                  <div className="absolute right-0 top-12 z-50 w-72 rounded-2xl bg-[#111728] border border-white/15 shadow-2xl p-3 flex flex-col gap-2">
                    <div className="text-xs font-bold text-white">{tr("Messaggio a tutti gli schermi della band")}</div>
                    <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={cueSpeak} onChange={(e) => setCueSpeak(e.target.checked)} className="w-4 h-4 accent-amber-400" />
                      {tr("Dillo anche in cuffia (canale 5)")}
                    </label>
                    <div className="grid grid-cols-1 gap-1.5">
                      {QUICK_STAGE_CUES.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() => {
                            onSendStageCue(c.label, c.color, cueSpeak);
                            setCueMenuOpen(false);
                          }}
                          className="px-3 py-1.5 rounded-xl bg-[#090d16] hover:bg-white/10 border border-white/10 text-left text-xs font-extrabold text-amber-200 cursor-pointer"
                        >
                          ⚡ {c.label}
                        </button>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!customCueText.trim()) return;
                        onSendStageCue(customCueText.trim().toUpperCase(), 'cyan', cueSpeak);
                        setCustomCueText('');
                        setCueMenuOpen(false);
                      }}
                      className="flex items-center gap-1.5 pt-1 border-t border-white/10"
                    >
                      <input
                        type="text"
                        value={customCueText}
                        onChange={(e) => setCustomCueText(e.target.value)}
                        placeholder={tr("Messaggio libero...")}
                        className="flex-1 h-8 px-2.5 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="h-8 px-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {backing && onBackingPlay && onBackingStop && onBackingRescan && (
        <BackingBar
          backing={backing}
          activeSong={activeSong}
          titleOf={(id) => show.songs.find((s) => s.id === id)?.title ?? ''}
          songOf={(id) => show.songs.find((s) => s.id === id)}
          nextSongOf={(id) => {
            const i = setlistSongs.findIndex((s) => s.id === id);
            return i >= 0 ? (setlistSongs[i + 1] ?? null) : null;
          }}
          canControl={canControlBacking}
          onPlay={onBackingPlay}
          onResume={onBackingResume}
          offline={offline}
          staleSince={link?.since ?? null}
          onStop={onBackingStop}
          onRescan={onBackingRescan}
          onRepeat={onBackingRepeat}
          onSettings={onBackingSettings}
          onCancelCue={cancelCue}
          compact={subTab === 'stand' || subTab === 'prompter'}
        />
      )}

      {/* Sub-tab views */}
      {subTab === 'stand' && activeSong && (
        <MusicStandView
          show={show}
          activeSetlist={activeSetlist}
          setlistSongs={setlistSongs}
          activeSong={activeSong}
          prevSong={prevSong}
          nextSong={nextSong}
          isLeader={isLeader}
          followLeader={followLeader}
          bpmFlash={bpmFlash || Boolean(followLeader && stageSync?.bpmFlash)}
          stageSync={stageSync}
          backing={backingFollows ? backing : null}
          songLocked={showLocked}
          onSendStageSync={onSendStageSync}
          onActivateSong={activateSong}
          onRefreshShow={onRefreshShow}
        />
      )}

      {subTab === 'prompter' && (
        <TeleprompterView
          activeSong={activeSong}
          isLeader={isLeader}
          followLeader={followLeader}
          followBacking={backingFollows}
          backing={backingFollows ? backing : null}
          stageSync={stageSync}
          onSendStageSync={onSendStageSync}
          onRefreshShow={onRefreshShow}
        />
      )}

      {subTab === 'metronome' && (
        <div className="flex-1 overflow-y-auto p-4">
          <MetronomeTimerPanel
            activeSong={activeSong}
            nextSong={nextSong}
            onSaveSongBpm={async (bpm) => {
              if (!activeSong) return;
              const r = await fetch('/api/show/songs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...activeSong, bpm }),
              });
              const d = await r.json();
              if (d.show) onRefreshShow(d.show);
            }}
          />
        </div>
      )}

      {subTab === 'setlist' && (
        <div className="flex-1 overflow-y-auto p-4 min-h-0">
          <div className={`${performanceMode ? 'max-w-3xl' : 'max-w-6xl'} mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4`}>
            <SetlistPanel
              show={show}
              activeSetlist={activeSetlist}
              setlistSongs={setlistSongs}
              activeSong={activeSong}
              onActivateSong={activateSong}
              onRefreshShow={onRefreshShow}
              locked={showLocked}
              onLockedTap={() => flashLockNotice(tr("Base in riproduzione: tieni premuto un brano per sceglierlo come prossimo."))}
              performanceMode={performanceMode}
              cuedNextId={cuedNext?.id ?? null}
              onCancelCue={cancelCue}
              stemDurations={stemDurations}
            />
            {performanceMode && (
              <p className="lg:col-span-12 text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                {showLocked && !manualLock
                  ? tr("Modalità concerto: modifiche nascoste mentre suona la base.")
                  : backing?.resume && !manualLock
                    ? tr("Modalità concerto: modifiche nascoste finché la ripresa del brano è in attesa.")
                    : tr("Modalità concerto: modifiche nascoste. Tocca “Concerto” in alto per sbloccare.")}
              </p>
            )}
            {/* Right: Repertoire & Song Editor */}
            {!performanceMode && (
            <div className="lg:col-span-6 console-panel rounded-2xl p-4 flex flex-col gap-3">
              {editingSong ? (
                <form onSubmit={saveSong} className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">
                      {editingSong.id ? tr("Modifica Brano") : tr("Nuovo Brano nel Repertorio")}
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSong(null);
                        setPendingPdf(null);
                        setPdfMessage(null);
                      }}
                      className="text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      {tr("Annulla")}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={editingSong.title ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, title: e.target.value })}
                      placeholder={tr("Titolo brano")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.artist ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, artist: e.target.value })}
                      placeholder={tr("Artista")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={editingSong.key ?? 'C'}
                      onChange={(e) => setEditingSong({ ...editingSong, key: e.target.value })}
                      placeholder={tr("Tonalità (es. Am)")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-white"
                    />
                    <input
                      type="number"
                      value={editingSong.bpm ?? 120}
                      onChange={(e) => setEditingSong({ ...editingSong, bpm: Number(e.target.value) })}
                      placeholder="BPM"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-white"
                    />
                    <input
                      value={editingSong.timeSig ?? '4/4'}
                      onChange={(e) => setEditingSong({ ...editingSong, timeSig: e.target.value })}
                      placeholder={tr("Metro (4/4)")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[11px] text-slate-400">
                    {tr("Durata (min:sec)")}
                    <input
                      key={editingSong.id ?? 'new'}
                      defaultValue={formatDuration(editingSong.durationSec ?? 210)}
                      onBlur={(e) => {
                        const m = /^(\d{1,2}):([0-5]\d)$/.exec(e.target.value.trim());
                        if (m) setEditingSong({ ...editingSong, durationSec: Number(m[1]) * 60 + Number(m[2]) });
                        else e.target.value = formatDuration(editingSong.durationSec ?? 210);
                      }}
                      placeholder="3:30"
                      inputMode="numeric"
                      className="h-9 w-20 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-white"
                    />
                    <span>{tr("serve al gobbo e al totale della scaletta")}</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                    <span>
                      {tr("Basi:")}{' '}
                      {(['base', 'click', 'cue'] as const).map((r) => {
                        const ok = editingSong.id ? backing?.library[editingSong.id]?.[r] : false;
                        return (
                          <span key={r} className={`ml-1 px-1.5 py-0.5 rounded ${ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/5 text-slate-500'}`}>
                            {ok ? '✓' : '–'} {r}
                          </span>
                        );
                      })}
                    </span>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(editingSong.continueToNext)}
                        onChange={(e) => setEditingSong({ ...editingSong, continueToNext: e.target.checked })}
                        className="w-4 h-4 accent-cyan-400"
                      />
                      {tr("Alla fine continua col brano successivo (medley)")}
                    </label>
                  </div>
                  <label className="flex flex-col gap-1 text-[11px] text-slate-400">
                    {tr("In cuffia prima di questo brano si dirà anche (facoltativo)")}
                    <input
                      value={editingSong.introAnnouncement ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, introAnnouncement: e.target.value })}
                      placeholder={tr("es. Finale allungato, chiudiamo sul cenno")}
                      maxLength={200}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <span className="text-slate-500">
                      {tr("La voce dirà: “")}{nextSongText({ title: editingSong.title || tr("Titolo"), key: editingSong.key ?? '', whoStarts: editingSong.whoStarts, introAnnouncement: editingSong.introAnnouncement } as Song)}”
                    </span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={editingSong.startNote ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, startNote: e.target.value })}
                      placeholder={tr("Nota iniziale (es. B3)")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.whoStarts ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, whoStarts: e.target.value })}
                      placeholder={tr("Chi inizia (es. Piano)")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.countIn ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, countIn: e.target.value })}
                      placeholder={tr("Conteggio (1-2-3-4)")}
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                  </div>
                  <input
                    value={editingSong.notes ?? ''}
                    onChange={(e) => setEditingSong({ ...editingSong, notes: e.target.value })}
                    placeholder={tr("Note di palco (es. Entra batteria al 2° ritornello...)")}
                    className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-[#080b12] p-2.5 rounded-xl border border-white/10">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">{tr("Snapshot XR18")}</label>
                      <select
                        value={editingSong.snapshotId ?? ''}
                        onChange={(e) =>
                          setEditingSong({ ...editingSong, snapshotId: e.target.value || undefined })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0f1522] border border-white/10 text-xs text-slate-200"
                      >
                        <option value="">{tr("Nessuno snapshot")}</option>
                        {snapshots.map((sn) => (
                          <option key={sn.id} value={sn.id}>
                            {sn.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">{tr("Banco Campionatore")}</label>
                      <select
                        value={editingSong.samplerBankId ?? ''}
                        onChange={(e) =>
                          setEditingSong({ ...editingSong, samplerBankId: e.target.value || undefined })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0f1522] border border-white/10 text-xs text-slate-200"
                      >
                        <option value="">{tr("Non cambiare")}</option>
                        {samplerBanks.map((bk) => (
                          <option key={bk.id} value={bk.id}>
                            {bk.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingSong({ ...editingSong, syncDelayBpm: !editingSong.syncDelayBpm })
                        }
                        className={`w-full h-8 px-2.5 rounded-lg text-xs font-semibold border flex items-center justify-center gap-1 cursor-pointer ${
                          editingSong.syncDelayBpm
                            ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/50'
                            : 'bg-[#0f1522] text-slate-400 border-white/10'
                        }`}
                      >
                        {editingSong.syncDelayBpm && <Check className="w-3.5 h-3.5" />}
                        {tr("Sync Delay BPM")}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] text-slate-400">
                        {tr("Testo & Accordi ([Am] [G] · **grassetto** · ((regia)))")}
                      </label>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            const converted = convertUltimateGuitarToChordPro(editingSong.lyricsChords ?? '');
                            setEditingSong({ ...editingSong, lyricsChords: converted });
                          }}
                          className="text-[11px] text-amber-300 hover:text-amber-200 font-bold flex items-center gap-1 cursor-pointer"
                          title={tr("Hai incollato accordi sopra le parole stile Ultimate Guitar? Clicca per trasformarli in [Accordi] trasponibili!")}
                        >
                          <Wand2 className="w-3 h-3" />
                          {tr("Converti Accordi sopra Testo → [ChordPro]")}
                        </button>
                        <label className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer">
                          <Upload className="w-3 h-3" />
                          {editingSong.pdfVersion || pendingPdf ? tr("Sostituisci PDF") : tr("Allega PDF")}
                          <input type="file" accept="application/pdf" onChange={handlePdfUpload} className="hidden" />
                        </label>
                        {editingSong.id && editingSong.pdfVersion ? (
                          <button
                            type="button"
                            onClick={() => removePdf(editingSong.id!)}
                            className="text-[11px] text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            {tr("Rimuovi PDF")}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {pdfMessage && <p className="text-[11px] text-cyan-300 mb-1" role="status">{pdfMessage}</p>}
                    <textarea
                      rows={7}
                      value={editingSong.lyricsChords ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, lyricsChords: e.target.value })}
                      className="w-full p-3 rounded-xl bg-[#070a10] border border-white/15 font-mono-num text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <button
                    type="submit"
                    className="h-9 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
                  >
                    {tr("Salva Brano")}
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={tr("Cerca nel repertorio…")}
                      className="flex-1 h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingSong({
                          title: '',
                          artist: '',
                          key: 'G',
                          bpm: 120,
                          timeSig: '4/4',
                          syncDelayBpm: true,
                          lyricsChords: '',
                        })
                      }
                      className="h-9 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {tr("Nuovo Brano")}
                    </button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {filteredSongs.map((s) => (
                      <div
                        key={s.id}
                        className="px-3 py-2 rounded-xl bg-[#0b0f18] border border-white/10 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{s.title}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {s.artist} · {s.key} · {s.bpm} BPM
                            {s.pdfVersion ? ' · PDF' : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateSetlistSongs([...(activeSetlist?.songIds ?? []), s.id])}
                            className="px-2 py-1 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold cursor-pointer"
                          >
                            {tr("+ Scaletta")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSong(s)}
                            className="px-2 py-1 rounded-lg bg-[#151c2c] text-slate-300 hover:text-white text-[10px] font-semibold cursor-pointer"
                          >
                            {tr("Modifica")}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSong(s.id)}
                            className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
