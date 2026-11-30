import React, { useEffect, useState } from 'react';
import {
  convertUltimateGuitarToChordPro,
  type SamplerBank,
  type ShowState,
  type SnapshotSummary,
  type Song,
  type StageLiveSync,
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
} from 'lucide-react';
import { MetronomeTimerPanel } from './MetronomeTimerPanel';
import { MusicStandView } from './MusicStandView';
import { TeleprompterView } from './TeleprompterView';

type StageSubTab = 'setlist' | 'stand' | 'prompter' | 'metronome';

const QUICK_STAGE_CUES: Array<{ label: string; color: 'amber' | 'cyan' | 'emerald' | 'rose' }> = [
  { label: 'RITORNELLO ×2!', color: 'amber' },
  { label: 'ULTIMO GIRO & FINE', color: 'rose' },
  { label: 'ALLUNGA ASSOLO!', color: 'cyan' },
  { label: 'TAGLIA STROFA → RIT.', color: 'amber' },
  { label: 'PIANO / DINAMICA GIÙ', color: 'emerald' },
  { label: 'PRONTI PER IL BIS!', color: 'cyan' },
];

interface StageViewProps {
  show: ShowState;
  isLocalhost?: boolean;
  stageSync?: StageLiveSync | null;
  onSendStageSync?: (patch: Partial<StageLiveSync>) => void;
  onSendStageCue?: (text: string, color?: 'amber' | 'cyan' | 'emerald' | 'rose') => void;
  onRefreshShow: (next: ShowState) => void;
}

export const StageView: React.FC<StageViewProps> = ({
  show,
  isLocalhost = false,
  stageSync = null,
  onSendStageSync,
  onSendStageCue,
  onRefreshShow,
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
  const [customCueText, setCustomCueText] = useState<string>('');
  /** PDF chosen for a song not saved yet: uploaded right after the first save */
  const [pendingPdf, setPendingPdf] = useState<File | null>(null);
  const [pdfMessage, setPdfMessage] = useState<string | null>(null);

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
  const activeIdx = activeSong ? setlistSongs.findIndex((s) => s.id === activeSong.id) : -1;
  const prevSong = activeIdx > 0 ? setlistSongs[activeIdx - 1] : null;
  const nextSong = activeIdx >= 0 && activeIdx < setlistSongs.length - 1 ? setlistSongs[activeIdx + 1] : null;

  const activateSong = async (song: Song) => {
    const r = await fetch('/api/show/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activeSetlistId: activeSetlist?.id ?? null, activeSongId: song.id }),
    });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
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
    setPdfMessage('Caricamento del PDF…');
    try {
      const r = await fetch(`/api/show/songs/${songId}/pdf`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setPdfMessage(d.error ?? 'Caricamento del PDF non riuscito.');
        return false;
      }
      if (d.show) onRefreshShow(d.show);
      if (d.song) setEditingSong((cur) => (cur && cur.id === songId ? { ...cur, pdfVersion: d.song.pdfVersion } : cur));
      setPdfMessage('PDF caricato.');
      return true;
    } catch {
      setPdfMessage('Server non raggiungibile: PDF non caricato.');
      return false;
    }
  };

  const removePdf = async (songId: string) => {
    const r = await fetch(`/api/show/songs/${songId}/pdf`, { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (d.show) onRefreshShow(d.show);
    setEditingSong((cur) => (cur && cur.id === songId ? { ...cur, pdfVersion: undefined } : cur));
    setPdfMessage('PDF rimosso.');
  };

  const deleteSong = async (id: string) => {
    if (!window.confirm('Eliminare questo brano dal repertorio?')) return;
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

  const createNewSetlist = async () => {
    const name = window.prompt('Nome nuova scaletta (es. Festa Estate 2026):');
    if (!name?.trim()) return;
    const r = await fetch('/api/show/setlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), songIds: [] }),
    });
    const d = await r.json();
    if (d.show) onRefreshShow(d.show);
  };

  const handlePrintSetlist = () => {
    if (!activeSetlist) return;
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) return;
    const rows = setlistSongs
      .map(
        (s, i) =>
          `<tr><td style="padding:8px;font-weight:bold;">${i + 1}.</td><td style="padding:8px;font-weight:bold;font-size:18px;">${s.title}</td><td style="padding:8px;color:#555;">${s.artist}</td><td style="padding:8px;font-family:monospace;">${s.key} · ${s.bpm} BPM</td></tr>`,
      )
      .join('');
    w.document.write(`
      <html><head><title>${activeSetlist.name}</title></head>
      <body style="font-family:sans-serif;padding:24px;">
        <h1 style="margin-bottom:4px;">${activeSetlist.name}</h1>
        <p style="color:#666;margin-top:0;">${activeSetlist.date ?? ''} ${activeSetlist.venue ? '· ' + activeSetlist.venue : ''}</p>
        <table style="width:100%;border-collapse:collapse;border-top:2px solid #000;">${rows}</table>
      </body></html>`);
    w.document.close();
    w.print();
  };

  const handlePdfUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editingSong) return;
    if (editingSong.id) void uploadPdf(editingSong.id, file);
    else {
      setPendingPdf(file);
      setPdfMessage(`“${file.name}” verrà caricato quando salvi il brano.`);
    }
  };

  const filteredSongs = show.songs.filter(
    (s) =>
      s.title.toLowerCase().includes(search.toLowerCase()) ||
      s.artist.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10]">
      {autoNotice && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-cyan-950/95 border border-cyan-400/60 text-cyan-200 text-xs font-semibold shadow-2xl flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-cyan-400" />
          {autoNotice}
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="h-9 sm:h-11 shrink-0 px-2 sm:px-4 bg-[#0d111a] border-b border-white/[0.07] flex items-center justify-between gap-1.5 sm:gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 sm:gap-1.5">
          {(
            [
              ['setlist', 'Scaletta', ListMusic],
              ['stand', 'Leggio', BookOpen],
              ['prompter', 'Gobbo', ScrollText],
              ['metronome', 'Metro', Timer],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center gap-1 sm:gap-1.5 border whitespace-nowrap cursor-pointer transition-all ${
                subTab === id
                  ? 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40'
                  : 'bg-[#121724] text-slate-400 border-white/[0.06] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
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
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border cursor-pointer transition-all ${
              isLeader
                ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                : followLeader
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                  : 'bg-[#121724] text-slate-400 border-white/10'
            }`}
            title="Cicla tra: Regia Leader (guida gli altri tablet), Segui Leader (sincronizzato) o Libero"
          >
            <Radio className="w-3.5 h-3.5" />
            {isLeader ? 'Regia Leader' : followLeader ? 'Segui Leader' : 'Sync Off'}
          </button>

          {/* Silent Visual BPM Flash Toggle */}
          <button
            type="button"
            onClick={() => {
              const next = !bpmFlash;
              setBpmFlash(next);
              if (isLeader && onSendStageSync) onSendStageSync({ bpmFlash: next });
            }}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 border cursor-pointer transition-all ${
              bpmFlash
                ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60 shadow-[0_0_10px_rgba(6,182,212,0.3)]'
                : 'bg-[#121724] text-slate-400 border-white/10 hover:text-white'
            }`}
            title="Lampeggio visivo silenzioso del BPM sul leggio"
          >
            <Zap className="w-3.5 h-3.5" />
            BPM Flash
          </button>

          {/* Silent Stage Cue Flash Message Launcher */}
          {onSendStageCue && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setCueMenuOpen((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Invia un avviso gigante silenzioso di 4 secondi a tutti gli schermi della band"
              >
                <MessageSquareWarning className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">Avviso Band</span>
              </button>

              {cueMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCueMenuOpen(false)} />
                  <div className="absolute right-0 top-9 z-50 w-72 rounded-2xl bg-[#111728] border border-white/15 shadow-2xl p-3 flex flex-col gap-2">
                    <div className="text-xs font-bold text-white">
                      Messaggio Silenzioso a tutti i Leggii
                    </div>
                    <div className="grid grid-cols-1 gap-1.5">
                      {QUICK_STAGE_CUES.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() => {
                            onSendStageCue(c.label, c.color);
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
                        onSendStageCue(customCueText.trim().toUpperCase(), 'cyan');
                        setCustomCueText('');
                        setCueMenuOpen(false);
                      }}
                      className="flex items-center gap-1.5 pt-1 border-t border-white/10"
                    >
                      <input
                        type="text"
                        value={customCueText}
                        onChange={(e) => setCustomCueText(e.target.value)}
                        placeholder="Messaggio libero..."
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
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Active Setlist Big Stage Buttons */}
            <div className="lg:col-span-6 console-panel rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={activeSetlist?.id ?? ''}
                    onChange={async (e) => {
                      const r = await fetch('/api/show/activate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ activeSetlistId: e.target.value }),
                      });
                      const d = await r.json();
                      if (d.show) onRefreshShow(d.show);
                    }}
                    className="h-9 px-2.5 rounded-lg bg-[#070a10] border border-cyan-400/40 text-sm font-bold text-cyan-300"
                  >
                    {show.setlists.map((sl) => (
                      <option key={sl.id} value={sl.id}>
                        {sl.name} ({sl.songIds.length})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={createNewSetlist}
                    className="h-9 px-2.5 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Nuova
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handlePrintSetlist}
                  className="h-9 px-3 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5 text-cyan-400" />
                  Stampa PDF
                </button>
              </div>

              {setlistSongs.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
                  Scaletta vuota. Aggiungi brani dal Repertorio a destra!
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {setlistSongs.map((song, idx) => {
                    const isActive = activeSong?.id === song.id;
                    return (
                      <div
                        key={`${song.id}-${idx}`}
                        className={`rounded-xl border transition-all flex items-center justify-between gap-2 p-2.5 ${
                          isActive
                            ? 'bg-cyan-500/20 border-cyan-400 shadow-[0_0_16px_rgba(6,182,212,0.2)]'
                            : 'bg-[#0b0f18] border-white/10 hover:border-white/25'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => activateSong(song)}
                          className="flex-1 text-left flex items-center gap-3 cursor-pointer min-w-0"
                        >
                          <span className="w-7 h-7 rounded-lg bg-[#070a10] border border-white/10 flex items-center justify-center text-xs font-mono-num font-bold text-cyan-300 shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">{song.title}</div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {song.artist} · <span className="font-mono-num text-cyan-300">{song.key}</span> ·{' '}
                              <span className="font-mono-num">{song.bpm} BPM</span>
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              const ids = [...(activeSetlist?.songIds ?? [])];
                              [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
                              updateSetlistSongs(ids);
                            }}
                            className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === setlistSongs.length - 1}
                            onClick={() => {
                              const ids = [...(activeSetlist?.songIds ?? [])];
                              [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
                              updateSetlistSongs(ids);
                            }}
                            className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const ids = (activeSetlist?.songIds ?? []).filter((_, i) => i !== idx);
                              updateSetlistSongs(ids);
                            }}
                            className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                            title="Rimuovi dalla scaletta"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right: Repertoire & Song Editor */}
            <div className="lg:col-span-6 console-panel rounded-2xl p-4 flex flex-col gap-3">
              {editingSong ? (
                <form onSubmit={saveSong} className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">
                      {editingSong.id ? 'Modifica Brano' : 'Nuovo Brano nel Repertorio'}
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
                      Annulla
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      value={editingSong.title ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, title: e.target.value })}
                      placeholder="Titolo brano"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.artist ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, artist: e.target.value })}
                      placeholder="Artista"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={editingSong.key ?? 'C'}
                      onChange={(e) => setEditingSong({ ...editingSong, key: e.target.value })}
                      placeholder="Tonalità (es. Am)"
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
                      placeholder="Metro (4/4)"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs font-mono-num text-white"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={editingSong.startNote ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, startNote: e.target.value })}
                      placeholder="Nota iniziale (es. B3)"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.whoStarts ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, whoStarts: e.target.value })}
                      placeholder="Chi inizia (es. Piano)"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                    <input
                      value={editingSong.countIn ?? ''}
                      onChange={(e) => setEditingSong({ ...editingSong, countIn: e.target.value })}
                      placeholder="Conteggio (1-2-3-4)"
                      className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                    />
                  </div>
                  <input
                    value={editingSong.notes ?? ''}
                    onChange={(e) => setEditingSong({ ...editingSong, notes: e.target.value })}
                    placeholder="Note di palco (es. Entra batteria al 2° ritornello...)"
                    className="h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-xs text-white"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-[#080b12] p-2.5 rounded-xl border border-white/10">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Snapshot XR18</label>
                      <select
                        value={editingSong.snapshotId ?? ''}
                        onChange={(e) =>
                          setEditingSong({ ...editingSong, snapshotId: e.target.value || undefined })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0f1522] border border-white/10 text-xs text-slate-200"
                      >
                        <option value="">Nessuno snapshot</option>
                        {snapshots.map((sn) => (
                          <option key={sn.id} value={sn.id}>
                            {sn.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-1">Banco Campionatore</label>
                      <select
                        value={editingSong.samplerBankId ?? ''}
                        onChange={(e) =>
                          setEditingSong({ ...editingSong, samplerBankId: e.target.value || undefined })
                        }
                        className="w-full h-8 px-2 rounded-lg bg-[#0f1522] border border-white/10 text-xs text-slate-200"
                      >
                        <option value="">Non cambiare</option>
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
                        Sync Delay BPM
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] text-slate-400">
                        Testo &amp; Accordi ([Am] [G] · **grassetto** · ((regia)))
                      </label>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            const converted = convertUltimateGuitarToChordPro(editingSong.lyricsChords ?? '');
                            setEditingSong({ ...editingSong, lyricsChords: converted });
                          }}
                          className="text-[11px] text-amber-300 hover:text-amber-200 font-bold flex items-center gap-1 cursor-pointer"
                          title="Hai incollato accordi sopra le parole stile Ultimate Guitar? Clicca per trasformarli in [Accordi] trasponibili!"
                        >
                          <Wand2 className="w-3 h-3" />
                          Converti Accordi sopra Testo → [ChordPro]
                        </button>
                        <label className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer">
                          <Upload className="w-3 h-3" />
                          {editingSong.pdfVersion || pendingPdf ? 'Sostituisci PDF' : 'Allega PDF'}
                          <input type="file" accept="application/pdf" onChange={handlePdfUpload} className="hidden" />
                        </label>
                        {editingSong.id && editingSong.pdfVersion ? (
                          <button
                            type="button"
                            onClick={() => removePdf(editingSong.id!)}
                            className="text-[11px] text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            Rimuovi PDF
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
                    Salva Brano
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cerca nel repertorio…"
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
                      Nuovo Brano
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
                            + Scaletta
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingSong(s)}
                            className="px-2 py-1 rounded-lg bg-[#151c2c] text-slate-300 hover:text-white text-[10px] font-semibold cursor-pointer"
                          >
                            Modifica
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
          </div>
        </div>
      )}
    </div>
  );
};
