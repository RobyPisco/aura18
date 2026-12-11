import React, { useEffect, useState } from 'react';
import { tr } from '@aura18/shared';
import type { CommandNotice, LinkStatus } from '../hooks/useMixerStore';

/** Shown only if the link stays down this long: a quick Wi-Fi blip does not flash anything */
const SHOW_AFTER_MS = 1500;
/** How long a "Play non inviato" notice stays */
const NOTICE_MS = 6000;

function noticeText(n: CommandNotice): string {
  if (n.reason === 'offline')
    return n.kind === 'play' ? tr('Play non inviato: AURA non è raggiungibile.') : tr('Stop non inviato: AURA non è raggiungibile.');
  if (n.reason === 'already_playing') return tr('La base sta già suonando: per ripartire da capo tieni premuto “Da capo”.');
  if (n.reason === 'late')
    return n.kind === 'play' ? tr('Play arrivato in ritardo: annullato.') : tr('Stop arrivato in ritardo: annullato.');
  return n.kind === 'play' ? tr('Play non confermato: controlla se la base è partita.') : tr('Stop non confermato: controlla se la base si è fermata.');
}

/**
 * Small, unobtrusive pill at the top: "connessione persa / riconnessione…" while the link to AURA
 * is down, and a short notice when a Play/Stop did not go through (they are never sent later).
 */
export const ConnectionBanner: React.FC<{
  link: LinkStatus;
  notice: CommandNotice | null;
  onRetry: () => void;
  onDismissNotice: () => void;
}> = ({ link, notice, onRetry, onDismissNotice }) => {
  const [now, setNow] = useState(() => Date.now());
  const down = link.status !== 'online';
  useEffect(() => {
    if (!down && !notice) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [down, notice]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(onDismissNotice, Math.max(0, notice.at + NOTICE_MS - Date.now()));
    return () => clearTimeout(t);
  }, [notice, onDismissNotice]);

  const showLink = down && now - link.since >= SHOW_AFTER_MS;
  if (!showLink && !notice) return null;
  const secs = link.retryAt ? Math.max(0, Math.ceil((link.retryAt - now) / 1000)) : 0;

  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-[90] flex flex-col items-center gap-1.5 px-2" role="status" aria-live="polite">
      {showLink && (
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-amber-400/40 bg-[#1a1408]/95 px-3 py-1.5 text-xs font-semibold text-amber-200 shadow-lg backdrop-blur">
          <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
          <span>
            {tr('Connessione persa')} · {secs > 0 ? tr('nuovo tentativo tra {s} s', { s: secs }) : tr('riconnessione…')}
          </span>
          {secs > 0 && (
            <button type="button" onClick={onRetry} className="ml-1 rounded-full bg-amber-400/20 px-2 py-0.5 text-amber-100 hover:bg-amber-400/30">
              {tr('Riprova')}
            </button>
          )}
        </div>
      )}
      {notice && (
        <button
          type="button"
          onClick={onDismissNotice}
          className="pointer-events-auto rounded-full border border-rose-400/50 bg-[#1c0b10]/95 px-3 py-1.5 text-xs font-semibold text-rose-200 shadow-lg backdrop-blur"
        >
          {noticeText(notice)}
        </button>
      )}
    </div>
  );
};
