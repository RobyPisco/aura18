import React, { useEffect, useState } from 'react';
import {
  type ChannelStripState,
  type MonitorBusConfig,
  type MonitorGroup,
  type MonitorLayout,
  type SendTap,
  SEND_TAP_PRE_FADER,
  stripDisplayName, tr } from '@aura18/shared';
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, Layers, Pencil, Plus, Star, Trash2, X } from 'lucide-react';

import { LanguagePicker } from '../LanguagePicker';
const TAP_OPTIONS: Array<{ value: SendTap; label: string; hint: string }> = [
  { value: 3, label: tr("Prima del fader"), hint: tr("Consigliato per in-ear e spie: i movimenti in sala non cambiano il tuo mix.") },
  { value: 4, label: tr("Dopo il fader"), hint: tr("Il mix segue i fader della sala.") },
  { value: 2, label: tr("Dopo l’EQ"), hint: tr("Prima del fader, ma con l’equalizzazione del canale.") },
  { value: 1, label: tr("Prima dell’EQ"), hint: tr("Segnale senza equalizzazione del canale.") },
  { value: 0, label: tr("Ingresso"), hint: tr("Segnale grezzo dell’ingresso.") },
  { value: 5, label: tr("Gruppo"), hint: tr("Segue l’impostazione di gruppo del bus.") },
];

interface MonitorMixSettingsProps {
  mixName: string;
  sources: ChannelStripState[]; // already in the musician's order
  layout: MonitorLayout;
  colorOf: (s: ChannelStripState) => string;
  onSetLayout: (layout: MonitorLayout) => void;
  onClose: () => void;
  /** IEM template allows "Più me" (the star) */
  canStar?: boolean;
  /** Channels the musician may put in a group (template: editable ones) */
  canGroup?: (stripId: string) => boolean;
  /** Engineer section */
  isEngineer: boolean;
  busTap: SendTap | null;
  busConfig?: MonitorBusConfig;
  onSetTap?: (tap: SendTap) => void;
  onSetBusConfig?: (patch: Partial<MonitorBusConfig>) => void;
}

/** Bottom sheet: what the musician sees (show/hide, order, own channels) + engineer options */
export const MonitorMixSettings: React.FC<MonitorMixSettingsProps> = ({
  mixName,
  sources,
  layout,
  colorOf,
  onSetLayout,
  onClose,
  canStar = true,
  canGroup = () => true,
  isEngineer,
  busTap,
  busConfig,
  onSetTap,
  onSetBusConfig,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const me = layout.me ?? [];
  const ids = sources.map((s) => s.id);

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const move = (id: string, dir: -1 | 1) => {
    const next = [...ids];
    const i = next.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onSetLayout({ ...layout, order: next });
  };

  const tapInfo = TAP_OPTIONS.find((t) => t.value === busTap);

  const groups = layout.groups ?? [];
  const [editing, setEditing] = useState<MonitorGroup | null>(null);
  const saveGroup = (g: MonitorGroup) => {
    const name = g.name.trim() || tr('Gruppo');
    const exists = groups.some((x) => x.id === g.id);
    const next = exists ? groups.map((x) => (x.id === g.id ? { ...g, name } : x)) : [...groups, { ...g, name }];
    onSetLayout({ ...layout, groups: next });
    setEditing(null);
  };
  const deleteGroup = (id: string) => onSetLayout({ ...layout, groups: groups.filter((g) => g.id !== id) });

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={tr("Impostazioni {mixName}", { mixName })}>
      <button type="button" aria-label={tr("Chiudi")} onClick={onClose} className="absolute inset-0 bg-black/60 cursor-default" />
      <div className="relative w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#1a1c21] border border-white/10 shadow-2xl">
        <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-white/[0.07]">
          <div>
            <h2 className="text-[17px] font-semibold text-[#edeef0]">{tr("Il tuo mix")}</h2>
            <p className="text-[13px] text-[#8b8f98]">{mixName}</p>
          </div>
          <LanguagePicker compact className="ml-auto mr-2" />
          <button
            type="button"
            onClick={onClose}
            className="w-11 h-11 -mr-2 rounded-xl flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 cursor-pointer"
            aria-label={tr("Chiudi")}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain px-4 py-3 flex flex-col gap-5">
          <section>
            <p className="text-[13px] text-[#8b8f98] mb-2 leading-snug">
              {tr("Tocca la stella sui tuoi canali: restano in cima. “Più me” abbassa tutti gli altri, così ti senti meglio senza alzare il volume in cuffia. L’occhio mostra o nasconde un canale.")}
            </p>
            <ul className="flex flex-col gap-1">
              {sources.map((s, i) => {
                const hidden = layout.hidden.includes(s.id);
                const mine = me.includes(s.id);
                const name = stripDisplayName(s);
                return (
                  <li key={s.id} className="flex items-center gap-2 h-12 pl-3 pr-1 rounded-xl bg-[#202228]">
                    <span className="w-1 self-stretch my-2.5 rounded-full" style={{ background: colorOf(s) }} />
                    <span className={`flex-1 truncate text-[15px] font-medium ${hidden ? 'text-[#5f636b]' : 'text-[#edeef0]'}`}>
                      {name}
                    </span>
                    {canStar && (<button
                      type="button"
                      onClick={() => onSetLayout({ ...layout, me: toggle(me, s.id) })}
                      aria-pressed={mine}
                      aria-label={mine ? tr("{name}: togli dai tuoi canali", { name }) : tr("{name}: segna come tuo canale", { name })}
                      className={`w-10 h-10 rounded-lg flex items-center justify-center cursor-pointer ${
                        mine ? 'text-[#f5b83d]' : 'text-[#5f636b] hover:text-[#b4b8c0]'
                      }`}
                    >
                      <Star className="w-5 h-5" fill={mine ? 'currentColor' : 'none'} />
                    </button>)}
                    <button
                      type="button"
                      onClick={() => onSetLayout({ ...layout, hidden: toggle(layout.hidden, s.id) })}
                      aria-pressed={!hidden}
                      aria-label={hidden ? tr("Mostra {name}", { name }) : tr("Nascondi {name}", { name })}
                      className="w-10 h-10 rounded-lg flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 cursor-pointer"
                    >
                      {hidden ? <EyeOff className="w-5 h-5 text-[#5f636b]" /> : <Eye className="w-5 h-5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => move(s.id, -1)}
                      disabled={i === 0}
                      aria-label={tr("Sposta {name} su", { name })}
                      className="w-9 h-10 rounded-lg flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 disabled:opacity-25 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(s.id, 1)}
                      disabled={i === sources.length - 1}
                      aria-label={tr("Sposta {name} giù", { name })}
                      className="w-9 h-10 rounded-lg flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 disabled:opacity-25 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="pt-4 border-t border-white/[0.07] flex flex-col gap-2">
            <h3 className="text-[15px] font-semibold text-[#edeef0]">{tr("Gruppi")}</h3>
            <p className="text-[13px] text-[#8b8f98] leading-snug">
              {tr("Un fader per più canali, per esempio tutta la batteria. Muovendolo i canali salgono e scendono insieme senza cambiare il loro equilibrio.")}
            </p>

            {groups.map((g) =>
              editing?.id === g.id ? null : (
                <div key={g.id} className="flex items-center gap-2 h-12 pl-3 pr-1 rounded-xl bg-[#202228]">
                  <Layers className="w-4 h-4 shrink-0 text-[#c9ccd3]" aria-hidden />
                  <span className="flex-1 min-w-0 truncate text-[15px] text-[#edeef0]">
                    {g.name}
                    <span className="text-[13px] text-[#8b8f98]">
                      {' '}
                      ({g.members.length} {g.members.length === 1 ? 'canale' : 'canali'})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setEditing(structuredClone(g))}
                    aria-label={tr("Modifica il gruppo {name}", { name: g.name })}
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 cursor-pointer"
                  >
                    <Pencil className="w-4.5 h-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteGroup(g.id)}
                    aria-label={tr("Elimina il gruppo {name}", { name: g.name })}
                    className="w-10 h-10 rounded-lg flex items-center justify-center text-[#b4b8c0] hover:bg-white/5 cursor-pointer"
                  >
                    <Trash2 className="w-4.5 h-4.5" />
                  </button>
                </div>
              ),
            )}

            {editing ? (
              <div className="flex flex-col gap-3 p-3 rounded-xl bg-[#202228] border border-white/10">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] text-[#b4b8c0]">{tr("Nome del gruppo")}</span>
                  <input
                    type="text"
                    value={editing.name}
                    maxLength={24}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder={tr("es. Batteria")}
                    className="h-11 px-3 rounded-xl bg-[#23252b] border border-white/10 text-[15px] text-[#edeef0] outline-none focus:border-white/40"
                  />
                </label>
                <div className="flex flex-col gap-1.5">
                  <span className="text-[13px] text-[#b4b8c0]">{tr("Canali nel gruppo")}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {sources.filter((s) => canGroup(s.id)).map((s) => {
                      const on = editing.members.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setEditing({
                              ...editing,
                              members: on ? editing.members.filter((x) => x !== s.id) : [...editing.members, s.id],
                            })
                          }
                          className={`h-10 pl-2 pr-3 rounded-lg flex items-center gap-1.5 text-[14px] cursor-pointer border ${
                            on ? 'bg-white/10 border-white/30 text-[#edeef0]' : 'bg-transparent border-white/10 text-[#8b8f98]'
                          }`}
                        >
                          <span className="w-1 h-5 rounded-full" style={{ background: colorOf(s) }} />
                          {on && <Check className="w-3.5 h-3.5" />}
                          {stripDisplayName(s)}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setEditing(null)}
                    className="h-11 px-4 rounded-xl text-[15px] text-[#b4b8c0] hover:bg-white/5 cursor-pointer"
                  >
                    {tr("Annulla")}
                  </button>
                  <button
                    type="button"
                    disabled={editing.members.length === 0}
                    onClick={() => saveGroup(editing)}
                    className="h-11 px-4 rounded-xl text-[15px] font-semibold bg-[#edeef0] text-[#141519] cursor-pointer disabled:opacity-40 disabled:cursor-default"
                  >
                    {tr("Salva gruppo")}
                  </button>
                </div>
              </div>
            ) : (
              groups.length < 8 && (
                <button
                  type="button"
                  onClick={() => setEditing({ id: `g-${Date.now().toString(36)}`, name: '', members: [] })}
                  className="h-11 self-start pl-3 pr-4 rounded-xl flex items-center gap-2 text-[15px] font-medium bg-[#23252b] text-[#edeef0] hover:bg-white/10 cursor-pointer"
                >
                  <Plus className="w-4.5 h-4.5" />
                  {tr("Nuovo gruppo")}
                </button>
              )
            )}
          </section>

          {isEngineer && (
            <section className="pt-4 border-t border-white/[0.07] flex flex-col gap-4 pb-2">
              <h3 className="text-[15px] font-semibold text-[#edeef0]">{tr("Impostazioni del fonico")}</h3>

              {onSetTap && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] text-[#b4b8c0]">{tr("Punto di prelievo dei canali")}</span>
                  <select
                    value={busTap ?? ''}
                    onChange={(e) => onSetTap(Number(e.target.value) as SendTap)}
                    className="h-11 px-3 rounded-xl bg-[#23252b] border border-white/10 text-[15px] text-[#edeef0] cursor-pointer"
                  >
                    {busTap === null && (
                      <option value="" disabled>
                        {tr("Diverso tra i canali")}
                      </option>
                    )}
                    {TAP_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                        {t.value === SEND_TAP_PRE_FADER ? tr(" (consigliato)") : ''}
                      </option>
                    ))}
                  </select>
                  <span className="text-[13px] text-[#8b8f98] leading-snug">
                    {tapInfo?.hint ?? tr("I canali usano punti diversi: sceglierne uno li allinea tutti.")}
                  </span>
                </label>
              )}

              {onSetBusConfig && busConfig && (
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={busConfig.protectFromSnapshots}
                    onChange={(e) => onSetBusConfig({ protectFromSnapshots: e.target.checked })}
                    className="mt-0.5 w-5 h-5 accent-[#6ee7a0] cursor-pointer"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[15px] text-[#edeef0]">{tr("Proteggi dal cambio brano")}</span>
                    <span className="text-[13px] text-[#8b8f98] leading-snug">
                      {tr("Quando parte uno snapshot o cambia il brano, questo mix resta com’è.")}
                    </span>
                  </span>
                </label>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
