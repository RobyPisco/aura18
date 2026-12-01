import React, { useEffect, useMemo, useState } from 'react';
import {
  type ChannelStripState,
  type MixerState,
  type MonitorConfigState,
  type MonitorTemplate,
  type MonitorTemplateChannel,
  XR18_COLORS,
  dbToFader,
  formatDb,
  stripDisplayName, tr } from '@aura18/shared';
import { ArrowDown, ArrowUp, Copy, Lock, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { MonitorFader } from './MonitorFader';

const T = {
  panel: '#1a1c21',
  row: '#202228',
  field: '#23252b',
  line: 'rgba(255,255,255,0.07)',
  text: '#edeef0',
  sub: '#b4b8c0',
  muted: '#8b8f98',
  mute: '#e5484d',
  star: '#f5b83d',
};

const colorOf = (s: ChannelStripState) => s.customColor || XR18_COLORS[s.color]?.hex || '#94a3b8';
const newId = () => `tpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

interface IemTemplatesPanelProps {
  state: MixerState;
  monitorConfig: MonitorConfigState | null;
  onSave: (t: MonitorTemplate) => void;
  onDelete: (id: string) => void;
  onAssign: (busIndex: number, templateId: string | null, apply: boolean) => void;
  onClose: () => void;
}

/**
 * Engineer, before the show: prepare IEM templates (what each musician sees, what they may
 * touch, their starting mix) and assign them to the in-ear mixes.
 */
export const IemTemplatesPanel: React.FC<IemTemplatesPanelProps> = ({
  state,
  monitorConfig,
  onSave,
  onDelete,
  onAssign,
  onClose,
}) => {
  const [editing, setEditing] = useState<MonitorTemplate | null>(null);
  const [confirmApply, setConfirmApply] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [fromBus, setFromBus] = useState(0);
  const templates = monitorConfig?.templates ?? [];
  const sources = useMemo(() => [...state.channels, state.aux, ...state.fxReturns], [state]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (editing ? setEditing(null) : onClose());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, onClose]);

  const blank = (): MonitorTemplate => ({
    id: newId(),
    name: '',
    // Everything starts OFF (-oo): applying a fresh template must never open channels by itself
    channels: sources.map((s) => ({ stripId: s.id, visible: true, editable: true, level: 0, on: true, pan: 0.5 })),
    order: sources.map((s) => s.id),
    me: [],
    canMaster: true,
    canMoreMe: true,
    updatedAt: Date.now(),
  });

  const fromCurrentMix = (bus: number): MonitorTemplate => ({
    ...blank(),
    name: `${state.buses[bus]?.name?.trim() || `Bus ${bus + 1}`}`,
    channels: sources
      .filter((s) => s.sends?.[bus])
      .map((s) => ({
        stripId: s.id,
        visible: true,
        editable: true,
        level: s.sends![bus].level,
        on: s.sends![bus].on,
        pan: s.sends![bus].pan,
      })),
    masterLevel: state.buses[bus]?.fader,
  });

  /** What "Applica il mix" would change on a bus, in words (shown before confirming) */
  const applyPreview = (t: MonitorTemplate, bus: number): string => {
    const heard = (lvl: number, on: boolean) => (on ? lvl : 0);
    let opened = 0;
    let raised = 0;
    let lowered = 0;
    for (const c of t.channels) {
      const snd = sources.find((s) => s.id === c.stripId)?.sends?.[bus];
      if (!snd) continue;
      const now = heard(snd.level, snd.on);
      const next = heard(c.level, c.on);
      if (now <= 0.0001 && next > 0.0001) opened++;
      else if (next - now > 0.002) raised++;
      else if (now - next > 0.002) lowered++;
    }
    const parts: string[] = [];
    if (opened) parts.push(opened === 1 ? tr("1 canale spento verrà aperto") : tr("{n} canali spenti verranno aperti", { n: opened }));
    if (raised) parts.push(raised === 1 ? tr("1 canale sale") : tr("{n} canali salgono", { n: raised }));
    if (lowered) parts.push(lowered === 1 ? tr("1 canale scende") : tr("{n} canali scendono", { n: lowered }));
    if (typeof t.masterLevel === 'number' && Math.abs(t.masterLevel - (state.buses[bus]?.fader ?? 0)) > 0.002) {
      parts.push(tr("il volume del mix va a {db} dB", { db: formatDb(t.masterLevel) }));
    }
    return parts.length ? `${parts.join(', ')}.` : tr("I livelli sono già quelli del modello: non cambia niente.");
  };

  const summary = (t: MonitorTemplate) => {
    const vis = t.channels.filter((c) => c.visible).length;
    const ed = t.channels.filter((c) => c.editable).length;
    return vis === 1 ? tr("1 canale visibile, {ed} regolabili", { ed }) : tr("{vis} canali visibili, {ed} regolabili", { vis, ed });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={tr("Modelli in-ear")}>
      <button type="button" aria-label={tr("Chiudi")} onClick={onClose} className="absolute inset-0 bg-black/60 cursor-default" />
      <div
        className="relative w-full sm:max-w-4xl sm:max-h-[92dvh] flex flex-col sm:rounded-2xl border border-white/10 shadow-2xl"
        style={{ background: T.panel, color: T.text }}
      >
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b" style={{ borderColor: T.line }}>
          <div>
            <h2 className="text-[18px] font-semibold">{editing ? (templates.some((t) => t.id === editing.id) ? tr("Modifica modello") : tr("Nuovo modello")) : tr("Modelli in-ear")}</h2>
            <p className="text-[13px]" style={{ color: T.muted }}>
              {editing
                ? tr("Cosa vede il musicista, cosa può regolare e il mix da cui parte.")
                : tr("Prepara i mix prima del concerto e assegnali alle in-ear.")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => (editing ? setEditing(null) : onClose())}
            aria-label={editing ? tr("Chiudi senza salvare") : tr("Chiudi")}
            className="w-11 h-11 -mr-2 rounded-xl flex items-center justify-center hover:bg-white/5 cursor-pointer"
            style={{ color: T.sub }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {editing ? (
          <TemplateEditor
            value={editing}
            sources={sources}
            stereoHint={state.buses.some((b, i) => b.stereoLink && i % 2 === 0)}
            onChange={setEditing}
            onCancel={() => setEditing(null)}
            onSave={(t) => {
              onSave(t);
              setEditing(null);
            }}
          />
        ) : (
          <div className="overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-6">
            {/* Assignment to the in-ear mixes */}
            <section className="flex flex-col gap-2">
              <h3 className="text-[15px] font-semibold">{tr("Mix in-ear")}</h3>
              <p className="text-[13px] leading-snug" style={{ color: T.muted }}>
                {tr("Il modello assegnato decide subito cosa vedono e cosa possono toccare i musicisti di quel mix. “Applica il mix” scrive anche i livelli di partenza sul mixer.")}
              </p>
              {state.buses.map((b, i) => {
                const assigned = monitorConfig?.buses[i]?.templateId ?? '';
                const tpl = templates.find((t) => t.id === assigned);
                return (
                  <div key={b.id} className="flex flex-wrap items-center gap-2 min-h-12 px-3 py-2 rounded-xl" style={{ background: T.row }}>
                    <div className="w-40 min-w-0">
                      <div className="text-[15px] font-medium truncate">{b.name?.trim() || tr("Bus {v0}", { v0: i + 1 })}</div>
                      <div className="text-[12px]" style={{ color: T.muted }}>
                        {tr("Bus")} {i + 1}
                        {b.stereoLink ? (i % 2 === 0 ? tr(", stereo") : tr(", lato destro dello stereo")) : ''}
                      </div>
                    </div>
                    <select
                      value={assigned}
                      onChange={(e) => {
                        setConfirmApply(null);
                        onAssign(i, e.target.value || null, false);
                      }}
                      aria-label={tr("Modello per {v0}", { v0: b.name?.trim() || `Bus ${i + 1}` })}
                      className="h-11 flex-1 min-w-[180px] px-3 rounded-xl border border-white/10 text-[15px] cursor-pointer"
                      style={{ background: T.field, color: T.text }}
                    >
                      <option value="">{tr("Nessun modello (vede e regola tutto)")}</option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {confirmApply === i && tpl ? (
                      <div className="flex items-center gap-2 basis-full sm:basis-auto">
                        <span className="text-[13px] leading-snug max-w-[320px]" style={{ color: T.sub }}>
                          <strong className="font-semibold" style={{ color: T.text }}>
                            {applyPreview(tpl, i)}
                          </strong>{' '}
                          {tr("Azzera anche le personalizzazioni dei musicisti su questo mix. Abbassa le cuffie prima di confermare.")}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onAssign(i, tpl.id, true);
                            setConfirmApply(null);
                          }}
                          className="h-11 px-4 rounded-xl text-[15px] font-semibold cursor-pointer"
                          style={{ background: T.text, color: T.panel }}
                        >
                          {tr("Conferma")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmApply(null)}
                          className="h-11 px-3 rounded-xl text-[15px] hover:bg-white/5 cursor-pointer"
                          style={{ color: T.sub }}
                        >
                          {tr("Annulla")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!tpl}
                        onClick={() => setConfirmApply(i)}
                        className="h-11 px-4 rounded-xl text-[15px] font-medium cursor-pointer disabled:opacity-35 disabled:cursor-default"
                        style={{ background: T.field }}
                      >
                        {tr("Applica il mix")}
                      </button>
                    )}
                  </div>
                );
              })}
            </section>

            {/* Templates */}
            <section className="flex flex-col gap-2 pb-2">
              <h3 className="text-[15px] font-semibold">{tr("Modelli")}</h3>
              {templates.length === 0 && (
                <p className="text-[13px]" style={{ color: T.muted }}>
                  {tr("Nessun modello. Creane uno da zero oppure parti dal mix attuale di un bus.")}
                </p>
              )}
              {templates.map((t) => (
                <div key={t.id} className="flex items-center gap-2 min-h-12 pl-3 pr-1 rounded-xl" style={{ background: T.row }}>
                  <div className="flex-1 min-w-0">
                    <div className="text-[15px] font-medium truncate">{t.name}</div>
                    <div className="text-[12px] truncate" style={{ color: T.muted }}>
                      {summary(t)}
                      {!t.canMaster ? tr(", volume del mix bloccato") : ''}
                      {!t.canMoreMe ? tr(", senza Più me") : ''}
                    </div>
                  </div>
                  {confirmDelete === t.id ? (
                    <>
                      <span className="text-[13px]" style={{ color: T.sub }}>
                        {tr("Eliminare?")}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onDelete(t.id);
                          setConfirmDelete(null);
                        }}
                        className="h-10 px-3 rounded-lg text-[14px] font-semibold cursor-pointer"
                        style={{ background: T.mute, color: '#fff' }}
                      >
                        {tr("Elimina")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                        className="h-10 px-3 rounded-lg text-[14px] hover:bg-white/5 cursor-pointer"
                        style={{ color: T.sub }}
                      >
                        {tr("Annulla")}
                      </button>
                    </>
                  ) : (
                    <>
                      <IconButton label={tr("Modifica {name}", { name: t.name })} onClick={() => setEditing(structuredClone(t))}>
                        <Pencil className="w-4.5 h-4.5" />
                      </IconButton>
                      <IconButton
                        label={tr("Duplica {name}", { name: t.name })}
                        onClick={() => setEditing({ ...structuredClone(t), id: newId(), name: `${t.name} (copia)`.slice(0, 32) })}
                      >
                        <Copy className="w-4.5 h-4.5" />
                      </IconButton>
                      <IconButton label={tr("Elimina {name}", { name: t.name })} onClick={() => setConfirmDelete(t.id)}>
                        <Trash2 className="w-4.5 h-4.5" />
                      </IconButton>
                    </>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditing(blank())}
                  className="h-11 pl-3 pr-4 rounded-xl flex items-center gap-2 text-[15px] font-medium hover:bg-white/10 cursor-pointer"
                  style={{ background: T.field }}
                >
                  <Plus className="w-4.5 h-4.5" />
                  {tr("Nuovo modello")}
                </button>
                <span className="text-[13px]" style={{ color: T.muted }}>
                  {tr("oppure")}
                </span>
                <select
                  value={fromBus}
                  onChange={(e) => setFromBus(Number(e.target.value))}
                  aria-label={tr("Bus da cui copiare il mix")}
                  className="h-11 px-3 rounded-xl border border-white/10 text-[15px] cursor-pointer"
                  style={{ background: T.field, color: T.text }}
                >
                  {state.buses.map((b, i) => (
                    <option key={b.id} value={i}>
                      {b.name?.trim() || tr("Bus {v0}", { v0: i + 1 })}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setEditing(fromCurrentMix(fromBus))}
                  className="h-11 px-4 rounded-xl text-[15px] font-medium hover:bg-white/10 cursor-pointer"
                  style={{ background: T.field }}
                >
                  {tr("Crea dal mix attuale")}
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

const IconButton: React.FC<{ label: string; onClick: () => void; children: React.ReactNode }> = ({ label, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/5 cursor-pointer"
    style={{ color: T.sub }}
  >
    {children}
  </button>
);

/* ------------------------------------------------------------------------- */

interface TemplateEditorProps {
  value: MonitorTemplate;
  sources: ChannelStripState[];
  stereoHint: boolean;
  onChange: (t: MonitorTemplate) => void;
  onCancel: () => void;
  onSave: (t: MonitorTemplate) => void;
}

const TemplateEditor: React.FC<TemplateEditorProps> = ({ value, sources, stereoHint, onChange, onCancel, onSave }) => {
  const byId = new Map(sources.map((s) => [s.id, s]));
  // Rows in the template's order, then any source not yet in it
  const ids = [...value.order.filter((id) => byId.has(id)), ...sources.map((s) => s.id).filter((id) => !value.order.includes(id))];
  const channelOf = (id: string): MonitorTemplateChannel =>
    value.channels.find((c) => c.stripId === id) ?? { stripId: id, visible: false, editable: false, level: 0, on: true, pan: 0.5 };

  const setChannel = (id: string, patch: Partial<MonitorTemplateChannel>) => {
    const cur = channelOf(id);
    let next = { ...cur, ...patch };
    if (patch.editable) next = { ...next, visible: true };
    if (patch.visible === false) next = { ...next, editable: false };
    const channels = value.channels.some((c) => c.stripId === id)
      ? value.channels.map((c) => (c.stripId === id ? next : c))
      : [...value.channels, next];
    onChange({ ...value, channels, order: ids });
  };
  const setAll = (patch: Partial<MonitorTemplateChannel>) =>
    onChange({ ...value, order: ids, channels: ids.map((id) => ({ ...channelOf(id), ...patch, ...(patch.editable ? { visible: true } : {}) })) });
  const move = (id: string, dir: -1 | 1) => {
    const next = [...ids];
    const i = next.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onChange({ ...value, order: next });
  };
  const toggleMe = (id: string) =>
    onChange({ ...value, me: value.me.includes(id) ? value.me.filter((x) => x !== id) : [...value.me, id] });

  const check = 'w-5 h-5 cursor-pointer accent-[#6ee7a0]';

  return (
    <>
      <div className="overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 max-w-md">
          <span className="text-[13px]" style={{ color: T.sub }}>
            {tr("Nome del modello")}
          </span>
          <input
            type="text"
            value={value.name}
            maxLength={32}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            placeholder={tr("es. Cantante, Batterista, Ospite")}
            className="h-11 px-3 rounded-xl border border-white/10 text-[15px] outline-none focus:border-white/40"
            style={{ background: T.field, color: T.text }}
          />
        </label>

        <div className="flex flex-col gap-2.5">
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" className={check} checked={value.canMaster} onChange={(e) => onChange({ ...value, canMaster: e.target.checked })} />
            <span className="text-[15px]">{tr("Può regolare il volume del suo mix")}</span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" className={check} checked={value.canMoreMe} onChange={(e) => onChange({ ...value, canMoreMe: e.target.checked })} />
            <span className="text-[15px]">{tr("Può usare “Più me” e “Meno me”")}</span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                className={check}
                checked={typeof value.masterLevel === 'number'}
                onChange={(e) => {
                  const { masterLevel: _drop, ...rest } = value;
                  onChange(e.target.checked ? { ...value, masterLevel: value.masterLevel ?? dbToFader(-10) } : rest);
                }}
              />
              <span className="text-[15px]">{tr("Imposta anche il volume di partenza del mix")}</span>
            </label>
            {typeof value.masterLevel === 'number' && (
              <div className="flex items-center gap-2 w-72">
                <div className="flex-1">
                  <MonitorFader
                    orientation="horizontal"
                    value={value.masterLevel}
                    onChange={(v) => onChange({ ...value, masterLevel: v })}
                    color="#d8dbe0"
                    label={tr("Volume di partenza del mix")}
                    size={30}
                  />
                </div>
                <span className="w-12 text-right text-[14px] tabular-nums">{formatDb(value.masterLevel)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] mr-1" style={{ color: T.sub }}>
            {tr("Tutti i canali:")}
          </span>
          {[
            { label: tr("Visibili e regolabili"), patch: { visible: true, editable: true } },
            { label: tr("Visibili, non regolabili"), patch: { visible: true, editable: false } },
            { label: tr("Nascosti"), patch: { visible: false, editable: false } },
          ].map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => setAll(b.patch)}
              className="h-10 px-3 rounded-lg text-[14px] hover:bg-white/10 cursor-pointer"
              style={{ background: T.field }}
            >
              {b.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1">
          <div className="hidden md:grid grid-cols-[minmax(140px,1.2fr)_72px_84px_minmax(180px,2fr)_70px_44px_76px] gap-2 px-3 text-[12px]" style={{ color: T.muted }}>
            <span>{tr("Canale")}</span>
            <span className="text-center">{tr("Visibile")}</span>
            <span className="text-center">{tr("Regolabile")}</span>
            <span>{tr("Livello di partenza")}</span>
            <span className="text-center">Mute</span>
            <span className="text-center">{tr("Suo")}</span>
            <span className="text-center">{tr("Ordine")}</span>
          </div>
          {ids.map((id, i) => {
            const s = byId.get(id)!;
            const c = channelOf(id);
            const name = stripDisplayName(s);
            return (
              <div
                key={id}
                className="grid grid-cols-[1fr_auto_auto] md:grid-cols-[minmax(140px,1.2fr)_72px_84px_minmax(180px,2fr)_70px_44px_76px] items-center gap-2 px-3 py-1.5 rounded-xl"
                style={{ background: T.row, opacity: c.visible ? 1 : 0.6 }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-1 h-6 rounded-full shrink-0" style={{ background: colorOf(s) }} />
                  <span className="text-[15px] truncate">{name}</span>
                  {c.visible && !c.editable && <Lock className="w-3.5 h-3.5 shrink-0" style={{ color: T.muted }} aria-label={tr("Solo da vedere")} />}
                </span>
                <label className="flex justify-center cursor-pointer" title={tr("Il musicista lo vede")}>
                  <input type="checkbox" className={check} checked={c.visible} onChange={(e) => setChannel(id, { visible: e.target.checked })} aria-label={`${name} visibile`} />
                </label>
                <label className="flex justify-center cursor-pointer" title={tr("Il musicista lo può regolare")}>
                  <input type="checkbox" className={check} checked={c.editable} onChange={(e) => setChannel(id, { editable: e.target.checked })} aria-label={`${name} regolabile`} />
                </label>
                <div className="col-span-3 md:col-span-1 flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <MonitorFader
                      orientation="horizontal"
                      value={c.level}
                      onChange={(v) => setChannel(id, { level: v })}
                      color={colorOf(s)}
                      label={tr("{name}, livello di partenza", { name })}
                      inactive={!c.on}
                      size={28}
                    />
                  </div>
                  <span className="w-12 text-right text-[13px] tabular-nums" style={{ color: T.sub }}>
                    {formatDb(c.level)}
                  </span>
                </div>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setChannel(id, { on: !c.on })}
                    aria-pressed={!c.on}
                    aria-label={tr("{name} mutato all'inizio", { name })}
                    className="h-9 px-2.5 rounded-lg text-[13px] font-semibold cursor-pointer"
                    style={!c.on ? { background: T.mute, color: '#fff' } : { background: T.field, color: T.sub }}
                  >
                    Mute
                  </button>
                </div>
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => toggleMe(id)}
                    aria-pressed={value.me.includes(id)}
                    aria-label={tr("{name}: canale del musicista", { name })}
                    title={tr("Canale del musicista (Più me)")}
                    className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
                    style={{ color: value.me.includes(id) ? T.star : '#5f636b' }}
                  >
                    <Star className="w-4.5 h-4.5" fill={value.me.includes(id) ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <div className="flex justify-center">
                  <IconButton label={tr("Sposta {name} su", { name })} onClick={() => move(id, -1)}>
                    <ArrowUp className={`w-4 h-4 ${i === 0 ? 'opacity-25' : ''}`} />
                  </IconButton>
                  <IconButton label={tr("Sposta {name} giù", { name })} onClick={() => move(id, 1)}>
                    <ArrowDown className={`w-4 h-4 ${i === ids.length - 1 ? 'opacity-25' : ''}`} />
                  </IconButton>
                </div>
              </div>
            );
          })}
        </div>
        {stereoHint && (
          <p className="text-[13px]" style={{ color: T.muted }}>
            {tr("Il pan dei canali si regola dalla vista del mix stereo: il modello conserva quello che trova quando lo crei dal mix attuale.")}
          </p>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t" style={{ borderColor: T.line }}>
        <button type="button" onClick={onCancel} className="h-11 px-4 rounded-xl text-[15px] hover:bg-white/5 cursor-pointer" style={{ color: T.sub }}>
          {tr("Annulla")}
        </button>
        <button
          type="button"
          disabled={!value.name.trim()}
          onClick={() => onSave({ ...value, order: ids, name: value.name.trim() })}
          className="h-11 px-5 rounded-xl text-[15px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default"
          style={{ background: T.text, color: T.panel }}
          title={value.name.trim() ? undefined : tr("Dai un nome al modello")}
        >
          {tr("Salva modello")}
        </button>
      </div>
    </>
  );
};
