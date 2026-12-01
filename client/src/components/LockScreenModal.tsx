import React, { useEffect, useState } from 'react';
import { Lock, Unlock, ShieldAlert } from 'lucide-react';
import type { ConnectionStatus, MeterFrame, Song } from '@aura18/shared';

import { tr } from '@aura18/shared';
interface LockScreenModalProps {
  open: boolean;
  connection: ConnectionStatus;
  activeSong: Song | null;
  subscribeMeters: (fn: (frame: MeterFrame) => void) => () => void;
  onUnlock: () => void;
}

const PIN_KEY = 'aura18.lockPin.v1';

export function getSavedLockPin(): string {
  try {
    return localStorage.getItem(PIN_KEY) || '1818';
  } catch {
    return '1818';
  }
}

export function setSavedLockPin(pin: string): void {
  try {
    localStorage.setItem(PIN_KEY, pin);
  } catch {
    // ignore
  }
}

export const LockScreenModal: React.FC<LockScreenModalProps> = ({
  open,
  connection,
  activeSong,
  subscribeMeters,
  onUnlock,
}) => {
  const [entered, setEntered] = useState('');
  const [error, setError] = useState(false);
  const [lr, setLr] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    if (!open) return;
    setEntered('');
    setError(false);
    return subscribeMeters((m) => setLr(m.lr));
  }, [open, subscribeMeters]);

  if (!open) return null;

  const expectedPin = getSavedLockPin();

  const pressDigit = (d: string) => {
    if (entered.length >= 6) return;
    const next = entered + d;
    setEntered(next);
    setError(false);
    if (next === expectedPin) {
      onUnlock();
    } else if (next.length >= expectedPin.length) {
      setError(true);
      window.setTimeout(() => setEntered(''), 420);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-[#06080e]/95 backdrop-blur-xl flex flex-col items-center justify-center p-6 select-none">
      <div className="w-full max-w-sm rounded-3xl bg-[#0e1422] border border-white/15 shadow-2xl p-6 flex flex-col items-center gap-5">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center">
          <Lock className="w-7 h-7 text-amber-400" />
        </div>

        <div className="text-center">
          <h2 className="text-lg font-extrabold text-white">{tr("Console Bloccata (Pausa Palco)")}</h2>
          <p className="text-xs text-slate-400 mt-1">
            {tr("L'audio e le automazioni XR18 restano attivi. Inserisci il PIN per sbloccare i fader (predefinito:")} <span className="font-mono-num text-slate-300">1818</span>).
          </p>
        </div>

        {/* Live Main LR Confidence Meter */}
        <div className="w-full bg-[#070a11] rounded-xl p-3 border border-white/10 flex flex-col gap-2">
          <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-400">
            <span>{connection.mixerName}</span>
            {activeSong && <span className="text-amber-300 truncate max-w-[160px]">♪ {activeSong.title}</span>}
          </div>
          {(['L', 'R'] as const).map((ch, i) => (
            <div key={ch} className="flex items-center gap-2">
              <span className="text-[9px] font-mono-num text-slate-500 w-3">{ch}</span>
              <div className="flex-1 h-2 rounded-full bg-[#111726] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 via-amber-400 to-red-500 transition-[width] duration-75"
                  style={{ width: `${Math.min(100, (lr[i] ?? 0) * 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {/* PIN Dots */}
        <div className="flex items-center gap-3 h-8">
          {Array.from({ length: expectedPin.length }).map((_, i) => (
            <div
              key={i}
              className={`w-3.5 h-3.5 rounded-full border transition-all ${
                error
                  ? 'bg-red-500 border-red-300 scale-110'
                  : i < entered.length
                    ? 'bg-cyan-400 border-cyan-200 shadow-[0_0_8px_#22d3ee]'
                    : 'bg-white/5 border-white/25'
              }`}
            />
          ))}
        </div>
        {error && (
          <div className="text-xs text-red-400 font-bold flex items-center gap-1 -mt-3">
            <ShieldAlert className="w-3.5 h-3.5" /> {tr("PIN errato")}
          </div>
        )}

        {/* Touch Keypad */}
        <div className="grid grid-cols-3 gap-2.5 w-full">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                if (key === 'C') setEntered('');
                else if (key === '⌫') setEntered((s) => s.slice(0, -1));
                else pressDigit(key);
              }}
              className="h-12 rounded-xl bg-[#151d30] hover:bg-[#1d2842] active:scale-95 border border-white/10 text-base font-mono-num font-bold text-white cursor-pointer transition-transform"
            >
              {key}
            </button>
          ))}
        </div>

        <div className="text-[10px] text-slate-500 flex items-center gap-1">
          <Unlock className="w-3 h-3" /> {tr("Sblocco automatico appena inserisci la combinazione")}
        </div>
      </div>
    </div>
  );
};
