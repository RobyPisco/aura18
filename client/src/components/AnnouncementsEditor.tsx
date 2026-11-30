import React from 'react';
import type { BackingAnnouncement } from '@aura18/shared';
import { Megaphone, Plus, Trash2 } from 'lucide-react';
import { formatDuration } from './SetlistPanel';

/** "1:12" or "72" -> 72 seconds; null if not a time */
export function parseTime(s: string): number | null {
  const t = s.trim();
  const m = /^(\d{1,2}):([0-5]?\d(?:[.,]\d)?)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2].replace(',', '.'));
  if (/^\d{1,4}(?:[.,]\d)?$/.test(t)) return Number(t.replace(',', '.'));
  return null;
}

interface AnnouncementsEditorProps {
  value: BackingAnnouncement[];
  onChange: (next: BackingAnnouncement[]) => void;
}

/**
 * Spoken announcements for the backing tracks: a time and a short text ("Ritornello").
 * They are read by the computer's Italian voice and heard only in the in-ears (channel 5).
 */
export const AnnouncementsEditor: React.FC<AnnouncementsEditorProps> = ({ value, onChange }) => {
  const update = (id: string, patch: Partial<BackingAnnouncement>) =>
    onChange(value.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const sorted = () => [...value].sort((a, b) => a.timeSec - b.timeSec);

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-white/10 bg-[#070a10] p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
          <Megaphone className="w-3.5 h-3.5 text-amber-300" /> Annunci in cuffia
        </span>
        <button
          type="button"
          onClick={() => {
            const last = value.reduce((m, a) => Math.max(m, a.timeSec), -10);
            onChange([...value, { id: `ann-${Date.now()}`, timeSec: Math.max(0, last + 10), text: '' }]);
          }}
          className="h-7 px-2 rounded-md bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-[11px] text-slate-200 flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Aggiungi
        </button>
      </div>
      {value.length === 0 ? (
        <p className="text-[11px] text-slate-500">
          Una voce dice il testo al momento scelto, insieme a click e cue: lo sentite solo in cuffia, mai al pubblico.
        </p>
      ) : (
        value.map((a) => (
          <div key={a.id} className="flex items-center gap-1.5">
            <input
              defaultValue={formatDuration(a.timeSec)}
              onBlur={(e) => {
                const t = parseTime(e.target.value);
                if (t === null) e.target.value = formatDuration(a.timeSec);
                else update(a.id, { timeSec: t });
              }}
              aria-label="Momento dell'annuncio (min:sec)"
              placeholder="1:12"
              inputMode="numeric"
              className="h-8 w-16 px-2 rounded-md bg-[#0b0f17] border border-white/15 text-xs font-mono-num text-white"
            />
            <input
              value={a.text}
              onChange={(e) => update(a.id, { text: e.target.value })}
              onBlur={() => onChange(sorted())}
              aria-label="Testo dell'annuncio"
              placeholder="Ritornello"
              maxLength={200}
              className="h-8 flex-1 min-w-0 px-2 rounded-md bg-[#0b0f17] border border-white/15 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => onChange(value.filter((x) => x.id !== a.id))}
              aria-label={`Elimina l'annuncio ${a.text || ''}`}
              className="w-8 h-8 rounded-md flex items-center justify-center text-slate-500 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))
      )}
    </div>
  );
};
