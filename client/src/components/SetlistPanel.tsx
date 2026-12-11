import React, { useState } from 'react';
import type { Setlist, SetlistMarker, ShowState, Song } from '@aura18/shared';
import { ArrowDown, ArrowUp, Check, GripVertical, Plus, Printer, Settings2, SplitSquareVertical, Trash2, X } from 'lucide-react';

import { tr } from '@aura18/shared';
import { HoldButton } from './HoldButton';

/** Hold time to change song from the setlist while the backing tracks play */
export const SONG_CHANGE_HOLD_MS = 1000;

export const formatDuration = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

/** 2026-12-20 -> 20/12/2026 */
export const formatDate = (iso?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? '');
};

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface SetlistPanelProps {
  show: ShowState;
  activeSetlist: Setlist | null;
  setlistSongs: Song[];
  activeSong: Song | null;
  /** held = changed with a deliberate hold (sent as confirm while the show is locked) */
  onActivateSong: (song: Song, held?: boolean) => void;
  onRefreshShow: (show: ShowState) => void;
  /** Backing tracks playing: a row changes song only after a hold */
  locked?: boolean;
  /** A locked row was only tapped: explain that it needs a hold */
  onLockedTap?: () => void;
  /** Performance mode: no edit, delete, reorder or setlist switching on the stage screen */
  performanceMode?: boolean;
  /** Song chosen (held) while another plays: it comes next instead of the setlist order */
  cuedNextId?: string | null;
  /** Cancel the cued song (back to the setlist order) */
  onCancelCue?: () => void;
  /** Real lengths of the backing files by songId (shown instead of the typed duration) */
  stemDurations?: Record<string, number | undefined>;
}

async function post(url: string, body: unknown, method = 'POST') {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json().catch(() => ({}));
}

/** The active setlist: choose/create/edit/delete setlists, reorder songs, Set/Pausa/Bis dividers */
export const SetlistPanel: React.FC<SetlistPanelProps> = ({
  show,
  activeSetlist,
  setlistSongs,
  activeSong,
  onActivateSong,
  onRefreshShow,
  locked = false,
  onLockedTap,
  performanceMode = false,
  cuedNextId = null,
  onCancelCue,
  stemDurations,
}) => {
  /** Length shown for a song: its backing files when known, else what was typed */
  const durationOf = (s: Song) => stemDurations?.[s.id] || s.durationSec || 0;
  const editable = !performanceMode;
  const [creating, setCreating] = useState<string | null>(null);
  const [editing, setEditing] = useState<Pick<Setlist, 'name' | 'date' | 'venue'> | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; label: string } | null>(null);

  const markers = [...(activeSetlist?.markers ?? [])].sort((a, b) => a.index - b.index);
  const activeIdx = activeSong ? setlistSongs.findIndex((s) => s.id === activeSong.id) : -1;

  const saveSetlist = async (patch: Partial<Setlist>) => {
    if (!activeSetlist) return;
    const d = await post('/api/show/setlists', { ...activeSetlist, ...patch });
    if (d.show) onRefreshShow(d.show);
  };

  const setSongsAndMarkers = (songIds: string[], nextMarkers: SetlistMarker[] = markers) =>
    saveSetlist({ songIds, markers: nextMarkers });

  const moveSong = (from: number, to: number) => {
    if (!activeSetlist || from === to || to < 0 || to >= activeSetlist.songIds.length) return;
    const ids = [...activeSetlist.songIds];
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    void setSongsAndMarkers(ids); // dividers stay where they are (they mark positions)
  };

  const removeSong = (idx: number) => {
    if (!activeSetlist) return;
    const ids = activeSetlist.songIds.filter((_, i) => i !== idx);
    void setSongsAndMarkers(
      ids,
      markers.map((m) => (m.index > idx ? { ...m, index: m.index - 1 } : m)),
    );
  };

  const addMarker = (label: string) => {
    if (!activeSetlist) return;
    const at = activeSetlist.songIds.length; // at the end; move it with the arrows
    void setSongsAndMarkers(activeSetlist.songIds, [...markers, { id: `mk-${Date.now().toString(36)}`, index: at, label }]);
  };
  const updateMarker = (id: string, patch: Partial<SetlistMarker>) =>
    setSongsAndMarkers(
      activeSetlist?.songIds ?? [],
      markers.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    );
  const deleteMarker = (id: string) => setSongsAndMarkers(activeSetlist?.songIds ?? [], markers.filter((m) => m.id !== id));

  const createSetlist = async () => {
    if (!creating?.trim()) return;
    const d = await post('/api/show/setlists', { name: creating.trim(), songIds: [] });
    if (d.show) onRefreshShow(d.show);
    setCreating(null);
  };

  const deleteSetlist = async () => {
    if (!activeSetlist) return;
    const r = await fetch(`/api/show/setlists/${activeSetlist.id}`, { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (d.show) onRefreshShow(d.show);
    setConfirmDelete(false);
    setEditing(null);
  };

  // Durations: whole setlist and each block between dividers
  const total = setlistSongs.reduce((sum, s) => sum + durationOf(s), 0);
  const blockDuration = (fromIdx: number) => {
    const next = markers.find((m) => m.index > fromIdx);
    const end = next ? next.index : setlistSongs.length;
    return setlistSongs.slice(fromIdx, end).reduce((sum, s) => sum + durationOf(s), 0);
  };

  const print = () => {
    if (!activeSetlist) return;
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) return;
    const rows: string[] = [];
    setlistSongs.forEach((s, i) => {
      for (const m of markers.filter((mk) => mk.index === i)) {
        rows.push(`<tr><td colspan="4" style="padding:14px 8px 6px;font-weight:bold;font-size:15px;border-bottom:1px solid #999;">${escapeHtml(m.label)} <span style="font-weight:normal;color:#666;">${formatDuration(blockDuration(m.index))}</span></td></tr>`);
      }
      rows.push(
        `<tr><td style="padding:8px;font-weight:bold;">${i + 1}.</td><td style="padding:8px;font-weight:bold;font-size:18px;">${escapeHtml(s.title)}</td><td style="padding:8px;color:#555;">${escapeHtml(s.artist)}</td><td style="padding:8px;font-family:monospace;white-space:nowrap;">${escapeHtml(s.key)} · ${s.bpm} BPM · ${formatDuration(durationOf(s))}</td></tr>`,
      );
    });
    for (const m of markers.filter((mk) => mk.index >= setlistSongs.length)) {
      rows.push(`<tr><td colspan="4" style="padding:14px 8px 6px;font-weight:bold;font-size:15px;border-bottom:1px solid #999;">${escapeHtml(m.label)}</td></tr>`);
    }
    const sub = [formatDate(activeSetlist.date), activeSetlist.venue].filter(Boolean).map((x) => escapeHtml(String(x))).join(', ');
    w.document.write(`<html><head><title>${escapeHtml(activeSetlist.name)}</title></head>
      <body style="font-family:sans-serif;padding:24px;">
        <h1 style="margin-bottom:4px;">${escapeHtml(activeSetlist.name)}</h1>
        <p style="color:#666;margin-top:0;">${sub}${sub ? ' — ' : ''}${setlistSongs.length} brani, ${formatDuration(total)}</p>
        <table style="width:100%;border-collapse:collapse;border-top:2px solid #000;">${rows.join('')}</table>
      </body></html>`);
    w.document.close();
    w.print();
  };

  const field = 'h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-sm text-white';
  const smallBtn = 'h-9 px-2.5 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer';

  // A plain render function (not a nested component): the rename field keeps focus while typing
  const renderMarker = (m: SetlistMarker, pos: number) => (
    <div key={m.id} className="flex items-center gap-2 pt-2 pb-1 px-1 border-b border-amber-400/30">
      <SplitSquareVertical className="w-4 h-4 text-amber-300 shrink-0" aria-hidden />
      {!editable ? (
        <span className="flex-1 text-sm font-bold text-amber-200">
          {m.label}
          {pos < setlistSongs.length && <span className="ml-2 font-normal text-[11px] text-slate-400">{formatDuration(blockDuration(m.index))}</span>}
        </span>
      ) : renaming?.id === m.id ? (
        <form
          className="flex-1 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (renaming.label.trim()) void updateMarker(m.id, { label: renaming.label.trim().slice(0, 30) });
            setRenaming(null);
          }}
        >
          <input autoFocus value={renaming.label} onChange={(e) => setRenaming({ id: m.id, label: e.target.value })} aria-label={tr("Nome del divisore")} className={`${field} flex-1 h-8`} />
          <button type="submit" className="p-1.5 text-emerald-300 cursor-pointer" aria-label={tr("Salva nome")}>
            <Check className="w-4 h-4" />
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setRenaming({ id: m.id, label: m.label })} className="flex-1 text-left text-sm font-bold text-amber-200 cursor-pointer" title={tr("Cambia nome")}>
          {m.label}
          {pos < setlistSongs.length && <span className="ml-2 font-normal text-[11px] text-slate-400">{formatDuration(blockDuration(m.index))}</span>}
        </button>
      )}
      {editable && (<>
      <button type="button" disabled={m.index <= 0} onClick={() => updateMarker(m.id, { index: m.index - 1 })} className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer" aria-label={tr("Sposta {label} su", { label: m.label })}>
        <ArrowUp className="w-3.5 h-3.5" />
      </button>
      <button type="button" disabled={m.index >= setlistSongs.length} onClick={() => updateMarker(m.id, { index: m.index + 1 })} className="p-1.5 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer" aria-label={tr("Sposta {label} giù", { label: m.label })}>
        <ArrowDown className="w-3.5 h-3.5" />
      </button>
      <button type="button" onClick={() => deleteMarker(m.id)} className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer" aria-label={tr("Elimina {label}", { label: m.label })}>
        <X className="w-3.5 h-3.5" />
      </button>
      </>)}
    </div>
  );

  return (
    <div className={`${editable ? 'lg:col-span-6' : 'lg:col-span-12'} console-panel rounded-2xl p-3 sm:p-4 flex flex-col gap-3`}>
      {/* Choose / create */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!editable ? (
          <div className="flex items-center gap-2 min-w-0 text-base font-extrabold text-cyan-300 truncate">
            {activeSetlist?.name ?? tr("Scaletta")} <span className="text-xs font-semibold text-slate-400">({setlistSongs.length})</span>
          </div>
        ) : creating !== null ? (
          <form
            className="flex-1 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void createSetlist();
            }}
          >
            <input autoFocus value={creating} maxLength={60} onChange={(e) => setCreating(e.target.value)} placeholder={tr("Nome della nuova scaletta")} aria-label={tr("Nome della nuova scaletta")} className={`${field} flex-1`} />
            <button type="submit" disabled={!creating.trim()} className="h-9 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer disabled:opacity-40">
              {tr("Crea")}
            </button>
            <button type="button" onClick={() => setCreating(null)} className={smallBtn}>
              {tr("Annulla")}
            </button>
          </form>
        ) : (
          <>
            <div className="flex items-center gap-2 min-w-0">
              <select
                value={activeSetlist?.id ?? ''}
                aria-label={tr("Scaletta")}
                onChange={async (e) => {
                  setEditing(null);
                  const d = await post('/api/show/activate', { activeSetlistId: e.target.value });
                  if (d.show) onRefreshShow(d.show);
                }}
                className="h-9 px-2.5 rounded-lg bg-[#070a10] border border-cyan-400/40 text-sm font-bold text-cyan-300 min-w-0 max-w-[220px]"
              >
                {show.setlists.map((sl) => (
                  <option key={sl.id} value={sl.id}>
                    {sl.name} ({sl.songIds.length})
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setCreating('')} className={smallBtn}>
                <Plus className="w-3.5 h-3.5" /> {tr("Nuova")}
              </button>
              {activeSetlist && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    setEditing(editing ? null : { name: activeSetlist.name, date: activeSetlist.date ?? '', venue: activeSetlist.venue ?? '' });
                  }}
                  className={smallBtn}
                  aria-expanded={Boolean(editing)}
                  aria-label={tr("Impostazioni della scaletta")}
                  title={tr("Nome, data, luogo, elimina")}
                >
                  <Settings2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button type="button" onClick={print} disabled={!activeSetlist} className={smallBtn}>
              <Printer className="w-3.5 h-3.5 text-cyan-400" /> {tr("Stampa")}
            </button>
          </>
        )}
      </div>

      {/* Setlist settings */}
      {editable && editing && activeSetlist && (
        <form
          className="flex flex-col gap-2 p-3 rounded-xl bg-[#080b12] border border-white/10"
          onSubmit={async (e) => {
            e.preventDefault();
            await saveSetlist({ name: editing.name.trim() || activeSetlist.name, date: editing.date, venue: editing.venue });
            setEditing(null);
          }}
        >
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            {tr("Nome")}
            <input value={editing.name} maxLength={60} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={field} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[11px] text-slate-400">
              {tr("Data")}
              <input type="date" value={editing.date ?? ''} onChange={(e) => setEditing({ ...editing, date: e.target.value })} className={field} />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-slate-400">
              {tr("Luogo")}
              <input value={editing.venue ?? ''} maxLength={80} onChange={(e) => setEditing({ ...editing, venue: e.target.value })} placeholder={tr("es. Pub Centrale")} className={field} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {confirmDelete ? (
              <span className="flex items-center gap-2 text-xs text-slate-300">
                {tr("Eliminare “")}{activeSetlist.name}{tr("”? I brani restano nel repertorio.")}
                <button type="button" onClick={deleteSetlist} className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold cursor-pointer">
                  {tr("Elimina")}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="h-8 px-2 text-slate-400 cursor-pointer">
                  {tr("Annulla")}
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmDelete(true)} className="h-8 px-2.5 rounded-lg text-xs text-slate-400 hover:text-red-400 flex items-center gap-1 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> {tr("Elimina scaletta")}
              </button>
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => setEditing(null)} className={smallBtn}>
                {tr("Annulla")}
              </button>
              <button type="submit" className="h-9 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer">
                {tr("Salva")}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Summary + dividers */}
      {activeSetlist && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            {[formatDate(activeSetlist.date), activeSetlist.venue].filter(Boolean).join(', ')}
            {activeSetlist.date || activeSetlist.venue ? ' — ' : ''}
            {setlistSongs.length} {tr("brani, durata")} {formatDuration(total)}
          </span>
          {editable && <span className="flex items-center gap-1">
            {tr("Aggiungi:")}
            {[tr('Set'), tr('Pausa'), tr('Bis')].map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => addMarker(l === 'Set' ? `Set ${markers.filter((m) => m.label.startsWith('Set')).length + 1}` : l)}
                className="h-7 px-2 rounded-md bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/30 text-amber-200 font-semibold cursor-pointer"
              >
                {l}
              </button>
            ))}
          </span>}
        </div>
      )}

      {setlistSongs.length === 0 && markers.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
          {tr("Scaletta vuota. Aggiungi brani dal repertorio con “+ Scaletta”.")}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {setlistSongs.map((song, idx) => {
            const isActive = activeSong?.id === song.id;
            const isCued = Boolean(cuedNextId) && song.id === cuedNextId && !isActive;
            const isNext = cuedNextId ? isCued : activeIdx >= 0 && idx === activeIdx + 1;
            const isDone = activeIdx >= 0 && idx < activeIdx;
            return (
              <React.Fragment key={`${song.id}-${idx}`}>
                {markers
                  .filter((m) => m.index === idx)
                  .map((m) => renderMarker(m, idx))}
                <div
                  draggable={editable}
                  onDragStart={(e) => {
                    setDragFrom(idx);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    if (dragFrom === null) return;
                    e.preventDefault();
                    setDragOver(idx);
                  }}
                  onDragLeave={() => setDragOver((cur) => (cur === idx ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragFrom !== null) moveSong(dragFrom, idx);
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                  onDragEnd={() => {
                    setDragFrom(null);
                    setDragOver(null);
                  }}
                  className={`min-h-16 rounded-xl border transition-all flex items-center justify-between gap-2 px-2.5 py-2 ${
                    isActive
                      ? 'bg-cyan-500/15 border-stage-now border-l-[6px] shadow-[0_0_18px_rgba(34,211,238,0.18)]'
                      : isNext
                        ? 'bg-stage-panel border-amber-400/50 border-l-[6px] border-l-stage-next'
                        : `bg-stage-panel border-stage-line hover:border-white/25 ${isDone ? 'opacity-55' : ''}`
                  } ${dragOver === idx && dragFrom !== idx ? 'ring-2 ring-cyan-400/70' : ''} ${dragFrom === idx ? 'opacity-50' : ''}`}
                >
                  {editable && <GripVertical className="w-4 h-4 text-slate-500 shrink-0 cursor-grab hidden sm:block" aria-hidden />}
                  <HoldButton
                    holdMs={locked && !isActive && !isCued ? SONG_CHANGE_HOLD_MS : 0}
                    scrollable
                    onConfirm={() => {
                      if (isCued) return; // already the next one
                      onActivateSong(song, locked);
                    }}
                    onShortPress={onLockedTap}
                    holdingLabel={<span className="text-base sm:text-lg font-extrabold text-white">{tr("Tieni premuto: sarà il prossimo…")} {song.title}</span>}
                    fillClassName="bg-cyan-400/25"
                    innerClassName="flex items-center gap-3 min-w-0"
                    title={locked && !isActive && !isCued ? tr("Base in riproduzione: tieni premuto per sceglierlo come prossimo brano") : undefined}
                    className="flex-1 self-stretch text-left flex items-center gap-3 cursor-pointer min-w-0 rounded-lg"
                  >
                    <span className={`w-9 h-9 rounded-lg border flex items-center justify-center text-sm font-mono-num font-bold shrink-0 ${isActive ? 'bg-stage-now text-black border-stage-now' : 'bg-stage-bg border-stage-line text-cyan-300'}`}>
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className={`font-extrabold truncate leading-tight ${isActive ? 'text-lg sm:text-xl text-white' : 'text-base sm:text-lg text-slate-100'}`}>{song.title}</div>
                      <div className="text-xs text-stage-muted truncate">
                        {isActive && <span className="mr-1.5 px-1.5 py-px rounded bg-stage-now/20 text-stage-now text-[10px] font-extrabold uppercase tracking-wider">{tr("Ora")}</span>}
                        {isNext && (
                          <span className={`mr-1.5 px-1.5 py-px rounded text-[10px] font-extrabold uppercase tracking-wider ${isCued ? 'bg-stage-next text-black' : 'bg-stage-next/15 text-stage-next'}`} data-testid={isCued ? 'cued-next-badge' : undefined}>
                            {isCued ? tr("Prossimo (scelto)") : tr("Prossimo")}
                          </span>
                        )}
                        {song.artist} · <span className="font-mono-num text-cyan-300">{song.key}</span> · <span className="font-mono-num">{song.bpm} BPM</span> ·{' '}
                        <span className="font-mono-num">{formatDuration(durationOf(song))}</span>
                      </div>
                    </div>
                  </HoldButton>
                  {isCued && onCancelCue && (
                    <button
                      type="button"
                      onClick={onCancelCue}
                      className="shrink-0 h-10 px-2.5 rounded-lg border border-amber-400/50 text-amber-200 hover:bg-amber-500/15 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      aria-label={tr("Annulla il prossimo scelto: {title}", { title: song.title })}
                      title={tr("Torna all'ordine della scaletta")}
                    >
                      <X className="w-4 h-4" /> {tr("Annulla")}
                    </button>
                  )}
                  {editable && <div className="flex items-center gap-0.5 shrink-0">
                    <button type="button" disabled={idx === 0} onClick={() => moveSong(idx, idx - 1)} className="w-9 h-10 sm:w-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 disabled:opacity-25 cursor-pointer" aria-label={tr("Sposta {title} su", { title: song.title })}>
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button type="button" disabled={idx === setlistSongs.length - 1} onClick={() => moveSong(idx, idx + 1)} className="w-9 h-10 sm:w-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/5 disabled:opacity-25 cursor-pointer" aria-label={tr("Sposta {title} giù", { title: song.title })}>
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={() => removeSong(idx)} className="w-9 h-10 sm:w-10 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-white/5 cursor-pointer" title={tr("Togli dalla scaletta")} aria-label={tr("Togli {title} dalla scaletta", { title: song.title })}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>}
                </div>
              </React.Fragment>
            );
          })}
          {markers
            .filter((m) => m.index >= setlistSongs.length)
            .map((m) => renderMarker(m, setlistSongs.length))}
        </div>
      )}
    </div>
  );
};
