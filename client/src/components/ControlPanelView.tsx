import React, { useEffect, useRef, useState } from 'react';
import {
  type CustomControlPanel,
  type LightingState,
  type MidiDeviceProfile,
  type MidiServerStatus,
  type MixerState,
  type PanelWidget,
  type ShowState,
  type Song,
  formatDb, pcSendsMidiFor, tr } from '@aura18/shared';
import { SlidersHorizontal, Plus, Settings2, Radio, Trash2 } from 'lucide-react';
import { Fader } from './Fader';

interface ControlPanelViewProps {
  state: MixerState;
  show: ShowState | null;
  lighting: LightingState | null;
  panels: CustomControlPanel[];
  midiDevices: MidiDeviceProfile[];
  /** MIDI sent by the PC: when it reaches a device, this browser does not send to it */
  midiStatus: MidiServerStatus | null;
  onSetServerMidi: (on: boolean) => void;
  onSavePanelsMidi: (panels: CustomControlPanel[], midiDevices: MidiDeviceProfile[]) => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
  onToggleMuteGroup: (idx: number) => void;
  onPatchLighting: (patch: Partial<LightingState>) => void;
  onRefreshShow: (next: ShowState) => void;
}

export const ControlPanelView: React.FC<ControlPanelViewProps> = ({
  state,
  show,
  lighting,
  panels,
  midiDevices,
  midiStatus,
  onSetServerMidi,
  onSavePanelsMidi,
  onChangeParam,
  onToggleMuteGroup,
  onPatchLighting,
  onRefreshShow,
}) => {
  const [activePanelId, setActivePanelId] = useState<string>(panels[0]?.id ?? 'panel-stage');
  const [editMode, setEditMode] = useState(false);
  const [learningWidgetId, setLearningWidgetId] = useState<string | null>(null);
  const [midiInputsCount, setMidiInputsCount] = useState(0);
  const [midiOutputs, setMidiOutputs] = useState<Array<{ id: string; name: string; send: (data: number[]) => void }>>([]);
  const [showMidiMap, setShowMidiMap] = useState(false);

  const activePanel = panels.find((p) => p.id === activePanelId) ?? panels[0];
  const learningRef = useRef<string | null>(null);
  learningRef.current = learningWidgetId;

  const activeSetlist =
    show?.setlists.find((s) => s.id === show.activeSetlistId) ?? show?.setlists[0] ?? null;
  const setlistSongs: Song[] = (activeSetlist?.songIds ?? [])
    .map((id) => show?.songs.find((s) => s.id === id))
    .filter((s): s is Song => Boolean(s));
  const activeSong =
    show?.songs.find((s) => s.id === show.activeSongId) ?? setlistSongs[0] ?? null;
  const activeIdx = activeSong ? setlistSongs.findIndex((s) => s.id === activeSong.id) : -1;
  const prevSong = activeIdx > 0 ? setlistSongs[activeIdx - 1] : null;
  const nextSong =
    activeIdx >= 0 && activeIdx < setlistSongs.length - 1 ? setlistSongs[activeIdx + 1] : null;

  const activateSongWithMidi = async (song: Song) => {
    let r: Response;
    try {
      r = await fetch('/api/show/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeSetlistId: activeSetlist?.id ?? null, activeSongId: song.id }),
      });
    } catch {
      return; // AURA not reachable: nothing changed, nothing sent
    }
    const d = await r.json().catch(() => ({}));
    if (d.show) onRefreshShow(d.show);
    // Refused (409 show_locked while the backing plays) or only queued as the next song: the
    // gear must keep the sounds of the song being played, no Program Change now
    if (!r.ok || d.error || d.cuedNextSongId || (d.activeSong && d.activeSong.id !== song.id)) return;

    // Per-song Program Change / Helix Snapshot via WebMIDI: only for devices the PC cannot
    // reach itself ("MIDI dal PC" sends the others on activation; never twice)
    for (const cue of song.midiCues ?? []) {
      const dev = midiDevices.find((m) => m.id === cue.deviceId);
      if (!dev || pcSendsMidiFor(midiStatus, dev.id)) continue;
      const out =
        midiOutputs.find((o) =>
          dev.outputName ? o.name.toLowerCase().includes(dev.outputName.toLowerCase()) : true,
        ) ?? midiOutputs[0];
      if (!out) continue;
      const ch = Math.max(0, Math.min(15, dev.channel - 1));
      if (cue.bankMsb !== undefined) out.send([0xb0 | ch, 0, cue.bankMsb & 0x7f]);
      if (cue.bankLsb !== undefined) out.send([0xb0 | ch, 32, cue.bankLsb & 0x7f]);
      out.send([0xc0 | ch, cue.program & 0x7f]);
      if (dev.kind === 'helix' && cue.helixSnapshot !== undefined) {
        out.send([0xb0 | ch, 69, Math.max(0, Math.min(7, cue.helixSnapshot - 1))]);
      }
    }
  };

  const executeWidget = (w: PanelWidget, val?: number, pressed = true) => {
    if (w.actionType === 'next_song' && pressed && nextSong) activateSongWithMidi(nextSong);
    else if (w.actionType === 'prev_song' && pressed && prevSong) activateSongWithMidi(prevSong);
    else if (w.actionType === 'mute_group' && pressed) {
      const idx = Number(w.targetId ?? 0);
      onToggleMuteGroup(idx);
    } else if (w.actionType === 'mute_strip' && pressed && w.targetId) {
      const strip =
        state.channels.find((c) => c.id === w.targetId) ??
        (w.targetId === 'lr' ? state.lr : undefined);
      if (strip) onChangeParam(strip.id, 'on', !strip.on, tr("Panel Mute {name}", { name: strip.name }));
    } else if (w.actionType === 'trigger_pad' && pressed && w.targetId) {
      fetch(`/api/sampler/trigger/${w.targetId}`, { method: 'POST' }).catch(() => {});
    } else if (w.actionType === 'light_blinder') {
      onPatchLighting({ blinderActive: pressed });
    } else if (w.actionType === 'light_blackout' && pressed && lighting) {
      onPatchLighting({ blackout: !lighting.blackout });
    } else if (w.actionType === 'light_strobe' && pressed && lighting) {
      onPatchLighting({ strobeActive: !lighting.strobeActive });
    } else if (w.actionType === 'light_fog' && pressed && lighting) {
      onPatchLighting({ fogActive: !lighting.fogActive });
    } else if (w.actionType === 'fader_strip' && w.targetId && val !== undefined) {
      onChangeParam(w.targetId, 'fader', val, tr("Panel Fader {label}", { label: w.label }));
    }
  };

  // WebMIDI Access for MIDI Controllers (MIDI Learn + Live Execution) & MIDI Out
  useEffect(() => {
    const nav = navigator as Navigator & {
      requestMIDIAccess?: () => Promise<{
        inputs: Map<string, { name?: string; onmidimessage: ((ev: { data: Uint8Array }) => void) | null }>;
        outputs: Map<string, { id: string; name?: string; send: (data: number[]) => void }>;
      }>;
    };
    if (!nav.requestMIDIAccess) return;

    nav
      .requestMIDIAccess()
      .then((access) => {
        setMidiInputsCount(access.inputs.size);
        const outs: Array<{ id: string; name: string; send: (data: number[]) => void }> = [];
        access.outputs.forEach((o) => outs.push({ id: o.id, name: o.name ?? o.id, send: (d) => o.send(d) }));
        setMidiOutputs(outs);

        access.inputs.forEach((input) => {
          input.onmidimessage = (ev) => {
            if (!ev.data) return;
            const [status, d1, d2] = ev.data;
            const cmd = status & 0xf0;
            const binding =
              cmd === 0x90 && d2 > 0
                ? `note:${d1}`
                : cmd === 0xb0
                  ? `cc:${d1}`
                  : null;
            if (!binding) return;

            // MIDI Learn mode
            if (learningRef.current && activePanel) {
              const updatedWidgets = activePanel.widgets.map((w) =>
                w.id === learningRef.current ? { ...w, midiBinding: binding } : w,
              );
              const nextPanels = panels.map((p) =>
                p.id === activePanel.id ? { ...p, widgets: updatedWidgets } : p,
              );
              onSavePanelsMidi(nextPanels, midiDevices);
              setLearningWidgetId(null);
              return;
            }

            // Execute bound widget
            const target = activePanel?.widgets.find((w) => w.midiBinding === binding);
            if (!target) return;
            if (target.kind === 'fader' && cmd === 0xb0) {
              executeWidget(target, d2 / 127, true);
            } else if (cmd === 0x90 && d2 > 0) {
              executeWidget(target, undefined, true);
            }
          };
        });
      })
      .catch(() => {});
  }, [activePanel, panels, midiDevices]);

  if (!activePanel) return null;

  const findStripFader = (stripId?: string) => {
    if (!stripId) return 0.75;
    if (stripId === 'lr') return state.lr.fader;
    return (
      state.channels.find((c) => c.id === stripId)?.fader ??
      state.buses.find((b) => b.id === stripId)?.fader ??
      0.75
    );
  };

  const addWidget = (kind: PanelWidget['kind']) => {
    const w: PanelWidget = {
      id: `w-${Date.now()}`,
      kind,
      label: kind === 'fader' ? tr("Nuovo Fader") : tr("Nuovo Pulsante"),
      color: '#06b6d4',
      colSpan: 1,
      actionType: kind === 'fader' ? 'fader_strip' : 'mute_strip',
      targetId: 'ch/12',
    };
    const nextPanels = panels.map((p) =>
      p.id === activePanel.id ? { ...p, widgets: [...p.widgets, w] } : p,
    );
    onSavePanelsMidi(nextPanels, midiDevices);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#090b10] p-4 gap-3.5 overflow-y-auto">
      {/* Top Bar */}
      <div className="console-panel rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
          <select
            value={activePanel.id}
            onChange={(e) => setActivePanelId(e.target.value)}
            className="h-8 px-2.5 rounded-lg bg-[#070a10] border border-cyan-400/40 text-xs font-bold text-cyan-300"
          >
            {panels.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="text-[11px] text-slate-400 hidden sm:inline">
            {tr("Controller MIDI rilevati:")} <strong className="text-emerald-300">{midiInputsCount}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editMode && (
            <>
              <button
                type="button"
                onClick={() => addWidget('button')}
                className="px-2.5 py-1.5 rounded-lg bg-[#151c2c] text-cyan-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {tr("Pulsante")}
              </button>
              <button
                type="button"
                onClick={() => addWidget('fader')}
                className="px-2.5 py-1.5 rounded-lg bg-[#151c2c] text-emerald-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> {tr("Fader")}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowMidiMap((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              showMidiMap
                ? 'bg-purple-500/25 text-purple-200 border-purple-400/60'
                : 'bg-[#141a27] text-slate-300 border-white/10'
            }`}
          >
            <Radio className="w-3.5 h-3.5 text-purple-400" />
            {tr("Mappa MIDI Brani")}
          </button>

          <button
            type="button"
            onClick={() => {
              setEditMode((v) => !v);
              setLearningWidgetId(null);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer ${
              editMode
                ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                : 'bg-[#141a27] text-slate-300 border-white/10'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            {editMode ? tr("Fine Modifica") : tr("Personalizza & MIDI Learn")}
          </button>
        </div>
      </div>

      {showMidiMap ? (
        /* Per-Song External MIDI Program Change / Helix Map */
        <div className="console-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white">
                {tr("Mappa MIDI per Brano (Tastiere, Line 6 Helix, Kemper, MainStage)")}
              </h3>
              <p className="text-xs text-slate-400">
                {tr("Assegna un Program Change (0–127) a ogni brano: viene inviato automaticamente via USB-MIDI appena selezioni il brano.")}
              </p>
            </div>
            <span className="text-xs text-purple-300 font-mono-num">
              {tr("Uscite MIDI:")} {midiOutputs.length}
            </span>
          </div>

          {midiStatus && (
            <div className="rounded-xl bg-[#0b0f18] border border-purple-400/30 p-3 flex flex-col gap-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={midiStatus.enabled}
                  disabled={!midiStatus.available}
                  onChange={(e) => onSetServerMidi(e.target.checked)}
                />
                <span className="font-bold text-white">{tr("MIDI dal PC")}</span>
                <span className="text-slate-400">
                  {midiStatus.active
                    ? tr("Il PC invia Program Change e Clock alle porte trovate: questo browser non li ripete.")
                    : tr("Spento: i Program Change li invia questo browser (WebMIDI).")}
                </span>
                {midiStatus.clockRunning && <span className="text-emerald-300 font-bold">{tr("Clock attivo")}</span>}
              </label>
              {midiStatus.message && <div className="text-amber-300">{tr(midiStatus.message)}</div>}
              {midiStatus.available && (
                <div className="text-slate-400">
                  {tr("Porte MIDI del PC:")} {midiStatus.ports.length ? midiStatus.ports.join(', ') : tr("nessuna")}
                </div>
              )}
              {midiStatus.available &&
                midiDevices.map((d) => {
                  const port = midiStatus.devices[d.id] ?? null;
                  const save = (patch: Partial<MidiDeviceProfile>) =>
                    onSavePanelsMidi(
                      panels,
                      midiDevices.map((x) => (x.id === d.id ? { ...x, ...patch } : x)),
                    );
                  return (
                    <div key={d.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white min-w-[8rem]">{d.name}</span>
                      <span className="text-slate-400">{tr("Nome porta contiene:")}</span>
                      <input
                        key={d.outputName}
                        defaultValue={d.outputName}
                        onBlur={(e) => e.target.value !== d.outputName && save({ outputName: e.target.value.trim() })}
                        className="w-32 h-7 px-2 rounded-lg bg-[#070a10] border border-white/15 text-slate-200"
                      />
                      <span className={port ? 'text-emerald-300' : 'text-slate-500'}>
                        {port ? `→ ${port}` : tr("non trovata sul PC (invia il browser)")}
                      </span>
                      <label className="flex items-center gap-1 cursor-pointer text-slate-300">
                        <input type="checkbox" checked={d.sendClock === true} onChange={(e) => save({ sendClock: e.target.checked })} />
                        {tr("Riceve il Clock")}
                      </label>
                    </div>
                  );
                })}
            </div>
          )}

          <div className="flex flex-col gap-2">
            {(show?.songs ?? []).map((song) => {
              const cue = song.midiCues?.[0];
              return (
                <div
                  key={song.id}
                  className="px-3.5 py-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <span className="font-bold text-white">{song.title}</span>
                    <span className="text-slate-400 ml-2">({song.key} · {song.bpm} BPM)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label
                      className="flex items-center gap-1 cursor-pointer text-slate-300"
                      title={tr("MIDI Clock al BPM del brano mentre suona la base")}
                    >
                      <input
                        type="checkbox"
                        checked={song.midiClock === true}
                        onChange={async (e) => {
                          const r = await fetch('/api/show/songs', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ ...song, midiClock: e.target.checked }),
                          });
                          const d = await r.json();
                          if (d.show) onRefreshShow(d.show);
                        }}
                      />
                      {tr("Clock")}
                    </label>
                    <span className="text-slate-400">{tr("Program Change:")}</span>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      placeholder="—"
                      value={cue?.program ?? ''}
                      onChange={async (e) => {
                        const val = e.target.value;
                        const nextCues =
                          val === ''
                            ? []
                            : [
                                {
                                  id: `mc-${song.id}`,
                                  deviceId: midiDevices[0]?.id ?? 'midi-helix',
                                  program: Math.max(0, Math.min(127, Number(val))),
                                },
                              ];
                        const r = await fetch('/api/show/songs', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ ...song, midiCues: nextCues }),
                        });
                        const d = await r.json();
                        if (d.show) onRefreshShow(d.show);
                      }}
                      className="w-16 h-8 px-2 rounded-lg bg-[#070a10] border border-purple-400/40 font-mono-num text-center text-purple-200"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Custom Stage Dashboard Grid */
        <div
          className="grid gap-3 flex-1"
          style={{ gridTemplateColumns: `repeat(${activePanel.cols}, minmax(0, 1fr))` }}
        >
          {activePanel.widgets.map((w) => {
            const isLearning = learningWidgetId === w.id;

            if (w.kind === 'song_banner') {
              return (
                <div
                  key={w.id}
                  style={{ gridColumn: `span ${Math.min(activePanel.cols, w.colSpan)}` }}
                  className="rounded-2xl bg-[#0d1320] border border-cyan-400/40 p-4 flex flex-col justify-center"
                >
                  <div className="text-[10px] uppercase tracking-widest text-cyan-400 font-bold">
                    {tr("Brano Attuale")}
                  </div>
                  <div className="text-2xl font-extrabold text-white truncate">
                    {activeSong?.title ?? '—'}
                  </div>
                  <div className="text-xs text-slate-400 mt-1">
                    {activeSong ? `${activeSong.key} · ${activeSong.bpm} BPM` : ''}
                    {nextSong ? tr("  |  Prossimo: {title}", { title: nextSong.title }) : ''}
                  </div>
                </div>
              );
            }

            if (w.kind === 'fader') {
              const val = findStripFader(w.targetId);
              return (
                <div
                  key={w.id}
                  className="rounded-2xl bg-[#101522] border border-white/10 p-3 flex flex-col gap-2 min-h-[250px]"
                  style={{ boxShadow: `inset 0 2px 0 ${w.color}` }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white truncate">{w.label}</span>
                    {w.midiBinding && (
                      <span className="text-[9px] font-mono-num text-purple-300 bg-purple-950/60 px-1.5 py-0.5 rounded">
                        {w.midiBinding}
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-h-[150px]">
                    <Fader
                      value={val}
                      onChange={(v) => executeWidget(w, v, true)}
                      accentHex={w.color}
                    />
                  </div>
                  <div className="text-center font-mono-num text-xs text-slate-300">
                    {formatDb(val)} dB
                  </div>
                  {editMode && (
                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => setLearningWidgetId(isLearning ? null : w.id)}
                        className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                          isLearning ? 'bg-amber-400 text-slate-950 animate-pulse' : 'bg-[#1a2336] text-purple-300'
                        }`}
                      >
                        {isLearning ? tr("Muovi MIDI…") : tr("MIDI Learn")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = activePanel.widgets.filter((x) => x.id !== w.id);
                          onSavePanelsMidi(
                            panels.map((p) => (p.id === activePanel.id ? { ...p, widgets: next } : p)),
                            midiDevices,
                          );
                        }}
                        className="p-1 text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div
                key={w.id}
                className="rounded-2xl border p-3 flex flex-col justify-between min-h-[110px] transition-all"
                style={{
                  background: `linear-gradient(180deg, ${w.color}28 0%, #0d121d 100%)`,
                  borderColor: `${w.color}66`,
                }}
              >
                <button
                  type="button"
                  onPointerDown={() => !editMode && executeWidget(w, undefined, true)}
                  onPointerUp={() => !editMode && w.kind === 'momentary' && executeWidget(w, undefined, false)}
                  className="flex-1 flex flex-col items-start justify-between w-full text-left cursor-pointer active:scale-[0.98]"
                >
                  <span className="text-[10px] font-mono-num text-slate-300/80">
                    {w.midiBinding ? `MIDI ${w.midiBinding}` : w.kind === 'momentary' ? 'HOLD' : 'BTN'}
                  </span>
                  <span className="text-sm sm:text-base font-extrabold text-white">{w.label}</span>
                </button>

                {editMode && (
                  <div className="flex items-center justify-between gap-1 pt-2 mt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setLearningWidgetId(isLearning ? null : w.id)}
                      className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                        isLearning ? 'bg-amber-400 text-slate-950 animate-pulse' : 'bg-[#1a2336] text-purple-300'
                      }`}
                    >
                      {isLearning ? tr("Premi MIDI…") : tr("MIDI Learn")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = activePanel.widgets.filter((x) => x.id !== w.id);
                        onSavePanelsMidi(
                          panels.map((p) => (p.id === activePanel.id ? { ...p, widgets: next } : p)),
                          midiDevices,
                        );
                      }}
                      className="p-1 text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
