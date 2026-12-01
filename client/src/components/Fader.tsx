import React, { useRef } from 'react';

import { tr } from '@aura18/shared';
interface FaderProps {
  value: number; // 0..1
  onChange: (val: number) => void;
  meter?: number; // 0..1
  meterRight?: number; // optional stereo right meter
  gr?: number; // 0..1 gain reduction
  isMaster?: boolean;
  accentHex?: string;
  heightClass?: string;
  /** High-precision relative drag mode (0.1 dB surgical steps) */
  fineMode?: boolean;
}

const DB_MARKS = [
  { label: '+10', pos: 1.0 },
  { label: '+5', pos: 0.875 },
  { label: '0', pos: 0.75, unity: true },
  { label: '-5', pos: 0.625 },
  { label: '-10', pos: 0.5 },
  { label: '-20', pos: 0.375 },
  { label: '-30', pos: 0.25 },
  { label: '-50', pos: 0.125 },
  { label: '-∞', pos: 0.0 },
];

export const Fader: React.FC<FaderProps> = ({
  value,
  onChange,
  meter = 0,
  meterRight,
  gr = 0,
  isMaster = false,
  accentHex = '#06b6d4',
  heightClass = 'h-full',
  fineMode = false,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const dragStartRef = useRef<{ y: number; startVal: number } | null>(null);

  const updateFromClientY = (clientY: number, shiftHeld = false) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 18;
    const usable = Math.max(1, rect.height - pad * 2);

    if ((fineMode || shiftHeld) && dragStartRef.current) {
      // Surgical 1/5th relative motion (no jump on touch, 0.1dB accuracy!)
      const dy = dragStartRef.current.y - clientY;
      const deltaNorm = (dy / usable) * 0.2;
      const clamped = Math.max(0, Math.min(1, dragStartRef.current.startVal + deltaNorm));
      onChange(clamped);
      return;
    }

    const rel = 1 - (clientY - (rect.top + pad)) / usable;
    const clamped = Math.max(0, Math.min(1, rel));
    // Gentle magnetic snap near 0.0 dB (0.75)
    const snapped = Math.abs(clamped - 0.75) < 0.012 ? 0.75 : clamped;
    onChange(snapped);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
    dragStartRef.current = { y: e.clientY, startVal: value };
    if (!fineMode && !e.shiftKey) {
      updateFromClientY(e.clientY, false);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!draggingRef.current) return;
    updateFromClientY(e.clientY, e.shiftKey);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    draggingRef.current = false;
    dragStartRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onDoubleClick = () => onChange(0.75); // Unity 0.0 dB

  const clampedVal = Math.max(0, Math.min(1, value));
  const clampedMeter = Math.max(0, Math.min(1, meter));
  const clampedMeterR = meterRight !== undefined ? Math.max(0, Math.min(1, meterRight)) : null;

  return (
    <div className={`relative flex items-stretch justify-center gap-1 sm:gap-1.5 select-none ${heightClass}`}>
      {/* dB Scale (auto-hidden on compact phone screens to fit 6-12 strips!) */}
      <div className="fader-db-scale relative w-5 text-[8px] font-mono-num text-slate-500 pointer-events-none my-[14px]">
        {DB_MARKS.map((m) => (
          <div
            key={m.label}
            style={{ bottom: `${m.pos * 100}%` }}
            className={`absolute right-0 translate-y-1/2 leading-none ${
              m.unity ? 'text-cyan-400 font-semibold' : ''
            }`}
          >
            {m.label}
          </div>
        ))}
      </div>

      {/* Fader Track */}
      <div
        ref={trackRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        className="fader-track-box relative w-9 flex justify-center cursor-ns-resize touch-none"
        title={tr("Trascina · Doppio clic per 0.0 dB")}
      >
        {/* Recessed slot */}
        <div className="my-[14px] w-1.5 rounded-full bg-[#06080c] border border-white/5 shadow-inner relative overflow-hidden">
          {/* Active glow fill below cap */}
          <div
            className="absolute bottom-0 left-0 right-0 rounded-full opacity-75"
            style={{
              height: `${clampedVal * 100}%`,
              background: isMaster
                ? 'linear-gradient(to top, #991b1b, #ef4444)'
                : `linear-gradient(to top, ${accentHex}44, ${accentHex})`,
            }}
          />
        </div>

        {/* 0dB Unity notch */}
        <div
          className="absolute left-0.5 right-0.5 h-[1px] bg-cyan-400/40 pointer-events-none"
          style={{ bottom: `calc(14px + (100% - 28px) * 0.75)` }}
        />

        {/* Metallic Fader Cap */}
        <div
          className={`fader-cap-box absolute left-1/2 -translate-x-1/2 w-8 h-8 rounded-[5px] border border-white/15 flex items-center justify-center pointer-events-none ${
            isMaster ? 'fader-cap-master' : 'fader-cap'
          }`}
          style={{
            bottom: `calc(14px + (100% - 28px) * ${clampedVal} - 14px)`,
          }}
        >
          <div
            className="fader-cap-line w-6 h-[2px] rounded-full"
            style={{
              backgroundColor: isMaster ? '#fef2f2' : accentHex,
              boxShadow: `0 0 6px ${isMaster ? '#ef4444' : accentHex}`,
            }}
          />
        </div>
      </div>

      {/* Vertical LED Meter(s) + GR */}
      <div className="flex gap-[2px] my-[14px] pointer-events-none">
        <div
          className="relative w-[6px] h-full rounded-[2px] border border-white/10 overflow-hidden"
          style={{
            background:
              'linear-gradient(to top, #10b981 0%, #22c55e 62%, #eab308 78%, #f97316 88%, #ef4444 94%)',
          }}
        >
          {/* Dark mask covering the unlit top portion so colors stay anchored to true dB scale */}
          <div
            className="absolute top-0 left-0 right-0 bg-[#070a0f] transition-[height] duration-75"
            style={{ height: `${(1 - clampedMeter) * 100}%` }}
          />
          {/* Subtle hardware LED segment grid */}
          <div
            className="absolute inset-0 opacity-45"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to bottom, transparent 0px, transparent 2px, #070a0f 2px, #070a0f 3px)',
            }}
          />
          {clampedMeter > 0.94 && (
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-red-500 shadow-[0_0_6px_#ef4444]" />
          )}
        </div>

        {clampedMeterR !== null && (
          <div
            className="relative w-[6px] h-full rounded-[2px] border border-white/10 overflow-hidden"
            style={{
              background:
                'linear-gradient(to top, #10b981 0%, #22c55e 62%, #eab308 78%, #f97316 88%, #ef4444 94%)',
            }}
          >
            <div
              className="absolute top-0 left-0 right-0 bg-[#070a0f] transition-[height] duration-75"
              style={{ height: `${(1 - clampedMeterR) * 100}%` }}
            />
            <div
              className="absolute inset-0 opacity-45"
              style={{
                backgroundImage:
                  'repeating-linear-gradient(to bottom, transparent 0px, transparent 2px, #070a0f 2px, #070a0f 3px)',
              }}
            />
            {clampedMeterR > 0.94 && (
              <div className="absolute top-0 left-0 right-0 h-1.5 bg-red-500 shadow-[0_0_6px_#ef4444]" />
            )}
          </div>
        )}

        {clampedMeterR === null && (
          <div
            className="relative w-[4px] h-full rounded-[2px] bg-[#070a0f] border border-white/[0.04] overflow-hidden"
            title={tr("Gain Reduction (Compressore)")}
          >
            <div
              className="absolute top-0 left-0 right-0 bg-amber-400 transition-[height] duration-75"
              style={{
                height: `${Math.min(1, gr) * 100}%`,
                boxShadow: gr > 0.02 ? '0 0 5px #f59e0b' : 'none',
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
