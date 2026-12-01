import React, { useState } from 'react';
import { X, Plus, Trash2, ArrowUp, ArrowDown, Check, Layers } from 'lucide-react';
import { type ChannelStripState, type MixerState, XR18_COLORS, stripDisplayName, tr } from '@aura18/shared';
import { ChannelIcon } from './ChannelIcon';

export interface CustomLayer {
  id: string;
  label: string;
  color: string;
  stripIds: string[];
}

const LAYER_COLORS = ['#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#22c55e', '#14b8a6'];

interface LayerEditorModalProps {
  open: boolean;
  state: MixerState;
  editingLayer: CustomLayer | null;
  onClose: () => void;
  onSave: (layer: CustomLayer) => void;
  onDelete?: (layerId: string) => void;
}

export const LayerEditorModal: React.FC<LayerEditorModalProps> = ({
  open,
  state,
  editingLayer,
  onClose,
  onSave,
  onDelete,
}) => {
  const [label, setLabel] = useState(editingLayer?.label ?? '');
  const [color, setColor] = useState(editingLayer?.color ?? '#06b6d4');
  const [stripIds, setStripIds] = useState<string[]>(editingLayer?.stripIds ?? []);

  if (!open) return null;

  const groups: Array<{ title: string; items: ChannelStripState[] }> = [
    { title: tr("Ingressi CH 01–16"), items: state.channels },
    { title: tr("Aux & FX Return"), items: [state.aux, ...state.fxReturns] },
    { title: tr("Bus 1–6"), items: state.buses },
    { title: tr("DCA 1–4"), items: state.dcas },
  ];

  const allMap = new Map<string, ChannelStripState>();
  groups.forEach((g) => g.items.forEach((s) => allMap.set(s.id, s)));

  const toggleStrip = (id: string) => {
    setStripIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const moveStrip = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= stripIds.length) return;
    setStripIds((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (stripIds.length === 0) return;
    onSave({
      id: editingLayer?.id ?? `custom-${Date.now()}`,
      label: label.trim() || tr("Vista Custom"),
      color,
      stripIds,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-3xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">
              {editingLayer ? tr("Modifica vista \"{label}\"", { label: editingLayer.label }) : tr("Nuova Vista Personalizzata")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4 flex-1 min-h-0">
          {/* Name & Color */}
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
            <div className="flex-1 w-full">
              <label className="text-xs font-semibold text-slate-300 block mb-1">{tr("Nome della vista")}</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={tr("es. Live Essenziali, Voci + Basi, Frontline...")}
                className="w-full h-9 px-3 rounded-lg bg-[#070a10] border border-white/15 text-sm text-white focus:outline-none focus:border-cyan-400"
                autoFocus
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-300 block mb-1">{tr("Colore tab")}</label>
              <div className="flex items-center gap-1.5 h-9">
                {LAYER_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColor(hex)}
                    className={`w-6 h-6 rounded-md border-2 cursor-pointer transition-transform ${
                      color === hex ? 'border-white scale-110' : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 min-h-0">
            {/* Left: Available channels selector */}
            <div className="lg:col-span-3 flex flex-col gap-3">
              {groups.map((g) => (
                <div key={g.title}>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold mb-1.5">
                    {g.title}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {g.items.map((s) => {
                      const active = stripIds.includes(s.id);
                      const hex = s.customColor || XR18_COLORS[s.color]?.hex || '#06b6d4';
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => toggleStrip(s.id)}
                          className={`px-2 py-1.5 rounded-lg border text-left text-xs flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
                            active
                              ? 'bg-cyan-500/20 border-cyan-400/60 text-white'
                              : 'bg-[#090d16] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hex }} />
                            <span className="truncate font-medium">{stripDisplayName(s)}</span>
                          </span>
                          {active && <Check className="w-3.5 h-3.5 text-cyan-400 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Right: Chosen order */}
            <div className="lg:col-span-2 bg-[#080b12] rounded-xl border border-white/10 p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-300">
                  {tr("Ordine canali (")}{stripIds.length})
                </span>
                {stripIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setStripIds([])}
                    className="text-[10px] text-slate-400 hover:text-red-400 cursor-pointer"
                  >
                    {tr("Svuota")}
                  </button>
                )}
              </div>

              {stripIds.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-center text-xs text-slate-500 p-4">
                  {tr("Seleziona a sinistra i canali che vuoi includere in questa vista.")}
                </div>
              ) : (
                <div className="flex flex-col gap-1 overflow-y-auto max-h-[340px]">
                  {stripIds.map((id, idx) => {
                    const s = allMap.get(id);
                    if (!s) return null;
                    const hex = s.customColor || XR18_COLORS[s.color]?.hex || '#06b6d4';
                    return (
                      <div
                        key={id}
                        className="px-2.5 py-1.5 rounded-lg bg-[#111623] border border-white/[0.07] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono-num text-slate-500 w-4">{idx + 1}.</span>
                          <span style={{ color: hex }}>
                            <ChannelIcon icon={s.icon} className="w-3.5 h-3.5" />
                          </span>
                          <span className="text-xs font-semibold text-white truncate">{stripDisplayName(s)}</span>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => moveStrip(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStrip(idx, 1)}
                            disabled={idx === stripIds.length - 1}
                            className="p-1 text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleStrip(id)}
                            className="p-1 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-white/10 bg-[#0c1018] flex items-center justify-between gap-2">
          <div>
            {editingLayer && onDelete && (
              <button
                type="button"
                onClick={() => {
                  onDelete(editingLayer.id);
                  onClose();
                }}
                className="px-3 py-1.5 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-500/40 text-red-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {tr("Elimina vista")}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-lg bg-[#161d2e] text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
            >
              {tr("Annulla")}
            </button>
            <button
              type="submit"
              disabled={stripIds.length === 0}
              className="px-4 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {tr("Salva Vista")}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
