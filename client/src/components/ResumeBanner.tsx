import React from 'react';
import { tr } from '@aura18/shared';
import { RotateCcw, X } from 'lucide-react';
import type { BackingView } from './BackingBar';
import { HoldButton } from './HoldButton';

/** Same hold as Play: resuming starts the PA in the middle of a song */
const RESUME_HOLD_MS = 1000;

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
  /** No link to AURA: nothing can be sent */
  offline?: boolean;
}

/**
 * After AURA restarted in the middle of a song: one big hold-to-resume "Riprendi <titolo> da m:ss"
 * button. The song is already loaded at that point; nothing plays until someone holds it.
 */
export const ResumeBanner: React.FC<ResumeBannerProps> = ({ backing, canControl, onAction, offline = false }) => {
  const offer = backing?.resume;
  if (!backing || !offer) return null;
  const loading = backing.status === 'loading';
  const warned = backing.warnings.length > 0 && backing.status !== 'playing';
  const label = tr('Riprendi {title} da {time}', { title: offer.title, time: mmss(offer.fromSec) });

  return (
    <div className="shrink-0 px-2 sm:px-4 py-2 bg-amber-500/10 border-b border-amber-400/40 flex flex-col gap-1.5 min-w-0" role="alert">
      <p className="text-xs sm:text-sm text-amber-200">
        {tr('AURA si è riavviata durante un brano (era a {time}).', { time: mmss(offer.positionSec) })}{' '}
        {canControl && onAction && <span className="text-amber-100/80">{tr('Tieni premuto per riprendere.')}</span>}
      </p>
      {canControl && onAction ? (
        <div className="flex items-stretch gap-2 min-w-0">
          <HoldButton
            holdMs={RESUME_HOLD_MS}
            disabled={loading || !backing.supported || offline}
            onConfirm={() => onAction('resume')}
            aria-label={label}
            holdingLabel={<span className="text-lg sm:text-2xl font-extrabold">{tr('Tieni…')}</span>}
            fillClassName="bg-white/40"
            innerClassName="flex items-center gap-3 min-w-0"
            className="flex-1 min-w-0 min-h-16 px-3 sm:px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center cursor-pointer disabled:opacity-50 disabled:cursor-wait"
          >
            <RotateCcw className="w-7 h-7 shrink-0" />
            {loading ? (
              <span className="font-extrabold text-lg sm:text-2xl">{tr('Preparazione…')}</span>
            ) : (
              <span className="min-w-0 flex flex-col sm:flex-row sm:items-baseline sm:gap-2 text-left leading-tight">
                <span className="font-extrabold text-lg sm:text-2xl truncate">{tr('Riprendi {title}', { title: offer.title })}</span>
                <span className="font-bold text-base sm:text-2xl whitespace-nowrap">{tr('da {time}', { time: mmss(offer.fromSec) })}</span>
              </span>
            )}
          </HoldButton>
          <button
            type="button"
            onClick={() => onAction('dismiss')}
            aria-label={tr('Non riprendere')}
            title={tr('Non riprendere')}
            className="w-14 shrink-0 rounded-xl bg-[#151c2c] hover:bg-[#1e273d] border border-white/10 text-slate-300 flex items-center justify-center cursor-pointer"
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
          <HoldButton
            holdMs={RESUME_HOLD_MS}
            disabled={offline}
            onConfirm={() => onAction('force')}
            holdingLabel={tr('Tieni…')}
            className="h-10 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 font-bold cursor-pointer"
          >
            {tr('Riprendi comunque')}
          </HoldButton>
        </div>
      )}
    </div>
  );
};
