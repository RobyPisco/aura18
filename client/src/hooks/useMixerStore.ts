import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BackingState,
  BandDevice,
  ChannelStripState,
  ClientWsMessage,
  CopyStripScope,
  CustomControlPanel,
  LightingState,
  MeterFrame,
  MidiDeviceProfile,
  MidiServerStatus,
  MixerState,
  MonitorBusConfig,
  MonitorConfigState,
  MonitorLayout,
  MonitorTemplate,
  RecorderStatus,
  SendTap,
  RecordingSession,
  SamplerState,
  ServerWsMessage,
  ShowState,
  StageCueMessage,
  StageLiveSync,
  Lang,
} from '@aura18/shared';

function getOrCreateDeviceId(): string {
  const key = 'aura18.deviceId.v1';
  try {
    let id = localStorage.getItem(key);
    if (!id) {
      id = `dev-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `dev-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function applyLocalPath(state: MixerState, stripId: string, path: string, value: unknown): MixerState {
  const cloneStrip = (s: ChannelStripState): ChannelStripState => {
    const copy = structuredClone(s);
    const parts = path.split('.');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let cur: any = copy;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] === undefined) return copy;
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
    return copy;
  };

  if (stripId === 'lr') return { ...state, lr: cloneStrip(state.lr) };
  if (stripId === 'aux') return { ...state, aux: cloneStrip(state.aux) };
  if (stripId.startsWith('ch/')) {
    return { ...state, channels: state.channels.map((c) => (c.id === stripId ? cloneStrip(c) : c)) };
  }
  if (stripId.startsWith('fxrtn/')) {
    return { ...state, fxReturns: state.fxReturns.map((c) => (c.id === stripId ? cloneStrip(c) : c)) };
  }
  if (stripId.startsWith('bus/')) {
    return { ...state, buses: state.buses.map((c) => (c.id === stripId ? cloneStrip(c) : c)) };
  }
  if (stripId.startsWith('dca/')) {
    return { ...state, dcas: state.dcas.map((c) => (c.id === stripId ? cloneStrip(c) : c)) };
  }
  return state;
}

export interface DiscoveredMixer {
  ip: string;
  name: string;
  model: string;
  firmware: string;
}

export function useMixerStore() {
  const [deviceId] = useState<string>(getOrCreateDeviceId);
  const [state, setState] = useState<MixerState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  /** Own changes that "Annulla" can undo (never other devices' ones) */
  const [undoCount, setUndoCount] = useState(0);
  const [undoLabel, setUndoLabel] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredMixer[]>([]);
  const [pendingDevicesCount, setPendingDevicesCount] = useState(0);
  const [show, setShow] = useState<ShowState | null>(null);
  const [sampler, setSampler] = useState<SamplerState | null>(null);
  const [lighting, setLighting] = useState<LightingState | null>(null);
  const [panels, setPanels] = useState<CustomControlPanel[]>([]);
  const [midiDevices, setMidiDevices] = useState<MidiDeviceProfile[]>([]);
  const [lastTriggeredPadId, setLastTriggeredPadId] = useState<{ id: string; seq: number } | null>(null);
  const [stageSync, setStageSync] = useState<StageLiveSync | null>(null);
  const [activeStageCue, setActiveStageCue] = useState<StageCueMessage | null>(null);
  const [recorderStatus, setRecorderStatus] = useState<RecorderStatus>({
    activeSessionId: null,
    recording: false,
    elapsedSec: 0,
    totalBytesWritten: 0,
  });
  const [recordingSessions, setRecordingSessions] = useState<RecordingSession[]>([]);
  const [monitorConfig, setMonitorConfig] = useState<MonitorConfigState | null>(null);
  /** Values AURA changed since the reference point ("Ripristina tutto") */
  const [sessionChanges, setSessionChanges] = useState(0);
  /** Backing tracks; receivedAt = local time of the update (device clocks differ from the server's) */
  /** MIDI sent by the PC (null: server too old / not told yet) */
  const [midiStatus, setMidiStatus] = useState<MidiServerStatus | null>(null);
  const [backing, setBacking] = useState<(BackingState & { receivedAt: number }) | null>(null);
  const [myDevice, setMyDevice] = useState<BandDevice | null>(null);
  const [isLocalhost, setIsLocalhost] = useState<boolean>(true);
  const [requirePin, setRequirePin] = useState<boolean>(true);
  const [authLoaded, setAuthLoaded] = useState<boolean>(false);
  /** Bumped after pairing so the WebSocket reconnects with the new session cookie */
  const [wsEpoch, setWsEpoch] = useState(0);
  const reconnect = useCallback(() => setWsEpoch((n) => n + 1), []);
  const metersRef = useRef<MeterFrame | null>(null);
  const meterListenersRef = useRef<Set<(frame: MeterFrame) => void>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const cueTimerRef = useRef<number | null>(null);

  useEffect(() => {
    fetch(`/api/auth/me?deviceId=${encodeURIComponent(deviceId)}`)
      .then((r) => r.json())
      .then((d) => {
        setIsLocalhost(Boolean(d.isLocalhost));
        setRequirePin(Boolean(d.requirePin));
        setMyDevice(d.device ?? null);
        setAuthLoaded(true);
      })
      .catch(() => setAuthLoaded(true));
  }, [deviceId]);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?deviceId=${encodeURIComponent(deviceId)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 1200);
        }
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as ServerWsMessage;
          if (msg.type === 'full_state') {
            setState(msg.state);
          } else if (msg.type === 'param_updated') {
            setState((prev) => (prev ? applyLocalPath(prev, msg.stripId, msg.path, msg.value) : prev));
          } else if (msg.type === 'mute_group_updated') {
            setState((prev) => {
              if (!prev) return prev;
              const mg = [...prev.muteGroups] as [boolean, boolean, boolean, boolean];
              mg[msg.index] = msg.active;
              return { ...prev, muteGroups: mg };
            });
          } else if (msg.type === 'fx_updated') {
            setState((prev) => (prev ? { ...prev, fxSlots: msg.fxSlots } : prev));
          } else if (msg.type === 'connection_updated') {
            setState((prev) => (prev ? { ...prev, connection: msg.connection } : prev));
          } else if (msg.type === 'meters') {
            metersRef.current = msg.data;
            for (const fn of meterListenersRef.current) fn(msg.data);
          } else if (msg.type === 'discovered') {
            setDiscovered(msg.mixers);
          } else if (msg.type === 'devices_updated') {
            setPendingDevicesCount(msg.pendingCount);
            if (!isLocalhost) {
              // Non-admin devices only receive their own entry: missing = removed by the engineer
              const mine = msg.devices.find((d) => d.id === deviceId);
              setMyDevice(mine ?? null);
            }
          } else if (msg.type === 'show_updated') {
            setShow(msg.show);
          } else if (msg.type === 'sampler_updated') {
            setSampler(msg.sampler);
          } else if (msg.type === 'trigger_pad') {
            setLastTriggeredPadId({ id: msg.padId, seq: Date.now() });
          } else if (msg.type === 'lighting_updated') {
            setLighting(msg.lighting);
          } else if (msg.type === 'panels_updated') {
            setPanels(msg.panels);
            setMidiDevices(msg.midiDevices);
          } else if (msg.type === 'stage_sync_updated') {
            setStageSync(msg.sync);
          } else if (msg.type === 'stage_cue_fired') {
            setActiveStageCue(msg.cue);
            if (cueTimerRef.current) clearTimeout(cueTimerRef.current);
            cueTimerRef.current = window.setTimeout(() => {
              setActiveStageCue(null);
            }, msg.cue.durationMs || 4200);
          } else if (msg.type === 'recorder_updated') {
            setRecorderStatus(msg.status);
            setRecordingSessions(msg.sessions);
          } else if (msg.type === 'monitor_config_updated') {
            setMonitorConfig(msg.config);
          } else if (msg.type === 'midi_status') {
            setMidiStatus(msg.status);
          } else if (msg.type === 'backing_state') {
            setBacking({ ...msg.state, receivedAt: Date.now() });
          } else if (msg.type === 'undo_status') {
            setUndoCount(msg.count);
            setUndoLabel(msg.label);
          } else if (msg.type === 'session_changes') {
            setSessionChanges(msg.count);
          } else if (msg.type === 'monitor_solo_updated') {
            setState((prev) => (prev ? { ...prev, monitorSolo: msg.monitorSolo } : prev));
          }
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (cueTimerRef.current) clearTimeout(cueTimerRef.current);
      wsRef.current?.close();
    };
  }, [deviceId, isLocalhost, wsEpoch]);

  const send = useCallback((msg: ClientWsMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const setParam = useCallback(
    (stripId: string, path: string, value: unknown, label?: string) => {
      setState((prev) => (prev ? applyLocalPath(prev, stripId, path, value) : prev));
      send({ type: 'set_param', stripId, path, value, label });
    },
    [send],
  );

  const setMuteGroup = useCallback(
    (index: number, active: boolean) => send({ type: 'set_mute_group', index, active }),
    [send],
  );

  const setFxParam = useCallback(
    (slotIndex: number, paramIndex: number, value: number) => {
      setState((prev) => {
        if (!prev) return prev;
        const fxSlots = prev.fxSlots.map((s, i) =>
          i === slotIndex ? { ...s, params: s.params.map((p, pi) => (pi === paramIndex ? value : p)) } : s,
        );
        return { ...prev, fxSlots };
      });
      send({ type: 'set_fx_param', slotIndex, paramIndex, value });
    },
    [send],
  );

  const setFxType = useCallback((slotIndex: number, typeId: number) => send({ type: 'set_fx_type', slotIndex, typeId }), [send]);
  const setFxInsert = useCallback((slotIndex: number, insert: boolean) => send({ type: 'set_fx_insert', slotIndex, insert }), [send]);
  const setFxInsertRoute = useCallback(
    (slotIndex: number, side: 'L' | 'R' | 'stereo', stripId: string | null) =>
      send({ type: 'set_fx_insert_route', slotIndex, side, stripId }),
    [send],
  );
  const setUsbMode = useCallback((usbMode: boolean) => send({ type: 'set_usb_mode', usbMode }), [send]);
  const setStereoLink = useCallback((kind: 'ch' | 'bus', oddIndex: number, linked: boolean) => send({ type: 'set_stereo_link', kind, oddIndex, linked }), [send]);
  const applyPreset = useCallback((stripId: string, presetId: string) => send({ type: 'apply_preset', stripId, presetId }), [send]);
  const runAutoGain = useCallback((stripIds: string[], targetPeak = 0.72) => send({ type: 'run_auto_gain', stripIds, targetPeak }), [send]);
  const applyFeedbackNotch = useCallback((targetStripId: string, freqHz: number, gainDb = -6) => send({ type: 'apply_feedback_notch', targetStripId, freqHz, gainDb }), [send]);
  const setAutomix = useCallback((on: boolean) => send({ type: 'set_automix', on }), [send]);
  const setAutoFxSpeech = useCallback((on: boolean) => send({ type: 'set_auto_fx_speech', on }), [send]);
  const planFx = useCallback(() => send({ type: 'plan_fx' }), [send]);

  const setRtaSource = useCallback(
    (stripId: string) => {
      setState((prev) => (prev ? { ...prev, rtaSource: stripId } : prev));
      send({ type: 'set_rta_source', stripId });
    },
    [send],
  );
  const setRtaPos = useCallback(
    (pos: 'pre' | 'post') => {
      setState((prev) => (prev ? { ...prev, rtaPos: pos } : prev));
      send({ type: 'set_rta_pos', pos });
    },
    [send],
  );

  const setMode = useCallback(
    (mode: 'demo' | 'live', ip?: string, syncDirection: 'pull' | 'push' = 'pull') =>
      send({ type: 'set_mode', mode, ip, syncDirection }),
    [send],
  );
  const syncMixerNow = useCallback(
    (direction: 'pull' | 'push') => send({ type: 'sync_mixer_now', direction }),
    [send],
  );
  const setRoutingPatch = useCallback(
    (target: 'aux' | 'usb' | 'p16' | 'main', index: number, src?: number, pos?: number) =>
      send({ type: 'set_routing_patch', target, index, src, pos }),
    [send],
  );
  const applyRoutingPreset = useCallback(
    (preset: 'live_default' | 'rec_post_eq' | 'iem_prefader') =>
      send({ type: 'apply_routing_preset', preset }),
    [send],
  );
  const discover = useCallback(() => send({ type: 'discover' }), [send]);
  const undo = useCallback(() => send({ type: 'undo' }), [send]);
  const resetAll = useCallback(() => send({ type: 'reset_all' }), [send]);
  const keepChanges = useCallback(() => send({ type: 'keep_changes' }), [send]);
  const backingPlay = useCallback((songId?: string, force?: boolean) => send({ type: 'backing_play', songId, force }), [send]);
  const backingStop = useCallback(() => send({ type: 'backing_stop' }), [send]);
  const backingRescan = useCallback(() => send({ type: 'backing_rescan' }), [send]);
  const backingRepeat = useCallback(() => send({ type: 'backing_repeat_announcement' }), [send]);
  const backingSettings = useCallback(
    (s: { announceNext?: boolean; announceLang?: Lang }) => send({ type: 'backing_settings', ...s }),
    [send],
  );

  const setServerMidi = useCallback((on: boolean) => send({ type: 'midi_settings', serverMidi: on }), [send]);

  const clearSolo = useCallback(() => send({ type: 'clear_solo' }), [send]);
  const setSoloLevel = useCallback((level: number) => send({ type: 'set_solo_level', level }), [send]);
  const setSoloConfig = useCallback(
    (patch: Partial<{ chMode: 'pfl' | 'afl'; busMode: 'pfl' | 'afl'; dim: boolean; mono: boolean }>) =>
      send({ type: 'set_solo_config', patch }),
    [send],
  );
  const setLinkCfg = useCallback(
    (patch: Partial<{ preamp: boolean; eq: boolean; dyn: boolean; fdrmute: boolean }>) =>
      send({ type: 'set_link_cfg', patch }),
    [send],
  );
  const tapTempo = useCallback((bpm: number) => send({ type: 'tap_tempo', bpm }), [send]);
  const copyStrip = useCallback(
    (fromId: string, toId: string, scope: CopyStripScope) => send({ type: 'copy_strip', fromId, toId, scope }),
    [send],
  );
  const cloneBusMix = useCallback(
    (fromBusIndex: number, toBusIndex: number) => send({ type: 'clone_bus_mix', fromBusIndex, toBusIndex }),
    [send],
  );
  const loadHwSnapshot = useCallback((slot: number) => send({ type: 'hw_snap_load', slot }), [send]);
  const saveHwSnapshot = useCallback(
    (slot: number, name: string) => send({ type: 'hw_snap_save', slot, name }),
    [send],
  );
  const sendStageSync = useCallback(
    (patch: Partial<StageLiveSync>) => send({ type: 'stage_sync', patch }),
    [send],
  );
  const sendStageCue = useCallback(
    (text: string, color?: 'amber' | 'cyan' | 'emerald' | 'rose', speak?: boolean) => send({ type: 'stage_cue', text, color, speak }),
    [send],
  );
  const setMonitorSolo = useCallback(
    (busIndex: number, stripId: string | null) => send({ type: 'monitor_solo', busIndex, stripId }),
    [send],
  );
  const setMonitorTap = useCallback(
    (busIndex: number, tap: SendTap) => send({ type: 'set_monitor_tap', busIndex, tap }),
    [send],
  );
  const setMonitorBusConfig = useCallback(
    (busIndex: number, patch: Partial<MonitorBusConfig>) => send({ type: 'set_monitor_bus_config', busIndex, patch }),
    [send],
  );
  const setMonitorLayout = useCallback(
    (busIndex: number, layout: MonitorLayout) => {
      // Optimistic: keep the UI snappy, the server echoes the stored layout back
      setMonitorConfig((prev) =>
        prev
          ? {
              ...prev,
              layouts: {
                ...prev.layouts,
                [deviceId]: { ...(prev.layouts[deviceId] ?? {}), [String(busIndex)]: layout },
              },
            }
          : prev,
      );
      send({ type: 'set_monitor_layout', busIndex, layout });
    },
    [send, deviceId],
  );
  const saveMonitorTemplate = useCallback(
    (template: MonitorTemplate) => send({ type: 'save_monitor_template', template }),
    [send],
  );
  const deleteMonitorTemplate = useCallback(
    (templateId: string) => send({ type: 'delete_monitor_template', templateId }),
    [send],
  );
  const assignMonitorTemplate = useCallback(
    (busIndex: number, templateId: string | null, apply: boolean) =>
      send({ type: 'assign_monitor_template', busIndex, templateId, apply }),
    [send],
  );
  const sendBinaryPcm = useCallback((packet: ArrayBuffer) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(packet);
    }
  }, []);

  const subscribeMeters = useCallback((fn: (frame: MeterFrame) => void) => {
    meterListenersRef.current.add(fn);
    return () => {
      meterListenersRef.current.delete(fn);
    };
  }, []);

  return {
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
    dismissStageCue: () => setActiveStageCue(null),
    recorderStatus,
    recordingSessions,
    setRecordingSessions,
    sendBinaryPcm,
    state,
    wsConnected,
    undoCount,
    undoLabel,
    discovered,
    metersRef,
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
  };
}
