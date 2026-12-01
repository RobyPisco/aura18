import React, { useEffect, useState } from 'react';
import { X, Save, Play, Trash2, Layers, Check, Download, Upload, Cpu, FileCode2 } from 'lucide-react';
import type { HwSnapshotSlot, SnapshotScope, SnapshotSummary } from '@aura18/shared';

import { tr, getLocale } from '@aura18/shared';
interface SnapshotModalProps {
  open: boolean;
  hwSnapshots: HwSnapshotSlot[];
  activeHwSnapshot?: number;
  onLoadHwSnapshot: (slot: number) => void;
  onSaveHwSnapshot: (slot: number, name: string) => void;
  onClose: () => void;
}

const DEFAULT_SCOPE: SnapshotScope = {
  fadersMute: true,
  eq: true,
  dynamics: true,
  preamp: false,
  sends: true,
  fx: true,
};

const SCOPE_ITEMS: Array<{ key: keyof SnapshotScope; label: string; hint: string }> = [
  { key: 'fadersMute', label: tr("Fader, Pan & Mute"), hint: tr("Livelli mix, pan, Mute/DCA") },
  { key: 'eq', label: 'EQ & GEQ', hint: tr("Curve PEQ e GEQ 31 bande") },
  { key: 'dynamics', label: tr("Comp & Gate"), hint: tr("Soglie e parametri dinamica") },
  { key: 'sends', label: tr("Mandate Bus & FX"), hint: tr("Livelli monitor e FX send") },
  { key: 'fx', label: tr("Rack 4 FX"), hint: tr("Algoritmi e parametri FX") },
  { key: 'preamp', label: tr("Preamp & 48V"), hint: tr("Gain e Phantom (off = Recall Safe)") },
];

type ModalTab = 'local' | 'scn' | 'hardware';

export const SnapshotModal: React.FC<SnapshotModalProps> = ({
  open,
  hwSnapshots,
  activeHwSnapshot,
  onLoadHwSnapshot,
  onSaveHwSnapshot,
  onClose,
}) => {
  const [tab, setTab] = useState<ModalTab>('local');
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [scnName, setScnName] = useState('AURA18-Live');
  const [hwSlot, setHwSlot] = useState<number>(activeHwSnapshot ?? 1);
  const [hwName, setHwName] = useState('');
  const [scope, setScope] = useState<SnapshotScope>(DEFAULT_SCOPE);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadList = async () => {
    try {
      const r = await fetch('/api/snapshots');
      const d = await r.json();
      setSnapshots(d.snapshots ?? []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (open) {
      setStatusMsg(null);
      loadList();
    }
  }, [open]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await fetch('/api/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name || tr("Snapshot {v0}", { v0: snapshots.length + 1 }), notes }),
    });
    const d = await r.json();
    setSnapshots(d.snapshots ?? []);
    setName('');
    setNotes('');
    setStatusMsg(tr("Salvato \"{name}\" su PC", { name: d.snapshot?.name }));
  };

  const handleRecall = async (snap: SnapshotSummary) => {
    await fetch(`/api/snapshots/${snap.id}/recall`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope }),
    });
    setStatusMsg(tr("Richiamato \"{name}\"", { name: snap.name }));
  };

  const handleDelete = async (snap: SnapshotSummary) => {
    if (!window.confirm(tr("Eliminare lo snapshot \"{name}\"?", { name: snap.name }))) return;
    const r = await fetch(`/api/snapshots/${snap.id}`, { method: 'DELETE' });
    const d = await r.json();
    setSnapshots(d.snapshots ?? []);
  };

  const handleExportBackup = async () => {
    const r = await fetch('/api/backup/export');
    const data = await r.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aura18-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(tr("Backup JSON esportato"));
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const r = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      if (r.ok) setStatusMsg(tr("Backup \"{name}\" importato con successo", { name: file.name }));
      else setStatusMsg(tr("Errore: file di backup non valido"));
    } catch {
      setStatusMsg(tr("Errore lettura file JSON"));
    }
    e.target.value = '';
  };

  const handleExportScn = () => {
    const clean = encodeURIComponent(scnName.trim() || 'AURA18-Live');
    window.open(`/api/scn/export?name=${clean}`, '_blank');
    setStatusMsg(tr("File Behringer \"{scnName}.scn\" scaricato!", { scnName }));
  };

  const handleImportScn = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const scnText = await file.text();
      const r = await fetch('/api/scn/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scnText }),
      });
      if (r.ok) {
        setStatusMsg(tr("Scena Behringer \"{name}\" caricata e inviata al mixer!", { name: file.name }));
      } else {
        setStatusMsg(tr("Errore: file .scn non riconosciuto"));
      }
    } catch {
      setStatusMsg(tr("Impossibile leggere il file .scn"));
    }
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl bg-[#111622] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Layers className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white">{tr("Snapshots, Scene .SCN & Memoria XR18")}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="px-5 pt-3 flex items-center gap-2 border-b border-white/[0.07] pb-3 bg-[#0d111b]">
          {(
            [
              ['local', tr('Snapshot PC + Recall Safe'), Layers],
              ['scn', tr('File Scena .SCN (X-Air Edit)'), FileCode2],
              ['hardware', tr('64 Snapshot Interni XR18'), Cpu],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
                tab === id
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                  : 'bg-[#131928] text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {statusMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs font-medium">
              {statusMsg}
            </div>
          )}

          {tab === 'local' && (
            <>
              <form onSubmit={handleSave} className="p-3.5 rounded-xl bg-[#0a0e17] border border-white/10 flex flex-col gap-2.5">
                <div className="text-xs font-bold text-slate-300">{tr("Salva stato corrente sul PC")}</div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={tr("Nome snapshot (es. Soundcheck Club, Brano Acustico...)")}
                    className="flex-1 h-9 px-3 rounded-lg bg-[#060910] border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="submit"
                    className="px-4 h-9 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {tr("Salva")}
                  </button>
                </div>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={tr("Note opzionali...")}
                  className="h-8 px-3 rounded-lg bg-[#060910] border border-white/10 text-[11px] text-slate-300 focus:outline-none focus:border-cyan-400"
                />
              </form>

              <div className="flex flex-col gap-2">
                <div className="text-xs font-bold text-slate-300">
                  {tr("Filtro Richiamo (Recall Scope) — spegni ciò che vuoi proteggere:")}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SCOPE_ITEMS.map((item) => {
                    const active = scope[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setScope((s) => ({ ...s, [item.key]: !s[item.key] }))}
                        className={`p-2 rounded-lg border text-left transition-all cursor-pointer ${
                          active
                            ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200'
                            : 'bg-[#0b0f18] border-white/10 text-slate-500'
                        }`}
                      >
                        <div className="text-[11px] font-bold flex items-center justify-between">
                          {item.label}
                          {active && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                        </div>
                        <div className="text-[9px] opacity-75 mt-0.5">{item.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="text-xs font-bold text-slate-300">{tr("Snapshot salvati (")}{snapshots.length})</div>
                {snapshots.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-500 bg-[#080b12] rounded-xl border border-white/[0.06]">
                    {tr("Nessuno snapshot salvato ancora.")}
                  </div>
                ) : (
                  snapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="px-3.5 py-2.5 rounded-xl bg-[#0b0f18] border border-white/10 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">{snap.name}</div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(snap.createdAt).toLocaleString(getLocale())}
                          {snap.notes ? ` · ${snap.notes}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRecall(snap)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3" /> {tr("Richiama")}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(snap)}
                          className="p-1.5 rounded-lg bg-[#151c2c] text-slate-400 hover:text-red-400 border border-white/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-400">{tr("Backup completo AURA 18 (.json)")}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="px-3 py-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-xs font-semibold text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> {tr("Esporta JSON")}
                  </button>
                  <label className="px-3 py-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" /> {tr("Importa JSON")}
                    <input type="file" accept="application/json" onChange={handleImportBackup} className="hidden" />
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'scn' && (
            <div className="flex flex-col gap-4">
              <div className="p-4 rounded-xl bg-[#0a0e17] border border-white/10 flex flex-col gap-3">
                <h3 className="text-sm font-bold text-white">{tr("Compatibilità Ufficiale Behringer X-Air Edit (.scn)")}</h3>
                <p className="text-xs text-slate-400">
                  {tr("Importa una scena")} <code className="text-cyan-300">.scn</code> {tr("creata su X-Air Edit / Mixing Station oppure esporta il tuo mix attuale in formato ASCII Behringer standard (inclusi Preamp, EQ, GEQ 31 bande, Mandate Bus/FX, DCA e Stereo Link).")}
                </p>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={scnName}
                    onChange={(e) => setScnName(e.target.value)}
                    placeholder={tr("Nome file .scn")}
                    className="flex-1 h-9 px-3 rounded-lg bg-[#060910] border border-white/15 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={handleExportScn}
                    className="h-9 px-4 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" /> {tr("Scarica .SCN")}
                  </button>
                </div>

                <div className="pt-3 border-t border-white/10 flex items-center justify-between">
                  <span className="text-xs text-slate-300 font-semibold">{tr("Hai già un file .scn sul PC o tablet?")}</span>
                  <label className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-4 h-4" /> {tr("Carica Scena .SCN")}
                    <input type="file" accept=".scn,text/plain" onChange={handleImportScn} className="hidden" />
                  </label>
                </div>
              </div>
            </div>
          )}

          {tab === 'hardware' && (
            <div className="flex flex-col gap-3">
              <div className="p-3.5 rounded-xl bg-[#0a0e17] border border-white/10 flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-300">{tr("Salva nello slot interno XR18:")}</span>
                <select
                  value={hwSlot}
                  onChange={(e) => {
                    const s = Number(e.target.value);
                    setHwSlot(s);
                    setHwName(hwSnapshots.find((x) => x.slot === s)?.name ?? '');
                  }}
                  className="h-9 px-2.5 rounded-lg bg-[#060910] border border-white/15 text-xs font-mono-num text-cyan-300"
                >
                  {hwSnapshots.map((s) => (
                    <option key={s.slot} value={s.slot}>
                      #{String(s.slot).padStart(2, '0')} {s.name ? `— ${s.name}` : tr("(Vuoto)")}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  maxLength={16}
                  value={hwName}
                  onChange={(e) => setHwName(e.target.value)}
                  placeholder={tr("Nome memoria XR18 (max 16 car.)")}
                  className="flex-1 min-w-[160px] h-9 px-3 rounded-lg bg-[#060910] border border-white/15 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    onSaveHwSnapshot(hwSlot, hwName || `Snap ${hwSlot}`);
                    setStatusMsg(tr("Salvato nello slot hardware XR18 #{v0}", { v0: String(hwSlot).padStart(2, '0') }));
                  }}
                  className="h-9 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> {tr("Scrivi su XR18")}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[340px] overflow-y-auto pr-1">
                {hwSnapshots.map((s) => {
                  const isCurrent = activeHwSnapshot === s.slot;
                  return (
                    <div
                      key={s.slot}
                      className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                        isCurrent
                          ? 'bg-cyan-500/15 border-cyan-400/50'
                          : 'bg-[#0b0f18] border-white/10'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="text-[11px] font-mono-num font-bold text-cyan-400">
                          #{String(s.slot).padStart(2, '0')}
                        </span>
                        <span className={`text-xs truncate ${s.name ? 'font-bold text-white' : 'text-slate-500 italic'}`}>
                          {s.name || tr("Slot vuoto")}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onLoadHwSnapshot(s.slot);
                          setStatusMsg(tr("Caricato slot hardware XR18 #{v0}", { v0: String(s.slot).padStart(2, '0') }));
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#162033] hover:bg-emerald-600 text-slate-200 hover:text-white text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        {tr("Carica")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
