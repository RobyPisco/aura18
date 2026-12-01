import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ChannelStripState,
  type MeterFrame,
  type MixerState,
  type MonitorBusConfig,
  type MonitorConfigState,
  type MonitorLayout,
  type MonitorSoloState,
  type MonitorTemplate,
  type SendTap,
  XR18_COLORS,
  dbToFader,
  faderToDb,
  formatDb,
  getMonitorBusRules,
  groupLevel,
  moveGroup,
  stripDisplayName, tr } from '@aura18/shared';
import { BookOpen, Layers, Lock, Maximize2, Minimize2, Minus, SlidersHorizontal, Star } from 'lucide-react';
import { ChannelIcon } from './ChannelIcon';
import { MonitorFader } from './monitor/MonitorFader';
import { MonitorMixSettings } from './monitor/MonitorMixSettings';
import { IemTemplatesPanel } from './monitor/IemTemplatesPanel';

/** Legacy (pre-server) per-browser layout keys, migrated once to the server */
const LEGACY_HIDDEN_KEY = 'aura18.monitorHidden.v1';
const LEGACY_ORDER_KEY = 'aura18.monitorOrder.v1';

/** "Più me" / "Meno me" step in dB (always a cut, never a boost) */
const ME_STEP_DB = 2;

/* Stage palette: graphite neutrals, the mixer's own channel colors carry the identity */
const C = {
  bg: '#141519',
  surface: '#1c1e23',
  raised: '#23252b',
  line: 'rgba(255,255,255,0.07)',
  text: '#edeef0',
  muted: '#8b8f98',
  mute: '#e5484d',
  solo: '#f5b83d',
};

/** Pan as musicians say it: C, S 30 (sinistra), D 30 (destra) */
export const panText = (v: number) => {
  const n = Math.round((v - 0.5) * 200);
  return n === 0 ? 'C' : n < 0 ? `S ${-n}` : `D ${n}`;
};

const PORTRAIT_PHONE = '(max-width: 700px) and (orientation: portrait)';
const SHORT_SCREEN = '(max-height: 520px)';
const WIDE_SCREEN = '(min-width: 900px)';

function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = () => setMatch(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [query]);
  return match;
}

interface MonitorMixViewProps {
  state: MixerState;
  /** This device's id: personal layouts are stored on the server per device and per bus */
  deviceId: string;
  monitorConfig: MonitorConfigState | null;
  /** Engineer/Admin controls (pickup point, protection from song snapshots) */
  isEngineer?: boolean;
  onMonitorSolo: (busIndex: number, stripId: string | null) => void;
  onSetLayout: (busIndex: number, layout: MonitorLayout) => void;
  onSetMonitorTap?: (busIndex: number, tap: SendTap) => void;
  onSetBusConfig?: (busIndex: number, patch: Partial<MonitorBusConfig>) => void;
  /** Engineer: IEM templates */
  onSaveTemplate?: (t: MonitorTemplate) => void;
  onDeleteTemplate?: (id: string) => void;
  onAssignTemplate?: (busIndex: number, templateId: string | null, apply: boolean) => void;
  /** Mixes (bus 0..5) this device may control. One = locked to it; undefined = all six */
  allowedBuses?: number[];
  /** Optional channel whitelist set by Admin for this musician */
  allowedChannels?: string[];
  deviceName?: string;
  /** Optional switcher to open Lyrics/Music Stand for locked musician phones */
  onOpenStage?: () => void;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onChangeParam: (stripId: string, path: string, value: unknown, label?: string) => void;
}

export const MonitorMixView: React.FC<MonitorMixViewProps> = ({
  state,
  deviceId,
  monitorConfig,
  isEngineer = false,
  onMonitorSolo,
  onSetLayout,
  onSetMonitorTap,
  onSetBusConfig,
  onSaveTemplate,
  onDeleteTemplate,
  onAssignTemplate,
  allowedBuses,
  allowedChannels,
  deviceName,
  onOpenStage,
  subscribeMeters,
  onChangeParam,
}) => {
  const [busIdx, setBusIdx] = useState<number>(allowedBuses?.[0] ?? 0);
  const busChoices = allowedBuses ?? state.buses.map((_, i) => i);
  const [meters, setMeters] = useState<MeterFrame | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(document.fullscreenElement));
  const rows = useMediaQuery(PORTRAIT_PHONE);
  const short = useMediaQuery(SHORT_SCREEN);
  const wide = useMediaQuery(WIDE_SCREEN);

  useEffect(() => {
    // If the engineer changes this device's mixes, stay on one it may still control
    if (allowedBuses?.length && !allowedBuses.includes(busIdx)) setBusIdx(allowedBuses[0]);
  }, [allowedBuses, busIdx]);

  useEffect(() => subscribeMeters(setMeters), [subscribeMeters]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  };

  // Keep the phone screen on while the mix is open (Screen Wake Lock API)
  useEffect(() => {
    let sentinel: { release?: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    const request = async () => {
      try {
        if (nav.wakeLock) sentinel = await nav.wakeLock.request('screen');
      } catch {
        // not allowed (e.g. battery saver): the screen just follows system settings
      }
    };
    request();
    const onVis = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      sentinel?.release?.().catch(() => {});
    };
  }, []);

  // One-time migration of the old per-browser layout (localStorage) to the server
  const migratedRef = useRef(false);
  useEffect(() => {
    if (!monitorConfig || migratedRef.current) return;
    migratedRef.current = true;
    if (monitorConfig.layouts[deviceId]) return;
    try {
      const hidden = JSON.parse(localStorage.getItem(LEGACY_HIDDEN_KEY) ?? '{}') as Record<string, string[]>;
      const order = JSON.parse(localStorage.getItem(LEGACY_ORDER_KEY) ?? '{}') as Record<string, string[]>;
      for (const b of new Set([...Object.keys(hidden), ...Object.keys(order)])) {
        onSetLayout(Number(b), { order: order[b] ?? [], hidden: hidden[b] ?? [] });
      }
      localStorage.removeItem(LEGACY_HIDDEN_KEY);
      localStorage.removeItem(LEGACY_ORDER_KEY);
    } catch {
      // ignore corrupted legacy data
    }
  }, [monitorConfig, deviceId, onSetLayout]);

  // IEM template of this bus: what the musician sees and may touch (the engineer sees it all)
  const busTemplate = monitorConfig?.templates?.find((t) => t.id === monitorConfig.buses[busIdx]?.templateId);
  const rules = isEngineer ? null : getMonitorBusRules(monitorConfig, busIdx);
  const canEdit = (stripId: string) => !rules?.editable || rules.editable.includes(stripId);
  const canMoreMe = !rules || rules.canMoreMe;
  const masterLocked = Boolean(rules && !rules.canMaster);

  // Personal layout, or the template's starting layout until the musician customizes it
  const layout: MonitorLayout = monitorConfig?.layouts[deviceId]?.[String(busIdx)] ?? {
    order: busTemplate?.order ?? [],
    hidden: [],
    me: busTemplate?.me ?? [],
  };
  const me = canMoreMe ? (layout.me ?? []) : [];
  const busConfig = monitorConfig?.buses[busIdx];
  const soloState = state.monitorSolo?.[busIdx] ?? null;
  const activeBus = state.buses[busIdx] ?? state.buses[0];
  const mixName = activeBus.name?.trim() || `Bus ${busIdx + 1}`;
  // Per-channel pan exists on the XR18 only on the odd bus of a stereo-linked pair
  const stereo = Boolean(activeBus.stereoLink) && busIdx % 2 === 0;

  const busTap = useMemo<SendTap | null>(() => {
    const taps = new Set(state.channels.map((c) => c.sends?.[busIdx]?.tap));
    return taps.size === 1 ? ([...taps][0] ?? null) : null;
  }, [state.channels, busIdx]);

  const colorOf = useCallback(
    (s: ChannelStripState) => s.customColor || XR18_COLORS[s.color]?.hex || '#94a3b8',
    [],
  );

  // Sources: 16 channels + Aux 17/18 + 4 FX returns, filtered by the admin whitelist
  const allSources = useMemo(() => {
    const base = [...state.channels, state.aux, ...state.fxReturns];
    return base.filter(
      (s) => (!allowedChannels?.length || allowedChannels.includes(s.id)) && (!rules?.visible || rules.visible.includes(s.id)),
    );
  }, [state.channels, state.aux, state.fxReturns, allowedChannels, rules?.visible]);

  // Musician's order, with their own channels pinned on top
  const orderedSources = useMemo(() => {
    const map = new Map(allSources.map((s) => [s.id, s]));
    const out: ChannelStripState[] = [];
    for (const id of layout.order) {
      const s = map.get(id);
      if (s) {
        out.push(s);
        map.delete(id);
      }
    }
    out.push(...map.values());
    return out;
  }, [allSources, layout.order]);

  const visibleSources = useMemo(() => {
    const shown = orderedSources.filter((s) => !layout.hidden.includes(s.id) && s.sends?.[busIdx]);
    return [...shown.filter((s) => me.includes(s.id)), ...shown.filter((s) => !me.includes(s.id))];
  }, [orderedSources, layout.hidden, me, busIdx]);

  const getMeter = (s: ChannelStripState) => {
    if (!meters) return 0;
    if (s.kind === 'ch') return meters.ch[s.index - 1] ?? 0;
    if (s.kind === 'aux') return Math.max(meters.aux[0], meters.aux[1]);
    if (s.kind === 'fxrtn') return meters.fxrtn[s.index - 1] ?? 0;
    return 0;
  };

  /**
   * In-ear practice: neither button ever raises the overall level (ear fatigue, clipping).
   * "Più me" lowers everything else, "Meno me" lowers the musician's own channels.
   */
  const lowerSends = (which: 'others' | 'mine', label: string) => {
    for (const s of allSources) {
      const snd = s.sends?.[busIdx];
      if (!snd || !canEdit(s.id) || me.includes(s.id) !== (which === 'mine')) continue;
      const db = faderToDb(snd.level);
      if (!Number.isFinite(db)) continue; // already at -oo
      onChangeParam(s.id, `sends.${busIdx}.level`, dbToFader(db - ME_STEP_DB), `${s.name} ${label}`);
    }
  };
  const moreMe = () => (me.length ? lowerSends('others', tr('più me')) : setSettingsOpen(true));
  const lessMe = () => lowerSends('mine', tr('meno me'));

  // Personal groups that still have at least one visible-able member on this bus
  const groups = (layout.groups ?? [])
    .map((g) => ({ ...g, sources: allSources.filter((s) => g.members.includes(s.id) && s.sends?.[busIdx] && canEdit(s.id)) }))
    .filter((g) => g.sources.length > 0);

  /**
   * Member levels frozen when a group drag starts. Every step of the drag is computed from this
   * snapshot (never from the live values, which arrive back from the server late and out of
   * order during a fast drag), so the balance inside the group cannot drift.
   */
  const groupDragBase = useRef(new Map<string, number[]>());
  const startGroupGesture = (g: { id: string; sources: ChannelStripState[] }) =>
    groupDragBase.current.set(g.id, g.sources.map((s) => s.sends![busIdx].level));
  const endGroupGesture = (g: { id: string }) => groupDragBase.current.delete(g.id);

  const moveGroupTo = (g: { id: string; name: string; sources: ChannelStripState[] }, target: number) => {
    const live = g.sources.map((s) => s.sends![busIdx].level);
    const base = groupDragBase.current.get(g.id) ?? live;
    const next = moveGroup(base, target);
    g.sources.forEach((s, i) => {
      if (next[i] !== live[i]) onChangeParam(s.id, `sends.${busIdx}.level`, next[i], tr("{name} (gruppo)", { name: g.name }));
    });
  };

  const isUserMuted = (s: ChannelStripState) =>
    soloState ? soloState.restore[s.id] === false : !s.sends![busIdx].on;

  const toggleGroupMute = (g: { name: string; sources: ChannelStripState[] }) => {
    const allMuted = g.sources.every(isUserMuted);
    for (const s of g.sources) {
      if (isUserMuted(s) !== !allMuted) onChangeParam(s.id, `sends.${busIdx}.on`, allMuted, `${g.name} mute`);
    }
  };

  const groupProps = (g: (typeof groups)[number]) => ({
    name: g.name,
    memberNames: g.sources.map((s) => stripDisplayName(s)).join(', '),
    level: groupLevel(g.sources.map((s) => s.sends![busIdx].level)),
    meter: Math.max(0, ...g.sources.map(getMeter)),
    muted: g.sources.every(isUserMuted),
    onMove: (v: number) => moveGroupTo(g, v),
    onGestureStart: () => startGroupGesture(g),
    onGestureEnd: () => endGroupGesture(g),
    onToggleMute: () => toggleGroupMute(g),
  });

  const soloName = soloState ? stripDisplayName(allSources.find((s) => s.id === soloState.stripId)) : '';

  const iconBtn = 'w-11 h-11 shrink-0 rounded-xl flex items-center justify-center cursor-pointer hover:bg-white/5';

  const title = (
    <>
      {busChoices.length > 1 ? (
        <select
          value={busIdx}
          onChange={(e) => setBusIdx(Number(e.target.value))}
          aria-label={tr("Mix da controllare")}
          className="max-w-full bg-transparent text-[19px] font-semibold leading-tight truncate cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded"
          style={{ color: C.text }}
        >
          {busChoices.map((i) => (
            <option key={i} value={i} style={{ background: C.surface }}>
              {state.buses[i]?.name?.trim() || tr("Bus {v0}", { v0: i + 1 })}
            </option>
          ))}
        </select>
      ) : (
        <h1 className="text-[19px] font-semibold leading-tight truncate">{mixName}</h1>
      )}
      <p className="text-[13px] truncate" style={{ color: C.muted }}>
        {tr("Bus")} {busIdx + 1}
        {activeBus.stereoLink ? tr(", in-ear stereo") : ''}
        {deviceName && !short ? `, ${deviceName}` : ''}
      </p>
    </>
  );

  const actions = (
    <>
      {onOpenStage && (
        <button
          type="button"
          onClick={onOpenStage}
          aria-label={tr("Testi e accordi")}
          className={short ? iconBtn : 'h-11 shrink-0 px-3 rounded-xl flex items-center gap-1.5 text-[14px] font-medium cursor-pointer hover:bg-white/5'}
          style={{ background: C.raised }}
        >
          <BookOpen className="w-5 h-5" />
          {!short && tr("Testi")}
        </button>
      )}
      {isEngineer && onSaveTemplate && !short && (
        <button
          type="button"
          onClick={() => setTemplatesOpen(true)}
          className="h-11 shrink-0 px-3 rounded-xl flex items-center gap-1.5 text-[14px] font-medium cursor-pointer hover:bg-white/5"
          style={{ background: C.raised }}
        >
          {tr("Modelli in-ear")}
          {busTemplate && (
            <span className="text-[12px] font-normal truncate max-w-[110px]" style={{ color: C.muted }}>
              ({busTemplate.name})
            </span>
          )}
        </button>
      )}
      <button
        type="button"
        onClick={() => setSettingsOpen(true)}
        aria-label={tr("Impostazioni del mix")}
        className={iconBtn}
        style={{ background: C.raised }}
      >
        <SlidersHorizontal className="w-5 h-5" />
      </button>
      <button
        type="button"
        onClick={toggleFullscreen}
        aria-label={isFullscreen ? tr("Esci da schermo intero") : tr("Schermo intero")}
        className={iconBtn}
        style={{ background: C.raised }}
      >
        {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
      </button>
    </>
  );

  const master = (
    <>
      <div className="flex-1 min-w-0">
        <MonitorFader
          orientation="horizontal"
          value={activeBus.fader}
          onChange={(v) => onChangeParam(activeBus.id, 'fader', v, `${mixName} volume`)}
          meter={meters?.bus?.[busIdx] ?? 0}
          color="#d8dbe0"
          label={tr("Volume di {mixName}", { mixName })}
          inactive={!activeBus.on}
          locked={masterLocked}
          size={short ? 44 : 48}
        />
      </div>
      <span className="w-14 shrink-0 text-right text-[17px] font-semibold tabular-nums">{formatDb(activeBus.fader)}</span>
      <button
        type="button"
        onClick={() => onChangeParam(activeBus.id, 'on', !activeBus.on, `${mixName} mute`)}
        disabled={masterLocked}
        aria-pressed={!activeBus.on}
        aria-label={tr("Mute di tutto il mix {mixName}", { mixName })}
        className={`${short ? 'h-11' : 'h-12'} shrink-0 px-3.5 rounded-xl text-[15px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
        style={!activeBus.on ? { background: C.mute, color: '#fff' } : { background: C.raised, color: C.text }}
      >
        Mute
      </button>
    </>
  );

  const meControls = !canMoreMe ? null : (
    <>
      <button
        type="button"
        onClick={moreMe}
        aria-label={me.length ? tr("Più me: abbassa gli altri canali di {ME_STEP_DB} dB", { ME_STEP_DB }) : tr("Scegli i tuoi canali")}
        title={me.length ? tr("Abbassa di {ME_STEP_DB} dB tutti gli altri canali del tuo mix", { ME_STEP_DB }) : undefined}
        className="h-11 shrink-0 pl-3 pr-4 rounded-xl flex items-center gap-2 text-[15px] font-semibold cursor-pointer active:scale-[0.98] transition-transform"
        style={{ background: me.length ? '#2b2a22' : C.raised, color: me.length ? C.solo : C.text }}
      >
        <Star className="w-4.5 h-4.5" fill={me.length ? 'currentColor' : 'none'} />
        {me.length ? tr("Più me") : short ? tr("I tuoi canali") : tr("Scegli i tuoi canali")}
      </button>
      {me.length > 0 && (
        <button
          type="button"
          onClick={lessMe}
          title={tr("Abbassa di {ME_STEP_DB} dB i tuoi canali", { ME_STEP_DB })}
          className="h-11 shrink-0 px-3.5 rounded-xl flex items-center gap-1.5 text-[15px] font-semibold cursor-pointer hover:bg-white/5 active:scale-[0.98] transition-transform"
          style={{ background: C.raised, color: C.text }}
        >
          <Minus className="w-4.5 h-4.5" aria-hidden />
          {tr("Meno me")}
        </button>
      )}
    </>
  );
  return (
    <div className="flex-1 flex flex-col min-h-0 select-none" style={{ background: C.bg, color: C.text }}>
      {/* Header: whose mix, its volume, "Più me". One row on short (landscape phone) screens. */}
      <header
        className={`shrink-0 px-3 border-b ${short ? 'py-2 flex items-center gap-2' : 'pt-2.5 pb-3 flex flex-col gap-2.5'}`}
        style={{ borderColor: C.line }}
      >
        {short ? (
          <>
            <div className="w-32 shrink-0 min-w-0">{title}</div>
            {master}
            {meControls}
            {actions}
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">{title}</div>
              {actions}
            </div>
            {wide ? (
              <div className="flex items-center gap-2.5">
                {master}
                <span className="w-px h-8 shrink-0 mx-1" style={{ background: C.line }} />
                {meControls}
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2.5">{master}</div>
                <div className="flex items-center gap-2">
                  {meControls}
                  {me.length > 0 && (
                    <span className="text-[13px] truncate" style={{ color: C.muted }}>
                      {tr("Più me abbassa gli altri di")} {ME_STEP_DB} dB
                    </span>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </header>

      {soloState && (
        <button
          type="button"
          onClick={() => onMonitorSolo(busIdx, null)}
          className="shrink-0 h-11 px-3 flex items-center justify-between text-[15px] font-semibold cursor-pointer"
          style={{ background: C.solo, color: '#1a1408' }}
        >
          <span className="truncate">{tr("Ascolti solo")} {soloName}</span>
          <span className="shrink-0 underline underline-offset-2">{tr("Torna al mix")}</span>
        </button>
      )}

      {visibleSources.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-[15px]" style={{ color: C.muted }}>
            {tr("Tutti i canali sono nascosti.")}
          </p>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="h-11 px-4 rounded-xl text-[15px] font-semibold cursor-pointer"
            style={{ background: C.raised }}
          >
            {tr("Scegli i canali da vedere")}
          </button>
        </div>
      ) : rows ? (
        <ul className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1">
          {groups.map((g) => (
            <GroupRow key={g.id} {...groupProps(g)} />
          ))}
          {visibleSources.map((src) => (
            <ChannelRow
              key={src.id}
              src={src}
              busIdx={busIdx}
              color={colorOf(src)}
              meter={getMeter(src)}
              mine={me.includes(src.id)}
              soloState={soloState}
              stereo={stereo}
              locked={!canEdit(src.id)}
              onChangeParam={onChangeParam}
            />
          ))}
        </ul>
      ) : (
        <div className="flex-1 min-h-0 flex items-stretch gap-1.5 p-2 overflow-x-auto overflow-y-hidden">
          {groups.map((g) => (
            <GroupStrip key={g.id} {...groupProps(g)} />
          ))}
          {groups.length > 0 && <span className="w-px shrink-0 my-3" style={{ background: C.line }} />}
          {visibleSources.map((src) => (
            <ChannelStrip
              key={src.id}
              src={src}
              busIdx={busIdx}
              color={colorOf(src)}
              meter={getMeter(src)}
              mine={me.includes(src.id)}
              soloState={soloState}
              stereo={stereo}
              locked={!canEdit(src.id)}
              onChangeParam={onChangeParam}
            />
          ))}
        </div>
      )}

      {templatesOpen && onSaveTemplate && onDeleteTemplate && onAssignTemplate && (
        <IemTemplatesPanel
          state={state}
          monitorConfig={monitorConfig}
          onSave={onSaveTemplate}
          onDelete={onDeleteTemplate}
          onAssign={onAssignTemplate}
          onClose={() => setTemplatesOpen(false)}
        />
      )}

      {settingsOpen && (
        <MonitorMixSettings
          mixName={mixName}
          sources={orderedSources.filter((s) => s.sends?.[busIdx])}
          layout={layout}
          colorOf={colorOf}
          onSetLayout={(l) => onSetLayout(busIdx, l)}
          onClose={() => setSettingsOpen(false)}
          canStar={canMoreMe}
          canGroup={canEdit}
          isEngineer={isEngineer}
          busTap={busTap}
          busConfig={busConfig}
          onSetTap={onSetMonitorTap ? (t) => onSetMonitorTap(busIdx, t) : undefined}
          onSetBusConfig={onSetBusConfig ? (p) => onSetBusConfig(busIdx, p) : undefined}
        />
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */

interface ChannelProps {
  src: ChannelStripState;
  busIdx: number;
  color: string;
  meter: number;
  mine: boolean;
  soloState: MonitorSoloState | null;
  /** Stereo in-ear mix: show the per-channel pan */
  stereo: boolean;
  /** IEM template: visible but not editable by this musician */
  locked: boolean;
  onChangeParam: MonitorMixViewProps['onChangeParam'];
}

/** Shared mute/solo logic: during a Solo the real send is off for the others, so show the
 *  musician's own Mute (what comes back when Solo is released) and dim the silenced ones. */
function useChannelState({ src, busIdx, soloState }: Pick<ChannelProps, 'src' | 'busIdx' | 'soloState'>) {
  const send = src.sends![busIdx];
  const userMuted = soloState ? soloState.restore[src.id] === false : !send.on;
  const isSoloed = soloState?.stripId === src.id;
  const silenced = (Boolean(soloState) && !isSoloed && !send.on) || userMuted;
  return { send, userMuted, isSoloed, silenced };
}

/** Channel mute in the musician's own mix (no Solo on purpose: the user removed it) */
const MuteButton: React.FC<ChannelProps & { userMuted: boolean; className?: string; compact?: boolean }> = ({
  src,
  busIdx,
  userMuted,
  onChangeParam,
  locked,
  className = '',
  compact = false,
}) => (
  <button
    type="button"
    disabled={locked}
    onClick={() => onChangeParam(src.id, `sends.${busIdx}.on`, userMuted, `${src.name} mute`)}
    aria-pressed={userMuted}
    aria-label={`Mute ${stripDisplayName(src)}`}
    className={`rounded-xl font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
      compact ? 'w-full h-10 text-[13px]' : 'h-11 min-w-[64px] px-3 text-[14px]'
    } ${className}`}
    style={userMuted ? { background: C.mute, color: '#fff' } : { background: C.raised, color: '#b4b8c0' }}
  >
    Mute
  </button>
);

const NameLabel: React.FC<{
  src: ChannelStripState;
  color: string;
  mine: boolean;
  className?: string;
  wrap?: boolean;
  locked?: boolean;
}> = ({
  src,
  color,
  mine,
  className = '',
  wrap = false,
  locked = false,
}) => {
  const icons = (
    <>
      {locked && <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: C.muted }} aria-label={tr("Regolato dal fonico")} />}
      {mine && <Star className="w-3.5 h-3.5 shrink-0" style={{ color: C.solo }} fill="currentColor" aria-label={tr("Tuo canale")} />}
      {src.icon && src.icon !== 'none' && (
        <span style={{ color }} className="shrink-0">
          <ChannelIcon icon={src.icon} className="w-4 h-4" />
        </span>
      )}
    </>
  );
  if (wrap) {
    // Strips: icons on their own line so the name gets the full width (two lines max)
    return (
      <span className={`flex flex-col items-center gap-0.5 min-w-0 ${className}`}>
        <span className="flex items-center gap-1 h-4">{icons}</span>
        <span className="w-full line-clamp-2 text-center leading-tight [overflow-wrap:anywhere]">{stripDisplayName(src)}</span>
      </span>
    );
  }
  return (
    <span className={`flex items-center gap-1.5 min-w-0 ${className}`}>
      {icons}
      <span className="truncate">{stripDisplayName(src)}</span>
    </span>
  );
};
/** Portrait phone: one row per channel, wide horizontal fader */
const ChannelRow: React.FC<ChannelProps> = (props) => {
  const { src, busIdx, color, meter, mine, onChangeParam } = props;
  const { send, userMuted, isSoloed, silenced } = useChannelState(props);
  return (
    <li
      className="relative mx-2 my-1 pl-4 pr-2 pt-2 pb-2 rounded-2xl flex flex-col gap-1.5"
      style={{
        background: isSoloed ? '#2b2718' : C.surface,
        boxShadow: isSoloed ? `inset 0 0 0 1.5px ${C.solo}` : undefined,
      }}
    >
      <span className="absolute left-0 top-2.5 bottom-2.5 w-[5px] rounded-r-full" style={{ background: color }} />
      <div className="flex items-baseline gap-2">
        <NameLabel src={src} color={color} mine={mine} locked={props.locked} className={`flex-1 text-[16px] font-semibold ${silenced ? 'opacity-50' : ''}`} />
        <span className="text-[15px] font-medium tabular-nums" style={{ color: silenced ? C.muted : C.text }}>
          {formatDb(send.level)}
        </span>
      </div>
      <div className="flex items-center gap-1.5">
        <div className="flex-1 min-w-0">
          <MonitorFader
            orientation="horizontal"
            value={send.level}
            onChange={(v) => onChangeParam(src.id, `sends.${busIdx}.level`, v, tr("{name} nel mix", { name: src.name }))}
            meter={meter}
            color={color}
            label={tr("{v0} nel tuo mix", { v0: stripDisplayName(src) })}
        locked={props.locked}
            inactive={silenced}
            size={44}
          />
        </div>
        <MuteButton {...props} userMuted={userMuted} />
      </div>
      {props.stereo && (
        <div className="flex items-center gap-2 pr-[70px]">
          <span className="w-9 text-[13px]" style={{ color: C.muted }}>
            Pan
          </span>
          <div className="flex-1 min-w-0">
            <MonitorFader
              orientation="horizontal"
              value={send.pan}
              onChange={(v) => onChangeParam(src.id, `sends.${busIdx}.pan`, v, `${src.name} pan`)}
              color={color}
              label={tr("Pan di {v0}", { v0: stripDisplayName(src) })}
        locked={props.locked}
              detent={0.5}
              bipolar
              valueText={panText}
              size={26}
            />
          </div>
          <span className="w-10 text-right text-[13px] tabular-nums" style={{ color: C.muted }}>
            {panText(send.pan)}
          </span>
        </div>
      )}
    </li>
  );
};

/** Landscape phone / tablet: vertical strips */
const ChannelStrip: React.FC<ChannelProps> = (props) => {
  const { src, busIdx, color, meter, mine, onChangeParam } = props;
  const { send, userMuted, isSoloed, silenced } = useChannelState(props);
  return (
    <div
      className="flex-1 min-w-[84px] max-w-[132px] h-full rounded-2xl p-1.5 flex flex-col gap-1.5"
      style={{
        background: isSoloed ? '#2b2718' : C.surface,
        boxShadow: isSoloed ? `inset 0 0 0 1.5px ${C.solo}` : `inset 0 3px 0 ${color}`,
      }}
    >
      <div className="pt-1">
        <MuteButton {...props} userMuted={userMuted} compact />
      </div>
      <div className="flex-1 min-h-0 flex justify-center py-1">
        <MonitorFader
          orientation="vertical"
          value={send.level}
          onChange={(v) => onChangeParam(src.id, `sends.${busIdx}.level`, v, tr("{name} nel mix", { name: src.name }))}
          meter={meter}
          color={color}
          label={tr("{v0} nel tuo mix", { v0: stripDisplayName(src) })}
        locked={props.locked}
          inactive={silenced}
          size={46}
        />
      </div>
      {props.stereo && (
        <div className="flex flex-col gap-0.5">
          <MonitorFader
            orientation="horizontal"
            value={send.pan}
            onChange={(v) => onChangeParam(src.id, `sends.${busIdx}.pan`, v, `${src.name} pan`)}
            color={color}
            label={tr("Pan di {v0}", { v0: stripDisplayName(src) })}
        locked={props.locked}
            detent={0.5}
            bipolar
            valueText={panText}
            size={24}
          />
          <span className="text-center text-[12px] tabular-nums" style={{ color: C.muted }}>
            Pan {panText(send.pan)}
          </span>
        </div>
      )}
      <span className="text-center text-[14px] font-medium tabular-nums" style={{ color: silenced ? C.muted : C.text }}>
        {formatDb(send.level)}
      </span>
      <NameLabel
        src={src}
        color={color}
        mine={mine}
        locked={props.locked}
        wrap
        className={`justify-center text-[13px] font-semibold px-0.5 pb-1 min-h-[2.5em] ${silenced ? 'opacity-50' : ''}`}
      />
    </div>
  );
};

/* ------------------------------------------------------------------------- */

interface GroupViewProps {
  name: string;
  memberNames: string;
  level: number;
  meter: number;
  muted: boolean;
  onMove: (v: number) => void;
  onGestureStart: () => void;
  onGestureEnd: () => void;
  onToggleMute: () => void;
}

const GROUP_COLOR = '#c9ccd3';

const GroupMuteButton: React.FC<{ name: string; muted: boolean; onToggle: () => void; className?: string }> = ({
  name,
  muted,
  onToggle,
  className = '',
}) => (
  <button
    type="button"
    onClick={onToggle}
    aria-pressed={muted}
    aria-label={tr("Mute del gruppo {name}", { name })}
    className={`h-11 min-w-[54px] px-2 rounded-xl text-[14px] font-semibold cursor-pointer ${className}`}
    style={muted ? { background: C.mute, color: '#fff' } : { background: C.raised, color: '#b4b8c0' }}
  >
    Mute
  </button>
);

/** Portrait phone: a personal group (moves all its channels, keeping their balance) */
const GroupRow: React.FC<GroupViewProps> = ({ name, memberNames, level, meter, muted, onMove, onGestureStart, onGestureEnd, onToggleMute }) => (
  <li
    className="relative mx-2 my-1 pl-4 pr-2 pt-2 pb-2 rounded-2xl flex flex-col gap-1.5"
    style={{ background: '#202228', boxShadow: `inset 0 0 0 1px ${C.line}` }}
  >
    <span className="absolute left-0 top-2.5 bottom-2.5 w-[5px] rounded-r-full" style={{ background: GROUP_COLOR }} />
    <div className="flex items-baseline gap-2 min-w-0">
      <span className="flex items-center gap-1.5 min-w-0 flex-1">
        <Layers className="w-4 h-4 shrink-0" style={{ color: GROUP_COLOR }} aria-hidden />
        <span className="text-[16px] font-semibold truncate">{name}</span>
        <span className="text-[13px] truncate" style={{ color: C.muted }}>
          {memberNames}
        </span>
      </span>
      <span className="text-[15px] font-medium tabular-nums">{formatDb(level)}</span>
    </div>
    <div className="flex items-center gap-1.5">
      <div className="flex-1 min-w-0">
        <MonitorFader
          orientation="horizontal"
          value={level}
          onChange={onMove}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd}
          meter={meter}
          color={GROUP_COLOR}
          label={tr("Gruppo {name}: {memberNames}", { name, memberNames })}
          inactive={muted}
          size={44}
        />
      </div>
      <GroupMuteButton name={name} muted={muted} onToggle={onToggleMute} className="min-w-[64px]" />
    </div>
  </li>
);

/** Landscape phone / tablet: a personal group as a strip */
const GroupStrip: React.FC<GroupViewProps> = ({ name, memberNames, level, meter, muted, onMove, onGestureStart, onGestureEnd, onToggleMute }) => (
  <div
    className="flex-1 min-w-[84px] max-w-[132px] h-full rounded-2xl p-1.5 flex flex-col gap-1.5"
    style={{ background: '#202228', boxShadow: `inset 0 3px 0 ${GROUP_COLOR}, inset 0 0 0 1px ${C.line}` }}
    title={memberNames}
  >
    <div className="pt-1">
      <GroupMuteButton name={name} muted={muted} onToggle={onToggleMute} className="w-full h-10 text-[13px]" />
    </div>
    <div className="flex-1 min-h-0 flex justify-center py-1">
      <MonitorFader
        orientation="vertical"
        value={level}
        onChange={onMove}
        onGestureStart={onGestureStart}
        onGestureEnd={onGestureEnd}
        meter={meter}
        color={GROUP_COLOR}
        label={tr("Gruppo {name}: {memberNames}", { name, memberNames })}
        inactive={muted}
        size={46}
      />
    </div>
    <span className="text-center text-[14px] font-medium tabular-nums">{formatDb(level)}</span>
    <span className="flex flex-col items-center gap-0.5 text-[13px] font-semibold px-0.5 pb-1 min-h-[2.5em] min-w-0">
      <Layers className="w-4 h-4 shrink-0" style={{ color: GROUP_COLOR }} aria-hidden />
      <span className="w-full line-clamp-2 text-center leading-tight [overflow-wrap:anywhere]">{name}</span>
    </span>
  </div>
);
