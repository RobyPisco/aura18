import React from 'react';
import { tr } from '@aura18/shared';
import { RotateCcw, X } from 'lucide-react';
import type { BackingView } from './BackingBar';

export type ResumeAction = 'resume' | 'force' | 'dismiss';

const mmss = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

interface ResumeBannerProps {
  backing: BackingView | null;
  /** This device may start/stop the backing tracks */
  canControl: boolean;
  onAction?: (action: ResumeAction) => void;
}

/**
 * After AURA restarted in the middle of a song: one big "Riprendi <titolo> da m:ss" button.
 * The song is already loaded at that point; nothing plays until someone taps it.
 */
export const ResumeBanner: React.FC<ResumeBannerProps> = ({ backing, canControl, onAction }) => {
  const offer = backing?.resume;
  if (!backing || !offer) return null;
  const loading = backing.status === 'loading';
  const warned = backing.warnings.length > 0 && backing.status !== 'playing';
  const label = tr('Riprendi {title} da {time}', { title: offer.title, time: mmss(offer.fromSec) });

  return (
    <div className="shrink-0 px-2 sm:px-4 py-2 bg-amber-500/10 border-b border-amber-400/40 flex flex-col gap-1.5" role="alert">
      <p className="text-xs text-amber-200">
        {tr('AURA si è riavviata durante un brano (era a {time}).', { time: mmss(offer.positionSec) })}
      </p>
      {canControl && onAction ? (
        <div className="flex items-stretch gap-2">
          <button
            type="button"
            disabled={loading || !backing.supported}
            onClick={() => onAction('resume')}
            className="flex-1 min-h-16 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-lg sm:text-2xl flex items-center justify-center gap-3 cursor-pointer disabled:opacity-50 disabled:cursor-wait"
          >
            <RotateCcw className="w-7 h-7 shrink-0" />
            <span className="truncate">{loading ? tr('Preparazione…') : label}</span>
          </button>
          <button
            type="button"
            onClick={() => onAction('dismiss')}
            aria-label={tr('Non riprendere')}
            title={tr('Non riprendere')}
            className="w-14 rounded-xl bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <X className="w-6 h-6" />
          </button>
        </div>
      ) : (
        <p className="text-lg font-bold text-amber-100">{label}</p>
      )}
      {canControl && onAction && warned && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
          <span className="flex-1 min-w-[200px]">{backing.warnings.map((w) => tr(w)).join(' ')}</span>
          <button
            type="button"
            onClick={() => onAction('force')}
            className="h-8 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 font-bold cursor-pointer"
          >
            {tr('Riprendi comunque')}
          </button>
        </div>
      )}
    </div>
  );
};
