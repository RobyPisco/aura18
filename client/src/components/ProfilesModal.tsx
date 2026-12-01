import React, { useCallback, useEffect, useState } from 'react';
import type { ProfileParts, ProfileSummary } from '@aura18/shared';
import { Pencil, RefreshCw, Trash2, Upload, X } from 'lucide-react';

import { tr, type Txt, getLocale } from '@aura18/shared';
const T = {
  panel: '#1a1c21',
  row: '#202228',
  field: '#23252b',
  line: 'rgba(255,255,255,0.07)',
  text: '#edeef0',
  sub: '#b4b8c0',
  muted: '#8b8f98',
  danger: '#e5484d',
  ok: '#6ee7a0',
};

const PART_LABELS: Array<{ key: keyof ProfileParts; label: string; hint: string }> = [
  { key: 'mixer', label: tr("Mix e mixer"), hint: tr("Canali, EQ, dinamiche, send, effetti, routing") },
  { key: 'monitor', label: tr("Monitor e modelli in-ear"), hint: tr("Modelli, assegnazione ai mix, protezioni") },
  { key: 'devices', label: tr("Band e dispositivi"), hint: tr("Ruoli e mix dei telefoni già abbinati") },
  { key: 'lighting', label: tr("Luci e pannelli"), hint: tr("Scene, fixture, pannelli di controllo e MIDI") },
];

const when = (ts: number) =>
  new Date(ts).toLocaleString(getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = (data as { error?: Txt }).error;
    throw new Error(err ? tr(err) : tr("Errore {status}", { status: r.status }));
  }
  return data as T;
}

/** Save the whole setup under a name and restore it later, part by part */
export const ProfilesModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [loading, setLoading] = useState<{ id: string; parts: ProfileParts } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirm, setConfirm] = useState<{ id: string; action: 'overwrite' | 'delete' } | null>(null);

  const refresh = useCallback(() => {
    api<{ profiles: ProfileSummary[] }>('/api/profiles')
      .then((d) => setProfiles(d.profiles))
      .catch((e: Error) => setMessage({ text: e.message, error: true }));
  }, []);
  useEffect(refresh, [refresh]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      setMessage({ text: await fn() });
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const save = () =>
    run(async () => {
      const d = await api<{ profile: ProfileSummary }>('/api/profiles', { method: 'POST', body: JSON.stringify({ name }) });
      setName('');
      return tr("Profilo “{name}” salvato.", { name: d.profile.name });
    });

  const load = (id: string, parts: ProfileParts) =>
    run(async () => {
      const d = await api<{ loaded: ProfileParts }>(`/api/profiles/${id}/load`, { method: 'POST', body: JSON.stringify({ parts }) });
      setLoading(null);
      const names = PART_LABELS.filter((p) => d.loaded[p.key]).map((p) => p.label.toLowerCase());
      return names.length
        ? tr("Caricato: {parts}.", { parts: names.join(', ') }) + (d.loaded.mixer ? ' ' + tr("Il mixer si sta aggiornando, poi AURA lo rilegge per conferma.") : '')
        : tr('Niente da caricare.');
    });

  const pill = 'h-10 px-3 rounded-lg text-[14px] cursor-pointer disabled:opacity-40 disabled:cursor-default';

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={tr("Profili")}>
      <button type="button" aria-label={tr("Chiudi")} onClick={onClose} className="absolute inset-0 bg-black/60 cursor-default" />
      <div className="relative w-full sm:max-w-2xl sm:max-h-[90dvh] flex flex-col sm:rounded-2xl border border-white/10 shadow-2xl" style={{ background: T.panel, color: T.text }}>
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b" style={{ borderColor: T.line }}>
          <div>
            <h2 className="text-[18px] font-semibold">{tr("Profili")}</h2>
            <p className="text-[13px]" style={{ color: T.muted }}>
              {tr("Salva tutta la configurazione con un nome, per esempio “Pub piccolo” o “Festival”, e ricaricala quando serve.")}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Chiudi")} className="w-11 h-11 -mr-2 rounded-xl flex items-center justify-center hover:bg-white/5 cursor-pointer" style={{ color: T.sub }}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) save();
            }}
          >
            <input
              type="text"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder={tr("Nome del profilo")}
              aria-label={tr("Nome del nuovo profilo")}
              className="h-11 flex-1 px-3 rounded-xl border border-white/10 text-[15px] outline-none focus:border-white/40"
              style={{ background: T.field, color: T.text }}
            />
            <button type="submit" disabled={busy || !name.trim()} className="h-11 px-4 rounded-xl text-[15px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-default" style={{ background: T.text, color: T.panel }}>
              {tr("Salva la configurazione attuale")}
            </button>
          </form>

          {message && (
            <p role="status" className="text-[14px] px-3 py-2 rounded-lg" style={{ background: T.row, color: message.error ? T.danger : T.ok }}>
              {message.text}
            </p>
          )}

          {profiles.length === 0 ? (
            <p className="text-[14px]" style={{ color: T.muted }}>
              {tr("Nessun profilo salvato.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {profiles.map((p) => (
                <li key={p.id} className="rounded-xl px-3 py-2.5 flex flex-col gap-2" style={{ background: T.row }}>
                  <div className="flex items-center gap-2">
                    {renaming?.id === p.id ? (
                      <form
                        className="flex-1 flex gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          run(async () => {
                            await api(`/api/profiles/${p.id}`, { method: 'PATCH', body: JSON.stringify({ name: renaming.name }) });
                            setRenaming(null);
                            return tr('Nome cambiato.');
                          });
                        }}
                      >
                        <input
                          autoFocus
                          value={renaming.name}
                          maxLength={40}
                          onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                          aria-label={tr("Nuovo nome")}
                          className="h-10 flex-1 px-3 rounded-lg border border-white/10 text-[15px] outline-none"
                          style={{ background: T.field, color: T.text }}
                        />
                        <button type="submit" className={pill} style={{ background: T.field }}>
                          {tr("Salva")}
                        </button>
                        <button type="button" onClick={() => setRenaming(null)} className={pill} style={{ color: T.sub }}>
                          {tr("Annulla")}
                        </button>
                      </form>
                    ) : (
                      <div className="flex-1 min-w-0">
                        <div className="text-[15px] font-medium truncate">{p.name}</div>
                        <div className="text-[12px]" style={{ color: T.muted }}>
                          {tr("Aggiornato il")} {when(p.updatedAt)}
                        </div>
                      </div>
                    )}
                    {renaming?.id !== p.id && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setLoading({ id: p.id, parts: { ...p.parts } })}
                          className={`${pill} flex items-center gap-1.5 font-semibold`}
                          style={{ background: T.field }}
                        >
                          <Upload className="w-4 h-4" /> {tr("Carica")}
                        </button>
                        <button type="button" title={tr("Aggiorna con la configurazione attuale")} aria-label={tr("Aggiorna {name} con la configurazione attuale", { name: p.name })} onClick={() => setConfirm({ id: p.id, action: 'overwrite' })} className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/5 cursor-pointer" style={{ color: T.sub }}>
                          <RefreshCw className="w-4.5 h-4.5" />
                        </button>
                        <button type="button" title={tr("Rinomina")} aria-label={tr("Rinomina {name}", { name: p.name })} onClick={() => setRenaming({ id: p.id, name: p.name })} className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/5 cursor-pointer" style={{ color: T.sub }}>
                          <Pencil className="w-4.5 h-4.5" />
                        </button>
                        <button type="button" title={tr("Elimina")} aria-label={tr("Elimina {name}", { name: p.name })} onClick={() => setConfirm({ id: p.id, action: 'delete' })} className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/5 cursor-pointer" style={{ color: T.sub }}>
                          <Trash2 className="w-4.5 h-4.5" />
                        </button>
                      </>
                    )}
                  </div>

                  {confirm?.id === p.id && (
                    <div className="flex flex-wrap items-center gap-2 text-[14px]">
                      <span style={{ color: T.sub }}>
                        {confirm.action === 'delete' ? tr("Eliminare questo profilo?") : tr("Sostituire il profilo con la configurazione attuale?")}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          run(async () => {
                            setConfirm(null);
                            if (confirm.action === 'delete') {
                              await api(`/api/profiles/${p.id}`, { method: 'DELETE' });
                              return tr("Profilo “{name}” eliminato.", { name: p.name });
                            }
                            await api(`/api/profiles/${p.id}/overwrite`, { method: 'POST', body: '{}' });
                            return tr("Profilo “{name}” aggiornato.", { name: p.name });
                          })
                        }
                        className={`${pill} font-semibold`}
                        style={confirm.action === 'delete' ? { background: T.danger, color: '#fff' } : { background: T.text, color: T.panel }}
                      >
                        {confirm.action === 'delete' ? tr("Elimina") : tr("Aggiorna")}
                      </button>
                      <button type="button" onClick={() => setConfirm(null)} className={pill} style={{ color: T.sub }}>
                        {tr("Annulla")}
                      </button>
                    </div>
                  )}

                  {loading?.id === p.id && (
                    <div className="flex flex-col gap-2 pt-1 border-t" style={{ borderColor: T.line }}>
                      <span className="text-[13px] pt-2" style={{ color: T.sub }}>
                        {tr("Cosa vuoi caricare?")}
                      </span>
                      {PART_LABELS.map((part) => (
                        <label key={part.key} className={`flex items-start gap-3 ${p.parts[part.key] ? 'cursor-pointer' : 'opacity-40'}`}>
                          <input
                            type="checkbox"
                            disabled={!p.parts[part.key]}
                            checked={loading.parts[part.key]}
                            onChange={(e) => setLoading({ id: p.id, parts: { ...loading.parts, [part.key]: e.target.checked } })}
                            className="mt-0.5 w-5 h-5 accent-[#6ee7a0] cursor-pointer"
                          />
                          <span className="flex flex-col">
                            <span className="text-[15px]">{part.label}</span>
                            <span className="text-[12px]" style={{ color: T.muted }}>
                              {part.hint}
                            </span>
                          </span>
                        </label>
                      ))}
                      {loading.parts.mixer && (
                        <p className="text-[13px] leading-snug" style={{ color: T.sub }}>
                          {tr("Il mixer riceve tutti i valori del profilo: abbassa le cuffie e i monitor. Se serve, “Ripristina tutto” nel menu strumenti lo riporta com’era.")}
                        </p>
                      )}
                      <div className="flex gap-2 justify-end">
                        <button type="button" onClick={() => setLoading(null)} className={pill} style={{ color: T.sub }}>
                          {tr("Annulla")}
                        </button>
                        <button
                          type="button"
                          disabled={busy || !Object.values(loading.parts).some(Boolean)}
                          onClick={() => load(p.id, loading.parts)}
                          className={`${pill} font-semibold`}
                          style={{ background: T.text, color: T.panel }}
                        >
                          {tr("Carica il profilo")}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
