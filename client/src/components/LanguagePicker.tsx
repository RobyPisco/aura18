import React from 'react';
import { Languages } from 'lucide-react';
import { LANGUAGES, getLang, tr, type Lang } from '@aura18/shared';
import { changeLanguage } from '../lib/language';

/** Language of this device. Each name is written in its own language, so anyone can find theirs. */
export const LanguagePicker: React.FC<{ className?: string; compact?: boolean }> = ({ className = '', compact = false }) => (
  <label className={`inline-flex items-center gap-1.5 text-xs text-slate-300 ${className}`}>
    <Languages className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
    {!compact && <span>{tr('Lingua')}</span>}
    <select
      value={getLang()}
      onChange={(e) => changeLanguage(e.target.value as Lang)}
      aria-label={tr('Lingua')}
      className="h-8 px-2 rounded-lg bg-[#0b0f17] border border-white/15 text-xs text-white cursor-pointer"
    >
      {LANGUAGES.map((l) => (
        <option key={l.id} value={l.id} lang={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  </label>
);
