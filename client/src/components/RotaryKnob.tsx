import React, { useRef } from 'react';

import { tr } from '@aura18/shared';
interface RotaryKnobProps {
  value: number; // 0..1
  onChange: (val: number) => void;
  label?: string;
  valueText?: string;
  size?: number;
  accent?: string;
  bipolar?: boolean;
  defaultValue?: number;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  value,
  onChange,
  label,
  valueText,
  size = 44,
  accent = '#06b6d4',
  bipolar = false,
  defaultValue = 0.5,
}) => {
  const startYRef = useRef<number | null>(null);
  const startValRef = useRef<number>(value);

  const clamped = Math.max(0, Math.min(1, value));
  const minAngle = -135;
  const maxAngle = 135;
  const angle = minAngle + clamped * (maxAngle - minAngle);

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    startYRef.current = e.clientY;
    startValRef.current = clamped;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (startYRef.current === null) return;
    const dy = startYRef.current - e.clientY;
    const sensitivity = e.shiftKey ? 400 : 150;
    const next = Math.max(0, Math.min(1, startValRef.current + dy / sensitivity));
    onChange(next);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    startYRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const r = size / 2 - 4;
  const cx = size / 2;
  const cy = size / 2;

  const polar = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const arcPath = (startDeg: number, endDeg: number) => {
    const s = polar(startDeg);
    const e = polar(endDeg);
    const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const sweep = endDeg >= startDeg ? 1 : 0;
    return `M ${s.x} ${s.y} A ${r} ${r} 0 ${largeArc} ${sweep} ${e.x} ${e.y}`;
  };

  const activeStart = bipolar ? 0 : minAngle;
  const activeEnd = angle;

  return (
    <div className="flex flex-col items-center gap-0.5 select-none">
      {label && <span className="text-[10px] uppercase tracking-wider text-slate-400 font-medium">{label}</span>}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => onChange(defaultValue)}
        className="relative cursor-ns-resize touch-none"
        style={{ width: size, height: size }}
        title={tr("Trascina su/giù · Shift per precisione · Doppio clic per reset")}
      >
        <svg width={size} height={size} className="overflow-visible">
          {/* Track */}
          <path
            d={arcPath(minAngle, maxAngle)}
            fill="none"
            stroke="#1e2536"
            strokeWidth={3.5}
            strokeLinecap="round"
          />
          {/* Value arc */}
          {Math.abs(activeEnd - activeStart) > 1 && (
            <path
              d={arcPath(activeStart, activeEnd)}
              fill="none"
              stroke={accent}
              strokeWidth={3.5}
              strokeLinecap="round"
              style={{ filter: `drop-shadow(0 0 4px ${accent}88)` }}
            />
          )}
          {/* Inner metallic dial */}
          <circle
            cx={cx}
            cy={cy}
            r={r - 5}
            fill="url(#knobGrad)"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth={1}
          />
          <defs>
            <linearGradient id="knobGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>
          {/* Pointer line */}
          <g transform={`rotate(${angle} ${cx} ${cy})`}>
            <line
              x1={cx}
              y1={cy - 3}
              x2={cx}
              y2={cy - r + 7}
              stroke={accent}
              strokeWidth={2}
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>
      {valueText && (
        <span className="text-[10px] font-mono-num text-slate-300 leading-none">{valueText}</span>
      )}
    </div>
  );
};
