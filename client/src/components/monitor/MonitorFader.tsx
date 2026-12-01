import React, { useRef } from 'react';
import { formatDb, tr } from '@aura18/shared';

/** Fader position of 0.0 dB on the XR18 fader law */
export const UNITY = 0.75;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

interface MonitorFaderProps {
  value: number; // 0..1 XR18 fader law
  onChange: (v: number) => void;
  /** Live signal 0..1 */
  meter?: number;
  /** Channel scribble color */
  color: string;
  orientation: 'horizontal' | 'vertical';
  label: string;
  /** Dim when the channel is muted or silenced by a Solo */
  inactive?: boolean;
  /** Track thickness for horizontal / width for vertical (px) */
  size?: number;
  /** Detent position (0 dB for levels, 0.5 = center for pan/balance) */
  detent?: number;
  /** Fill from the detent instead of from the start (pan / balance) */
  bipolar?: boolean;
  /** Spoken value for screen readers (defaults to dB) */
  valueText?: (v: number) => string;
  /** Read-only: shown but not movable (IEM template: visible, not editable) */
  locked?: boolean;
  /** A drag (or a key press) starts / ends: lets group faders work from a fixed snapshot */
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
}

/**
 * Stage-safe fader: RELATIVE drag (the cap never jumps to where you touch, so a stray touch
 * cannot slam a level), horizontal faders only react to sideways drags so the list still
 * scrolls vertically, gentle snap at 0 dB, full keyboard control.
 */
export const MonitorFader: React.FC<MonitorFaderProps> = ({
  value,
  onChange,
  meter,
  color,
  orientation,
  label,
  inactive = false,
  size = 40,
  detent = UNITY,
  bipolar = false,
  valueText = (x) => `${formatDb(x)} dB`,
  onGestureStart,
  onGestureEnd,
  locked = false,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; v: number; engaged: boolean } | null>(null);
  const horizontal = orientation === 'horizontal';
  const v = clamp01(value);
  const m = clamp01(meter ?? 0);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || locked) return;
    drag.current = { x: e.clientX, y: e.clientY, v, engaged: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = trackRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.engaged) {
      // Engage only on a deliberate move along the fader axis (lets the list scroll)
      const along = horizontal ? Math.abs(dx) : Math.abs(dy);
      const across = horizontal ? Math.abs(dy) : Math.abs(dx);
      if (along < 6 || along < across) return;
      d.engaged = true;
      onGestureStart?.();
    }
    const rect = el.getBoundingClientRect();
    const span = Math.max(1, horizontal ? rect.width : rect.height);
    let next = clamp01(d.v + (horizontal ? dx : -dy) / span);
    if (Math.abs(next - detent) < 0.008) next = detent;
    if (next !== v) onChange(next);
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.engaged) onGestureEnd?.();
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (locked) return;
    const step = e.shiftKey ? 0.0025 : 0.0125; // ~0.1 dB / ~0.5 dB around unity
    let next: number | null = null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = v + step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = v - step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 1;
    if (next === null) return;
    e.preventDefault();
    onGestureStart?.();
    onChange(clamp01(next));
    onGestureEnd?.();
  };

  // Center of the cap along the track (cap is 10px, so it never leaves the track)
  const at = (x: number) => `calc((100% - 10px) * ${x} + 5px)`;
  const pct = at(v);
  const meterPct = `${m * 100}%`;
  const hot = m > 0.94;

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={Number(v.toFixed(3))}
      aria-valuetext={locked ? tr("{v0}, bloccato dal fonico", { v0: valueText(v) }) : valueText(v)}
      aria-disabled={locked || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      className={`relative rounded-[10px] bg-[#23252b] outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
        locked
          ? `${horizontal ? 'w-full touch-pan-y' : 'h-full'} cursor-not-allowed`
          : horizontal
            ? 'w-full cursor-ew-resize touch-pan-y'
            : 'h-full cursor-ns-resize touch-none'
      } ${inactive ? 'opacity-45' : ''}`}
      style={horizontal ? { height: size } : { width: size }}
    >
      {/* Level: a band of the channel color up to the fader position */}
      <div
        className="absolute rounded-[10px] pointer-events-none"
        style={{
          background: `${color}33`,
          ...(bipolar
            ? horizontal
              ? { top: 0, bottom: 0, left: at(Math.min(v, detent)), width: `calc((100% - 10px) * ${Math.abs(v - detent)})` }
              : { left: 0, right: 0, bottom: at(Math.min(v, detent)), height: `calc((100% - 10px) * ${Math.abs(v - detent)})` }
            : horizontal
              ? { left: 0, top: 0, bottom: 0, width: pct }
              : { left: 0, right: 0, bottom: 0, height: pct }),
        }}
      />

      {/* Live signal: a bright stripe along the inner edge */}
      {meter !== undefined && (
        <div
          className="absolute pointer-events-none overflow-hidden rounded-full"
          style={horizontal ? { left: 6, right: 6, bottom: 5, height: 4 } : { top: 6, bottom: 6, left: 5, width: 4 }}
        >
          <div
            className="absolute rounded-full transition-[width,height] duration-75"
            style={{
              background: hot ? '#ff5a5f' : m > 0.78 ? '#f5b83d' : '#6ee7a0',
              ...(horizontal ? { left: 0, top: 0, bottom: 0, width: meterPct } : { left: 0, right: 0, bottom: 0, height: meterPct }),
            }}
          />
        </div>
      )}

      {/* Detent reference: 0 dB or center */}
      <div
        className="absolute pointer-events-none bg-white/35"
        style={horizontal ? { left: at(detent), top: 6, bottom: 6, width: 1 } : { bottom: at(detent), left: 6, right: 6, height: 1 }}
      />

      {/* Cap: a solid bar in the channel color */}
      <div
        className={`absolute pointer-events-none rounded-[5px] ${locked ? 'bg-[#6b6f78]' : 'bg-[#f3f4f6]'}`}
        style={{
          boxShadow: locked ? '0 2px 6px rgba(0,0,0,0.5)' : `0 0 0 2px ${color}, 0 2px 10px rgba(0,0,0,0.6)`,
          ...(horizontal
            ? { top: 4, bottom: 4, width: 10, left: `calc(${pct} - 5px)` }
            : { left: 4, right: 4, height: 10, bottom: `calc(${pct} - 5px)` }),
        }}
      />
    </div>
  );
};
