import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { X, Headphones } from 'lucide-react';
import type { LightingState, StageCueMessage } from '@aura18/shared';
import { deviceBuses } from '@aura18/shared';
import { useMixerStore } from './hooks/useMixerStore';
import { TopBar, type ActiveTab } from './components/TopBar';
import { ViewLauncherModal } from './components/ViewLauncherModal';
import { MixerView } from './components/MixerView';
import { ChannelDetailView } from './components/ChannelDetailView';
import type { StripSubSection } from './components/ChannelStripCard';
import { MonitorMixView } from './components/MonitorMixView';
import { StageView } from './components/StageView';
import { ConnectionModal } from './components/ConnectionModal';
import { SnapshotModal } from './components/SnapshotModal';
import { ProfilesModal } from './components/ProfilesModal';
import { BandDevicesModal } from './components/BandDevicesModal';
import { AiAssistantModal } from './components/AiAssistantModal';
import { GoProModal, type GoProCam } from './components/GoProModal';
import { LockScreenModal } from './components/LockScreenModal';
import { PairingScreen } from './components/PairingScreen';
import { ConnectionBanner } from './components/ConnectionBanner';

import { tr } from '@aura18/shared';
// Lazy-load secondary views so smartphones & older iPads boot Monitor/Mixer/Leggio in milliseconds
const SamplerView = lazy(() => import('./components/SamplerView').then((m) => ({ default: m.SamplerView })));
const ControlPanelView = lazy(() => import('./components/ControlPanelView').then((m) => ({ default: m.ControlPanelView })));
const LightingView = lazy(() => import('./components/LightingView').then((m) => ({ default: m.LightingView })));
const SoundcheckView = lazy(() => import('./components/SoundcheckView').then((m) => ({ default: m.SoundcheckView })));
const FxRackView = lazy(() => import('./components/FxRackView').then((m) => ({ default: m.FxRackView })));
const RoutingView = lazy(() => import('./components/RoutingView').then((m) => ({ default: m.RoutingView })));
const RecorderView = lazy(() => import('./components/RecorderView').then((m) => ({ default: m.RecorderView })));
const AnalyzerTunerView = lazy(() => import('./components/AnalyzerTunerView').then((m) => ({ default: m.AnalyzerTunerView })));

const DEFAULT_PINNED: ActiveTab[] = ['mixer', 'monitor', 'stage', 'lighting'];
const PINNED_KEY = 'aura18.pinnedTabs.v1';

function loadPinnedTabs(): ActiveTab[] {
  try {
    const raw = localStorage.getItem(PINNED_KEY);
    return raw ? (JSON.parse(raw) as ActiveTab[]) : DEFAULT_PINNED;
  } catch {
    return DEFAULT_PINNED;
  }
}

function resolveInitialTab(): ActiveTab {
  const params = new URLSearchParams(window.location.search);
  const v = params.get('view');
  // 'tracks' was the old Sequence page: the backing tracks now live on the Stage view
  if (v === 'stand' || v === 'prompter' || v === 'setlist' || v === 'tracks') return 'stage';
  if (v === 'light') return 'lighting';
  if (
    v === 'mixer' ||
    v === 'channel' ||
    v === 'monitor' ||
    v === 'stage' ||
    v === 'sampler' ||
    v === 'panel' ||
    v === 'lighting' ||
    v === 'soundcheck' ||
    v === 'fx' ||
    v === 'routing' ||
    v === 'recorder' ||
    v === 'analyzer'
  ) {
    return v;
  }
  return 'mixer';
}

const StageCueOverlay: React.FC<{ cue: StageCueMessage | null; onDismiss: () => void }> = ({
  cue,
  onDismiss,
}) => {
  if (!cue) return null;
  const palette =
    cue.color === 'rose'
      ? 'bg-rose-600 border-rose-200 text-white shadow-[0_0_50px_rgba(225,29,72,0.85)]'
      : cue.color === 'cyan'
        ? 'bg-cyan-500 border-cyan-100 text-slate-950 shadow-[0_0_50px_rgba(6,182,212,0.85)]'
        : cue.color === 'emerald'
          ? 'bg-emerald-500 border-emerald-100 text-slate-950 shadow-[0_0_50px_rgba(16,185,129,0.85)]'
          : 'bg-amber-400 border-amber-100 text-slate-950 shadow-[0_0_50px_rgba(251,191,36,0.85)]';

  return (
    <div
      onClick={onDismiss}
      className="fixed inset-x-4 top-16 z-[90] flex justify-center pointer-events-auto cursor-pointer"
    >
      <div
        className={`px-8 py-4 rounded-3xl border-4 font-black text-2xl sm:text-4xl tracking-wide text-center uppercase animate-bounce ${palette}`}
      >
        {cue.text}
      </div>
    </div>
  );
};

export const App: React.FC = () => {
  const {
    deviceId,
    reconnect,
    isLocalhost,
    requirePin,
    authLoaded,
    myDevice,
    setMyDevice,
    pendingDevicesCount,
    show,
    setShow,
    sampler,
    setSampler,
    lighting,
    setLighting,
    panels,
    midiDevices,
    setPanels,
    setMidiDevices,
    lastTriggeredPadId,
    stageSync,
    activeStageCue,
    dismissStageCue,
    recorderStatus,
    recordingSessions,
    setRecordingSessions,
    sendBinaryPcm,
    state,
    wsConnected,
    link,
    retryConnection,
    commandNotice,
    dismissCommandNotice,
    undoCount,
    undoLabel,
    discovered,
    subscribeMeters,
    setParam,
    setMuteGroup,
    setFxParam,
    setFxType,
    setFxInsert,
    setFxInsertRoute,
    setUsbMode,
    setStereoLink,
    applyPreset,
    runAutoGain,
    applyFeedbackNotch,
    setAutomix,
    setAutoFxSpeech,
    planFx,
    setRtaSource,
    setRtaPos,
    setMode,
    syncMixerNow,
    setRoutingPatch,
    applyRoutingPreset,
    discover,
    undo,
    resetAll,
    keepChanges,
    sessionChanges,
    backing,
    backingPlay,
    backingStop,
    backingResume,
    backingRescan,
    backingRepeat,
    backingSettings,
    midiStatus,
    setServerMidi,
    clearSolo,
    setSoloLevel,
    setSoloConfig,
    setLinkCfg,
    tapTempo,
    copyStrip,
    cloneBusMix,
    loadHwSnapshot,
    saveHwSnapshot,
    sendStageSync,
    sendStageCue,
    monitorConfig,
    setMonitorSolo,
    setMonitorTap,
    setMonitorBusConfig,
    setMonitorLayout,
    saveMonitorTemplate,
    deleteMonitorTemplate,
    assignMonitorTemplate,
  } = useMixerStore();

  const [activeTab, setActiveTab] = useState<ActiveTab>(resolveInitialTab);
  const [musicianTab, setMusicianTab] = useState<'monitor' | 'stage'>('monitor');
  const [pinnedTabs, setPinnedTabs] = useState<ActiveTab[]>(loadPinnedTabs);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [clipboardStrip, setClipboardStrip] = useState<{ id: string; name: string } | null>(null);
  const [selectedStripId, setSelectedStripId] = useState<string>('ch/12');
  const [initialSubTab, setInitialSubTab] = useState<StripSubSection | undefined>(undefined);
  const [connModalOpen, setConnModalOpen] = useState(false);
  const [snapModalOpen, setSnapModalOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [bandModalOpen, setBandModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [goProModalOpen, setGoProModalOpen] = useState(false);
  const [cams, setCams] = useState<GoProCam[]>([]);
  const [autoHiLight, setAutoHiLight] = useState(true);
  const [quickDrawer, setQuickDrawer] = useState<'monitor' | 'tuner' | null>(null);
  const prevSongIdRef = useRef<string | null>(null);

  // On the main PC, when AURA starts without a mixer connected, open the mixer search right
  // away (once per page load) instead of silently sitting in demo mode.
  const askedForMixerRef = useRef(false);
  const connectionMode = state?.connection.mode;
  useEffect(() => {
    if (askedForMixerRef.current || !isLocalhost || !connectionMode) return;
    askedForMixerRef.current = true;
    if (connectionMode === 'demo') {
      setConnModalOpen(true);
      discover();
    }
  }, [isLocalhost, connectionMode, discover]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (launcherOpen) setLauncherOpen(false);
        else if (quickDrawer) setQuickDrawer(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickDrawer, launcherOpen]);

  useEffect(() => {
    const curId = show?.activeSongId ?? null;
    if (prevSongIdRef.current && curId && prevSongIdRef.current !== curId && autoHiLight) {
      cams.forEach((c) => {
        if (c.recording && c.sendCommand) {
          c.sendCommand(new Uint8Array([0x01, 0x18])).catch(() => {});
        }
      });
      setCams((prev) =>
        prev.map((c) => (c.recording ? { ...c, hiLights: c.hiLights + 1 } : c)),
      );
    }
    prevSongIdRef.current = curId;
  }, [show?.activeSongId, autoHiLight]);

  const togglePin = (tab: ActiveTab) => {
    setPinnedTabs((prev) => {
      const next = prev.includes(tab)
        ? prev.filter((t) => t !== tab)
        : [...prev.slice(-4), tab];
      localStorage.setItem(PINNED_KEY, JSON.stringify(next));
      return next;
    });
  };

  const patchLighting = async (patch: Partial<LightingState>) => {
    setLighting((prev) => (prev ? { ...prev, ...patch } : prev));
    const r = await fetch('/api/lighting', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const d = await r.json();
    if (d.lighting) setLighting(d.lighting);
  };

  const selectedStrip = useMemo(() => {
    if (!state) return null;
    if (selectedStripId === 'lr') return state.lr;
    if (selectedStripId === 'aux') return state.aux;
    return (
      state.channels.find((c) => c.id === selectedStripId) ??
      state.fxReturns.find((c) => c.id === selectedStripId) ??
      state.buses.find((c) => c.id === selectedStripId) ??
      state.dcas.find((c) => c.id === selectedStripId) ??
      state.channels[0]
    );
  }, [state, selectedStripId]);

  const soloCount = useMemo(() => {
    if (!state) return 0;
    return [
      ...state.channels,
      state.aux,
      ...state.fxReturns,
      ...state.buses,
      ...state.dcas,
      state.lr,
    ].filter((s) => s.solo).length;
  }, [state]);

  const activeSong = useMemo(() => {
    if (!show) return null;
    return show.songs.find((s) => s.id === show.activeSongId) ?? show.songs[0] ?? null;
  }, [show]);

  const handleSelectStrip = (
    stripId: string,
    openChannelView = false,
    subTab?: StripSubSection,
  ) => {
    setSelectedStripId(stripId);
    setRtaSource(stripId);
    if (subTab) setInitialSubTab(subTab);
    if (openChannelView) setActiveTab('channel');
  };

  const connectionBanner = (
    <ConnectionBanner link={link} notice={commandNotice} onRetry={retryConnection} onDismissNotice={dismissCommandNotice} />
  );

  const loadingScreen = (
    <div className="h-[100dvh] w-full bg-[#090b10] flex flex-col items-center justify-center gap-3 text-slate-300">
      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400 to-indigo-600 animate-pulse" />
      <div className="text-sm font-semibold tracking-widest uppercase">{tr("Connessione ad AURA 18…")}</div>
    </div>
  );

  if (!authLoaded) return loadingScreen;

  // Before the mixer data: the server only sends it to approved devices, so a new phone must
  // see the PIN screen right away instead of waiting forever.
  if (!isLocalhost && myDevice?.status !== 'approved') {
    return (
      <PairingScreen
        deviceId={deviceId}
        requirePin={requirePin}
        existingDevice={myDevice}
        onRegistered={(dev) => {
          setMyDevice(dev);
          reconnect();
        }}
      />
    );
  }

  if (!state || !selectedStrip) return loadingScreen;

  /** Who may start/stop the backing tracks: the main PC, engineers/admins, devices allowed by the admin */
  const canControlBacking =
    isLocalhost || myDevice?.role === 'admin' || myDevice?.role === 'engineer' || myDevice?.canControlBacking === true;

  if (!isLocalhost && (myDevice?.role === 'monitor_bus' || myDevice?.role === 'monitor_all')) {
    return (
      <div className="h-[100dvh] w-full flex flex-col bg-[#080a10] text-slate-100 overflow-hidden relative">
        <StageCueOverlay cue={activeStageCue} onDismiss={dismissStageCue} />
        {connectionBanner}
        {musicianTab === 'monitor' || !show ? (
          <MonitorMixView
            state={state}
            deviceId={deviceId}
            monitorConfig={monitorConfig}
            onMonitorSolo={setMonitorSolo}
            onSetLayout={setMonitorLayout}
            allowedBuses={deviceBuses(myDevice) ?? undefined}
            allowedChannels={myDevice.allowedChannels}
            deviceName={myDevice.name}
            onOpenStage={show ? () => setMusicianTab('stage') : undefined}
            subscribeMeters={subscribeMeters}
            onChangeParam={setParam}
          />
        ) : (
          <div className="flex-1 flex flex-col min-h-0 relative">
            <button
              type="button"
              onClick={() => setMusicianTab('monitor')}
              className="fixed bottom-3 right-3 z-50 px-3 py-2 rounded-xl bg-emerald-500 text-slate-950 font-extrabold text-xs shadow-[0_0_20px_rgba(16,185,129,0.55)] border border-emerald-200 flex items-center gap-1.5 cursor-pointer active:scale-95"
              title={tr("Torna al tuo Monitor Mix personale")}
            >
              <Headphones className="w-4 h-4" />
              {tr("Monitor")}
            </button>
            <StageView
              backing={backing}              canControlBacking={canControlBacking}              onBackingPlay={backingPlay}              onBackingStop={backingStop}              onBackingResume={backingResume}              onBackingRescan={backingRescan}              link={link}              show={show}
              isLocalhost={false}
              stageSync={stageSync}
              onSendStageSync={sendStageSync}
              onSendStageCue={sendStageCue}
              onRefreshShow={setShow}
            />
          </div>
        )}
      </div>
    );
  }

  const canManageDevices = isLocalhost || myDevice?.role === 'admin';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-[#090b10] text-slate-100 overflow-hidden relative">
      <StageCueOverlay cue={activeStageCue} onDismiss={dismissStageCue} />
      {connectionBanner}

      <TopBar
        activeTab={activeTab}
        pinnedTabs={pinnedTabs}
        onSelectTab={setActiveTab}
        onOpenLauncher={() => setLauncherOpen(true)}
        connection={state.connection}
        wsConnected={wsConnected}
        isRecordingUsb={recorderStatus.recording}
        recordingElapsedSec={recorderStatus.elapsedSec}
        muteGroups={state.muteGroups}
        soloCount={soloCount}
        soloLevel={state.soloLevel}
        soloConfig={state.soloConfig}
        undoCount={undoCount}
        undoLabel={undoLabel}
        pendingDevicesCount={pendingDevicesCount}
        canManageDevices={canManageDevices}
        selectedChannelName={selectedStrip.name}
        activeSong={activeSong}
        onToggleMuteGroup={(idx) => setMuteGroup(idx, !state.muteGroups[idx])}
        onClearSolo={clearSolo}
        onSetSoloLevel={setSoloLevel}
        onSetSoloConfig={setSoloConfig}
        onTapTempo={tapTempo}
        onLockScreen={() => setLockOpen(true)}
        onUndo={undo}
        sessionChanges={sessionChanges}
        onResetAll={() => {
          if (
            window.confirm(
              sessionChanges === 1
                ? tr("Rimettere sul mixer i valori di partenza? Annulla 1 modifica fatta da AURA dall'ultimo collegamento o dall'ultimo \"Mantieni modifiche\". Le modifiche fatte da altre app restano.")
                : tr("Rimettere sul mixer i valori di partenza? Annulla {n} modifiche fatte da AURA dall'ultimo collegamento o dall'ultimo \"Mantieni modifiche\". Le modifiche fatte da altre app restano.", { n: sessionChanges }),
            )
          ) {
            resetAll();
          }
        }}
        onKeepChanges={keepChanges}
        onOpenQuickDrawer={(d) => setQuickDrawer((cur) => (cur === d ? null : d))}
        onOpenAi={() => setAiModalOpen(true)}
        onOpenGoPro={() => setGoProModalOpen(true)}
        onOpenSnapshots={() => setSnapModalOpen(true)}
        onOpenProfiles={() => setProfilesOpen(true)}
        onOpenBandDevices={() => setBandModalOpen(true)}
        onOpenConnection={() => setConnModalOpen(true)}
      />

      {activeTab === 'mixer' && (
        <MixerView
          state={state}
          selectedStripId={selectedStrip.id}
          subscribeMeters={subscribeMeters}
          onSelectStrip={handleSelectStrip}
          onChangeParam={setParam}
        />
      )}

      {activeTab === 'channel' && (
        <ChannelDetailView
          state={state}
          strip={selectedStrip}
          initialSubTab={initialSubTab}
          clipboardStrip={clipboardStrip}
          onCopyStrip={setClipboardStrip}
          onPasteStrip={copyStrip}
          onCloneBusMix={cloneBusMix}
          subscribeMeters={subscribeMeters}
          onSelectStrip={(id) => handleSelectStrip(id, false)}
          onSetRtaSource={setRtaSource}
          onSetRtaPos={setRtaPos}
          onChangeParam={setParam}
          onSetStereoLink={setStereoLink}
          onSetLinkCfg={setLinkCfg}
        />
      )}

      {activeTab === 'monitor' && (
        <MonitorMixView state={state} deviceId={deviceId} monitorConfig={monitorConfig} onMonitorSolo={setMonitorSolo} onSetLayout={setMonitorLayout} isEngineer onSetMonitorTap={setMonitorTap} onSaveTemplate={saveMonitorTemplate} onDeleteTemplate={deleteMonitorTemplate} onAssignTemplate={assignMonitorTemplate} onSetBusConfig={setMonitorBusConfig} subscribeMeters={subscribeMeters} onChangeParam={setParam} />
      )}

      {activeTab === 'stage' && show && (
        <StageView
          backing={backing}          canControlBacking={canControlBacking}          onBackingPlay={backingPlay}          onBackingStop={backingStop}          onBackingResume={backingResume}          onBackingRescan={backingRescan}          link={link}          show={show}
          isLocalhost={isLocalhost}
          stageSync={stageSync}
          onSendStageSync={sendStageSync}
          onSendStageCue={sendStageCue}
          onRefreshShow={setShow}
        />
      )}

      <Suspense
        fallback={
          <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
            {tr("Caricamento modulo…")}
          </div>
        }
      >
        {activeTab === 'sampler' && sampler && (
          <SamplerView
            sampler={sampler}
            isLocalhost={isLocalhost}
            lastTriggeredPadId={lastTriggeredPadId}
            onUpdateSampler={setSampler}
          />
        )}

        {activeTab === 'panel' && (
          <ControlPanelView
            state={state}
            show={show}
            lighting={lighting}
            panels={panels}
            midiDevices={midiDevices}
            midiStatus={midiStatus}
            onSetServerMidi={setServerMidi}
            onSavePanelsMidi={async (nextPanels, nextMidi) => {
              setPanels(nextPanels);
              setMidiDevices(nextMidi);
              await fetch('/api/panels', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ panels: nextPanels, midiDevices: nextMidi }),
              });
            }}
            onChangeParam={setParam}
            onToggleMuteGroup={(idx) => setMuteGroup(idx, !state.muteGroups[idx])}
            onPatchLighting={patchLighting}
            onRefreshShow={setShow}
          />
        )}

        {activeTab === 'lighting' && lighting && (
          <LightingView
            lighting={lighting}
            subscribeMeters={subscribeMeters}
            onPatchLighting={patchLighting}
          />
        )}

        {activeTab === 'soundcheck' && (
          <SoundcheckView
            state={state}
            subscribeMeters={subscribeMeters}
            onRunAutoGain={runAutoGain}
            onApplyPreset={applyPreset}
            onApplyFeedbackNotch={applyFeedbackNotch}
            onSetAutomix={setAutomix}
            onSetAutoFxSpeech={setAutoFxSpeech}
            onChangeParam={setParam}
          />
        )}

        {activeTab === 'fx' && (
          <FxRackView
            state={state}
            subscribeMeters={subscribeMeters}
            onSetRtaSource={setRtaSource}
            onSetRtaPos={setRtaPos}
            onSetFxParam={setFxParam}
            onSetFxType={setFxType}
            onSetFxInsert={setFxInsert}
            onSetFxInsertRoute={setFxInsertRoute}
            onPlanFx={planFx}
            onChangeParam={setParam}
          />
        )}

        {activeTab === 'routing' && (
          <RoutingView
            state={state}
            onSetUsbMode={setUsbMode}
            onSetRoutingPatch={setRoutingPatch}
            onApplyRoutingPreset={applyRoutingPreset}
            onOpenRecorder={() => setActiveTab('recorder')}
            onChangeParam={setParam}
          />
        )}

        {activeTab === 'recorder' && (
          <RecorderView
            state={state}
            recorderStatus={recorderStatus}
            sessions={recordingSessions}
            onUpdateSessions={setRecordingSessions}
            onSendBinaryPcm={sendBinaryPcm}
            onSetUsbMode={setUsbMode}
          />
        )}

        {activeTab === 'analyzer' && (
          <AnalyzerTunerView
            state={state}
            subscribeMeters={subscribeMeters}
            onSetRtaSource={setRtaSource}
            onChangeParam={setParam}
          />
        )}
      </Suspense>

      {quickDrawer && (
        <div className="fixed inset-x-0 bottom-0 h-[62vh] z-40 bg-[#0b0f18] border-t-2 border-cyan-400/50 shadow-[0_-18px_40px_rgba(0,0,0,0.85)] flex flex-col">
          <div className="h-9 shrink-0 px-4 bg-[#111726] border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-bold text-cyan-300">
              {quickDrawer === 'monitor' ? tr("Mix Monitor al volo") : tr("Accordatore & Spettro al volo")}
            </span>
            <button
              type="button"
              onClick={() => setQuickDrawer(null)}
              className="px-2.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-xs text-white flex items-center gap-1 cursor-pointer"
            >
              {tr("Torna alla vista (Esc)")} <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {quickDrawer === 'monitor' ? (
              <MonitorMixView state={state} deviceId={deviceId} monitorConfig={monitorConfig} onMonitorSolo={setMonitorSolo} onSetLayout={setMonitorLayout} isEngineer onSetMonitorTap={setMonitorTap} onSaveTemplate={saveMonitorTemplate} onDeleteTemplate={deleteMonitorTemplate} onAssignTemplate={assignMonitorTemplate} onSetBusConfig={setMonitorBusConfig} subscribeMeters={subscribeMeters} onChangeParam={setParam} />
            ) : (
              <Suspense fallback={null}>
                <AnalyzerTunerView
                  state={state}
                  subscribeMeters={subscribeMeters}
                  onSetRtaSource={setRtaSource}
                  onChangeParam={setParam}
                />
              </Suspense>
            )}
          </div>
        </div>
      )}

      <ViewLauncherModal
        open={launcherOpen}
        activeTab={activeTab}
        pinnedTabs={pinnedTabs}
        pendingDevicesCount={pendingDevicesCount}
        canManageDevices={canManageDevices}
        onClose={() => setLauncherOpen(false)}
        onSelectTab={setActiveTab}
        onTogglePin={togglePin}
        onOpenSnapshots={() => setSnapModalOpen(true)}
        onOpenBandDevices={() => setBandModalOpen(true)}
        onOpenGoPro={() => setGoProModalOpen(true)}
      />

      <ConnectionModal
        open={connModalOpen}
        onClose={() => setConnModalOpen(false)}
        connection={state.connection}
        discovered={discovered}
        onSetMode={setMode}
        onSyncNow={syncMixerNow}
        onDiscover={discover}
      />

      <SnapshotModal
        open={snapModalOpen}
        hwSnapshots={state.hwSnapshots ?? []}
        activeHwSnapshot={state.activeHwSnapshot}
        onLoadHwSnapshot={loadHwSnapshot}
        onSaveHwSnapshot={saveHwSnapshot}
        onClose={() => setSnapModalOpen(false)}
      />

      {profilesOpen && <ProfilesModal onClose={() => setProfilesOpen(false)} />}

      <BandDevicesModal open={bandModalOpen} onClose={() => setBandModalOpen(false)} state={state} />

      <GoProModal
        open={goProModalOpen}
        onClose={() => setGoProModalOpen(false)}
        cams={cams}
        setCams={setCams}
        autoHiLightOnSongChange={autoHiLight}
        setAutoHiLightOnSongChange={setAutoHiLight}
      />

      <AiAssistantModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onApplyChanges={(changes) => {
          for (const ch of changes) {
            setParam(ch.stripId, ch.path, ch.value, tr("IA: {summary}", { summary: tr(ch.humanSummary) }));
          }
        }}
      />

      <LockScreenModal
        open={lockOpen}
        connection={state.connection}
        activeSong={activeSong}
        subscribeMeters={subscribeMeters}
        onUnlock={() => setLockOpen(false)}
      />
    </div>
  );
};
