import { MixerLinkIcon, mixerLinkLabel } from './MixerLinkIcon';
import React, { useEffect, useRef, useState } from 'react';
import {
  Wifi,
  WifiOff,
  Undo2,
  RotateCcw,
  Check,
  FolderOpen,
  Radio,
  Sparkles,
  Bot,
  ChevronDown,
  Layers,
  Users,
  Video,
  Wrench,
  Lock,
  Headphones,
  Activity,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { ConnectionStatus, Song } from '@aura18/shared';
import { ALL_VIEWS } from './ViewLauncherModal';

import { tr } from '@aura18/shared';
import { LanguagePicker } from './LanguagePicker';
export type ActiveTab =
  | 'mixer'
  | 'channel'
  | 'monitor'
  | 'stage'
  | 'sampler'
  | 'panel'
  | 'lighting'
  | 'soundcheck'
  | 'fx'
  | 'routing'
  | 'recorder'
  | 'analyzer';

interface TopBarProps {
  activeTab: ActiveTab;
  pinnedTabs: ActiveTab[];
  onSelectTab: (tab: ActiveTab) => void;
  onOpenLauncher: () => void;
  connection: ConnectionStatus;
  wsConnected: boolean;
  isRecordingUsb?: boolean;
  recordingElapsedSec?: number;
  muteGroups: [boolean, boolean, boolean, boolean];
  soloCount: number;
  soloLevel?: number;
  soloConfig?: { chMode: 'pfl' | 'afl'; busMode: 'pfl' | 'afl'; dim: boolean; mono: boolean };
  undoCount: number;
  /** What the next "Annulla" would undo (own changes only) */
  undoLabel: string | null;
  pendingDevicesCount: number;
  canManageDevices: boolean;
  selectedChannelName: string;
  activeSong: Song | null;
  onToggleMuteGroup: (idx: number) => void;
  onClearSolo: () => void;
  onSetSoloLevel?: (level: number) => void;
  onSetSoloConfig?: (
    patch: Partial<{ chMode: 'pfl' | 'afl'; busMode: 'pfl' | 'afl'; dim: boolean; mono: boolean }>,
  ) => void;
  onTapTempo: (bpm: number) => void;
  onLockScreen: () => void;
  onUndo: () => void;
  onResetAll: () => void;
  /** Values AURA changed since the reference point */
  sessionChanges: number;
  onKeepChanges: () => void;
  onOpenQuickDrawer: (drawer: 'monitor' | 'tuner') => void;
  onOpenAi: () => void;
  onOpenGoPro: () => void;
  onOpenSnapshots: () => void;
  onOpenProfiles: () => void;
  onOpenBandDevices: () => void;
  onOpenConnection: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  pinnedTabs,
  onSelectTab,
  onOpenLauncher,
  connection,
  wsConnected,
  isRecordingUsb = false,
  recordingElapsedSec = 0,
  muteGroups,
  soloCount,
  soloLevel = 0.75,
  soloConfig,
  undoCount,
  undoLabel,
  pendingDevicesCount,
  canManageDevices,
  selectedChannelName,
  activeSong,
  onToggleMuteGroup,
  onClearSolo,
  onSetSoloLevel,
  onSetSoloConfig,
  onTapTempo,
  onLockScreen,
  onUndo,
  onResetAll,
  sessionChanges,
  onKeepChanges,
  onOpenQuickDrawer,
  onOpenAi,
  onOpenGoPro,
  onOpenSnapshots,
  onOpenProfiles,
  onOpenBandDevices,
  onOpenConnection,
}) => {
  const [toolsOpen, setToolsOpen] = useState(false);
  const [tappedBpm, setTappedBpm] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const tapTimesRef = useRef<number[]>([]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const handleTap = () => {
    const now = performance.now();
    const recent = tapTimesRef.current.filter((t) => now - t < 2500);
    recent.push(now);
    if (recent.length > 5) recent.shift();
    tapTimesRef.current = recent;

    if (recent.length >= 2) {
      let sum = 0;
      for (let i = 1; i < recent.length; i++) sum += recent[i] - recent[i - 1];
      const avgMs = sum / (recent.length - 1);
      const bpm = Math.max(40, Math.min(240, Math.round(60000 / avgMs)));
      setTappedBpm(bpm);
      onTapTempo(bpm);
    }
  };

  const currentView = ALL_VIEWS.find((v) => v.id === activeTab) ?? ALL_VIEWS[0];
  const CurrentIcon = currentView.Icon;
  const isAudioConsoleView =
    activeTab === 'mixer' ||
    activeTab === 'channel' ||
    activeTab === 'fx' ||
    activeTab === 'routing' ||
    activeTab === 'recorder' ||
    activeTab === 'soundcheck' ||
    activeTab === 'analyzer';

  return (
    <header className="h-10 sm:h-13 shrink-0 px-1.5 sm:px-3 bg-[#0b0f17] border-b border-white/[0.08] flex items-center justify-between gap-1 sm:gap-2 select-none relative z-30">
      {/* LEFT: Brand + Bandimo-style View Selector Dropdown + Pinned Favorites */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        <div className="hidden sm:flex w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 via-blue-500 to-indigo-600 items-center justify-center shadow-[0_0_14px_rgba(6,182,212,0.4)] shrink-0">
          <Radio className="w-4 h-4 text-white" />
        </div>

        <button
          type="button"
          onClick={onOpenLauncher}
          className="h-7 sm:h-9 px-2 sm:px-3 rounded-lg sm:rounded-xl bg-[#131a29] hover:bg-[#192338] border border-white/15 flex items-center gap-1.5 sm:gap-2 cursor-pointer transition-all shrink-0 max-w-[165px] sm:max-w-none"
          style={{ boxShadow: `inset 0 -2px 0 ${currentView.accent}` }}
          title={tr("Apri il Menu completo delle Viste")}
        >
          <span style={{ color: currentView.accent }}>
            <CurrentIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </span>
          <span className="text-[11px] sm:text-sm font-bold text-white truncate">{currentView.label}</span>
          {activeTab === 'channel' && (
            <span className="hidden sm:inline text-[10px] font-mono-num text-cyan-300 bg-cyan-950/70 px-1.5 py-0.5 rounded">
              {selectedChannelName}
            </span>
          )}
          <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-400 shrink-0" />
        </button>

        {/* Starred Pinned Pills */}
        <div className="hidden lg:flex items-center gap-1 ml-1 pl-2 border-l border-white/10">
          {pinnedTabs.map((tabId) => {
            const meta = ALL_VIEWS.find((v) => v.id === tabId);
            if (!meta) return null;
            const Icon = meta.Icon;
            const active = activeTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => onSelectTab(tabId)}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all ${
                  active
                    ? 'bg-white/10 text-white border border-white/20'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent'
                }`}
                title={meta.label}
              >
                <span style={{ color: active ? meta.accent : undefined }}>
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="hidden xl:inline">
                  {meta.id === 'mixer'
                    ? tr("Mixer")
                    : meta.id === 'monitor'
                      ? tr("Monitor")
                      : meta.id === 'stage'
                        ? tr("Palco")
                        : meta.id === 'sampler'
                          ? tr("Pad")
                          : meta.label.split(' ')[0]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* CENTER: Clear Solo Alert + Mute Groups + Global Tap Tempo (or Active Song in Stage views) */}
      <div className="hidden md:flex items-center gap-2">
        {soloCount > 0 && (
          <button
            type="button"
            onClick={onClearSolo}
            className="h-8 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow-[0_0_16px_rgba(251,191,36,0.75)] animate-pulse cursor-pointer"
            title={tr("Spegni immediatamente tutti i SOLO attivi sul mixer")}
          >
            <Headphones className="w-3.5 h-3.5" />
            CLEAR SOLO ({soloCount})
          </button>
        )}

        {isAudioConsoleView ? (
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1 bg-[#070a10] px-2 py-1 rounded-xl border border-white/[0.07]">
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500 px-1">
                Mute
              </span>
              {muteGroups.map((active, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onToggleMuteGroup(idx)}
                  className={`w-7 h-6 rounded-md text-[10px] font-mono-num font-bold transition-all cursor-pointer border ${
                    active
                      ? 'bg-red-600 text-white border-red-400 shadow-[0_0_10px_rgba(239,68,68,0.6)]'
                      : 'bg-[#131926] text-slate-400 border-white/10 hover:text-white'
                  }`}
                  title={tr("Mute Group {v0}", { v0: idx + 1 })}
                >
                  M{idx + 1}
                </button>
              ))}
            </div>

            {/* Global Delay Tap Tempo Button (Mixing Station style!) */}
            <button
              type="button"
              onClick={handleTap}
              className="h-8 px-2.5 rounded-xl bg-[#121826] hover:bg-[#1a2438] active:scale-95 border border-purple-400/35 text-[11px] font-mono-num font-bold text-purple-200 flex items-center gap-1.5 cursor-pointer transition-transform"
              title={tr("Batti a tempo col dito per sincronizzare all'istante il Delay FX dell'XR18")}
            >
              <Activity className="w-3.5 h-3.5 text-purple-400" />
              <span>{tappedBpm ? `${tappedBpm} BPM` : 'TAP FX'}</span>
            </button>
          </div>
        ) : (
          activeSong && (
            <button
              type="button"
              onClick={() => onSelectTab('stage')}
              className="min-w-0 flex items-center gap-2 bg-[#070a10] hover:bg-[#0e1420] px-3 h-9 rounded-xl border border-white/10 text-xs cursor-pointer"
            >
              <span className="min-w-0 font-bold text-amber-300 truncate max-w-[220px]">
                ♪ {activeSong.title}
              </span>
              <span className="shrink-0 whitespace-nowrap font-mono-num text-[11px] text-cyan-300">
                {activeSong.key} · {activeSong.bpm} BPM
              </span>
            </button>
          )
        )}
      </div>

      {/* RIGHT: Quick Drawers, AI, Undo, Tools Menu (with Lock Screen) & Connection + UDP Ping */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isRecordingUsb && (
          <button
            type="button"
            onClick={() => onSelectTab('recorder')}
            className="h-8 px-2.5 rounded-xl bg-red-600/25 hover:bg-red-600/40 border border-red-400 text-red-200 text-[11px] font-mono-num font-extrabold flex items-center gap-1.5 animate-pulse cursor-pointer"
            title={tr("Registrazione multitraccia WAV in corso — clicca per aprire il Registratore")}
          >
            <span className="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_#ef4444]" />
            REC {Math.floor(recordingElapsedSec / 60)}:{String(Math.floor(recordingElapsedSec % 60)).padStart(2, '0')}
          </button>
        )}
        <div className="hidden sm:flex items-center rounded-xl overflow-hidden border border-white/10 bg-[#121826]">
          <button
            type="button"
            onClick={() => onOpenQuickDrawer('monitor')}
            className="h-8 px-2.5 text-[11px] font-semibold text-emerald-300 hover:bg-white/5 cursor-pointer border-r border-white/10"
            title={tr("Apri Mix Monitor rapido")}
          >
            {tr("Monitor")}
          </button>
          <button
            type="button"
            onClick={() => onOpenQuickDrawer('tuner')}
            className="h-8 px-2.5 text-[11px] font-semibold text-cyan-300 hover:bg-white/5 cursor-pointer"
            title={tr("Apri Accordatore rapido")}
          >
            {tr("Tuner")}
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenAi}
          className="hidden sm:flex h-7 sm:h-8 px-2 sm:px-2.5 rounded-lg sm:rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-xs font-bold text-cyan-200 items-center gap-1 cursor-pointer"
          title={tr("Assistente Fonico IA (Gemini)")}
        >
          <Bot className="w-3.5 h-3.5 text-cyan-300" />
          <span className="hidden xl:inline">{tr("IA")}</span>
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={undoCount === 0}
          className="h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg sm:rounded-xl bg-[#121826] border border-white/10 text-xs text-slate-300 hover:text-white disabled:opacity-30 flex items-center gap-1 cursor-pointer max-w-[230px]"
          title={
            undoLabel
              ? tr("Annulla: {undoLabel}\n(solo le tue modifiche, ne puoi annullare ancora {undoCount})", { undoLabel, undoCount })
              : tr("Niente da annullare")
          }
          aria-label={undoLabel ? tr("Annulla: {undoLabel}", { undoLabel }) : tr("Niente da annullare")}
        >
          <Undo2 className="w-3.5 h-3.5 shrink-0" />
          {undoLabel && <span className="hidden 2xl:inline truncate text-[11px]">{undoLabel}</span>}
          {undoCount > 0 && (
            <span className="text-[10px] font-mono-num text-cyan-300 shrink-0">{undoCount}</span>
          )}
        </button>

        {/* Fullscreen Toggle (essential on smartphones & tablets!) */}
        <button
          type="button"
          onClick={toggleFullscreen}
          className={`h-7 sm:h-8 px-1.5 sm:px-2 rounded-lg sm:rounded-xl border text-xs flex items-center justify-center cursor-pointer transition-all ${
            isFullscreen
              ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
              : 'bg-[#121826] border-white/10 text-slate-300 hover:text-white'
          }`}
          title={isFullscreen ? tr("Esci da Schermo Intero") : tr("Schermo Intero (nascondi barra browser)")}
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>

        {/* Compact Tools Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setToolsOpen((v) => !v)}
            className={`h-7 sm:h-8 px-1.5 sm:px-2.5 rounded-lg sm:rounded-xl border text-xs font-semibold flex items-center gap-1 cursor-pointer ${
              pendingDevicesCount > 0
                ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 animate-pulse'
                : 'bg-[#121826] border-white/10 text-slate-300 hover:text-white'
            }`}
            title={tr("Snapshots/.SCN, Band/QR, Blocco Schermo PIN, GoPro & Ripristino")}
          >
            <Wrench className="w-3.5 h-3.5" />
            {pendingDevicesCount > 0 && (
              <span className="px-1.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold">
                {pendingDevicesCount}
              </span>
            )}
          </button>

          {toolsOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setToolsOpen(false)} />
              <div className="absolute right-0 top-10 w-60 rounded-2xl bg-[#111726] border border-white/15 shadow-2xl p-1.5 z-50 flex flex-col gap-1">
                <LanguagePicker className="px-3 py-1.5" />
                <button
                  type="button"
                  onClick={() => {
                    setToolsOpen(false);
                    onOpenSnapshots();
                  }}
                  className="px-3 py-2 rounded-xl hover:bg-white/10 text-left text-xs font-semibold text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <Layers className="w-4 h-4 text-cyan-400" /> {tr("Snapshots, .SCN & HW XR18")}
                </button>
                {canManageDevices && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenProfiles();
                    }}
                    className="px-3 py-2 rounded-xl hover:bg-white/10 text-left text-xs font-semibold text-slate-200 flex items-center gap-2 cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 text-cyan-400" /> {tr("Profili (salva e carica la configurazione)")}
                  </button>
                )}
                {canManageDevices && (
                  <button
                    type="button"
                    onClick={() => {
                      setToolsOpen(false);
                      onOpenBandDevices();
                    }}
                    className="px-3 py-2 rounded-xl hover:bg-white/10 text-left text-xs font-semibold text-slate-200 flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-emerald-400" /> {tr("Band / QR & PIN")}
                    </span>
                    {pendingDevicesCount > 0 && (
                      <span className="px-1.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold">
                        {pendingDevicesCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setToolsOpen(false);
                    onOpenGoPro();
                  }}
                  className="px-3 py-2 rounded-xl hover:bg-white/10 text-left text-xs font-semibold text-slate-200 flex items-center gap-2 cursor-pointer"
                >
                  <Video className="w-4 h-4 text-red-400" /> {tr("Videocamere GoPro")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsOpen(false);
                    onLockScreen();
                  }}
                  className="px-3 py-2 rounded-xl hover:bg-white/10 text-left text-xs font-semibold text-amber-200 flex items-center gap-2 cursor-pointer"
                >
                  <Lock className="w-4 h-4 text-amber-400" /> {tr("Blocca Schermo (PIN)")}
                </button>
                <div className="h-px bg-white/10 my-0.5" />
                {onSetSoloLevel && onSetSoloConfig && (
                  <div className="px-3 py-2 rounded-xl bg-[#090d16] border border-white/10 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[10px] font-bold text-cyan-300 uppercase">
                      <span className="flex items-center gap-1">
                        <Headphones className="w-3 h-3" /> {tr("Cuffie / Solo XR18")}
                      </span>
                      <span className="font-mono-num">{Math.round(soloLevel * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={soloLevel}
                      onChange={(e) => onSetSoloLevel(parseFloat(e.target.value))}
                      className="w-full h-1.5 accent-amber-400"
                    />
                    <div className="grid grid-cols-2 gap-1 text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() =>
                          onSetSoloConfig({ chMode: (soloConfig?.chMode ?? 'pfl') === 'pfl' ? 'afl' : 'pfl' })
                        }
                        className="py-1 rounded bg-[#141c2e] border border-white/10 text-slate-200 cursor-pointer"
                      >
                        CH: {(soloConfig?.chMode ?? 'pfl').toUpperCase()}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSetSoloConfig({ busMode: (soloConfig?.busMode ?? 'afl') === 'pfl' ? 'afl' : 'pfl' })
                        }
                        className="py-1 rounded bg-[#141c2e] border border-white/10 text-slate-200 cursor-pointer"
                      >
                        BUS: {(soloConfig?.busMode ?? 'afl').toUpperCase()}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetSoloConfig({ dim: !(soloConfig?.dim ?? false) })}
                        className={`py-1 rounded border cursor-pointer ${
                          soloConfig?.dim
                            ? 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                            : 'bg-[#141c2e] text-slate-400 border-white/10'
                        }`}
                      >
                        {tr("DIM -20dB")}
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetSoloConfig({ mono: !(soloConfig?.mono ?? false) })}
                        className={`py-1 rounded border cursor-pointer ${
                          soloConfig?.mono
                            ? 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50'
                            : 'bg-[#141c2e] text-slate-400 border-white/10'
                        }`}
                      >
                        MONO
                      </button>
                    </div>
                  </div>
                )}
                <div className="h-px bg-white/10 my-0.5" />
                <button
                  type="button"
                  disabled={sessionChanges === 0}
                  onClick={() => {
                    setToolsOpen(false);
                    onResetAll();
                  }}
                  className="px-3 py-2 rounded-xl hover:bg-amber-500/15 text-left text-xs font-semibold text-amber-300 flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent"
                  title={tr("Rimette sul mixer i valori di partenza di tutto quello che AURA ha cambiato")}
                >
                  <RotateCcw className="w-4 h-4" /> {tr("Ripristina tutto")}
                  <span className="ml-auto font-normal text-slate-400">
                    {sessionChanges === 0 ? tr("nessuna modifica") : `${sessionChanges} ${sessionChanges === 1 ? 'modifica' : 'modifiche'}`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={sessionChanges === 0}
                  onClick={() => {
                    setToolsOpen(false);
                    onKeepChanges();
                  }}
                  className="px-3 py-2 rounded-xl hover:bg-white/5 text-left text-xs font-semibold text-slate-200 flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent"
                  title={tr("Le modifiche fatte finora diventano il nuovo punto di partenza")}
                >
                  <Check className="w-4 h-4" /> {tr("Mantieni modifiche")}
                </button>
              </div>
            </>
          )}
        </div>

        {/* XR18 Connection Pill + Live UDP Ping / Loss */}
        <button
          type="button"
          onClick={onOpenConnection}
          className={`h-7 sm:h-8 px-1.5 sm:px-2.5 rounded-lg sm:rounded-xl text-xs font-semibold flex items-center gap-1 sm:gap-1.5 border cursor-pointer transition-all ${
            !wsConnected
              ? 'bg-red-950/60 border-red-500/40 text-red-300'
              : connection.mode === 'live'
                ? connection.connected
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                  : 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                : 'bg-indigo-950/60 border-indigo-400/40 text-indigo-200 hover:border-indigo-400/70'
          }`}
          title={
            connection.mode === 'live'
              ? tr("XR18 Live via {v0} · Ping UDP: {v1} ms · Perdita pacchetti: {v2}%", { v0: mixerLinkLabel(connection.linkType, connection.linkInterface), v1: connection.pingMs ?? '—', v2: connection.packetLossPct ?? 0 })
              : tr("Modalità Simulatore Demo XR18 (Clicca per connettere il mixer reale)")
          }
        >
          {!wsConnected ? (
            <WifiOff className="w-3.5 h-3.5" />
          ) : connection.mode === 'demo' ? (
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
          ) : (
            <MixerLinkIcon linkType={connection.linkType} />
          )}
          <span className="hidden md:inline max-w-[110px] truncate">
            {!wsConnected ? tr("Offline") : connection.mode === 'demo' ? tr("Demo XR18") : connection.mixerName}
          </span>
          {wsConnected && connection.mode === 'live' && connection.pingMs !== undefined && (
            <span
              className={`hidden lg:inline text-[10px] font-mono-num px-1 rounded ${
                (connection.packetLossPct ?? 0) > 5 || connection.pingMs > 60
                  ? 'bg-amber-500/25 text-amber-200'
                  : 'bg-emerald-500/20 text-emerald-200'
              }`}
            >
              {connection.pingMs}ms
              {(connection.packetLossPct ?? 0) > 0 ? ` · -${connection.packetLossPct}%` : ''}
            </span>
          )}
          <span
            className={`w-2 h-2 rounded-full ${
              !wsConnected
                ? 'bg-red-500'
                : connection.mode === 'demo'
                  ? 'bg-cyan-400 shadow-[0_0_6px_#22d3ee]'
                  : connection.connected
                    ? 'bg-emerald-400 shadow-[0_0_6px_#34d399]'
                    : 'bg-amber-400 animate-pulse'
            }`}
          />
        </button>
      </div>
    </header>
  );
};
