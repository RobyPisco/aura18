import React, { useMemo } from 'react';
import { type EqBand, eqFreqNormToHz, evaluateTotalEqDb } from '@aura18/shared';

interface MiniEqCurveProps {
  bands?: EqBand[];
  eqOn?: boolean;
  hpfOn?: boolean;
  hpfFreq?: number;
  accentHex?: string;
}

export const MiniEqCurve: React.FC<MiniEqCurveProps> = ({
  bands = [],
  eqOn = false,
  hpfOn = false,
  hpfFreq,
  accentHex = '#06b6d4',
}) => {
  const pathD = useMemo(() => {
    const W = 68;
    const H = 26;
    const pts: string[] = [];
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const hz = eqFreqNormToHz(t);
      const db = eqOn
        ? evaluateTotalEqDb(bands, hz, hpfOn, hpfFreq)
        : hpfOn
          ? evaluateTotalEqDb([], hz, true, hpfFreq)
          : 0;
      const x = t * W;
      const y = H / 2 - (Math.max(-15, Math.min(15, db)) / 15) * (H / 2 - 2);
      pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [bands, eqOn, hpfOn, hpfFreq]);

  return (
    <div className="w-full h-[28px] rounded bg-[#070a10] border border-white/[0.06] overflow-hidden relative flex items-center justify-center">
      <svg width="68" height="26" viewBox="0 0 68 26" preserveAspectRatio="none" className="w-full h-full">
        <line x1="0" y1="13" x2="68" y2="13" stroke="rgba(148,163,184,0.16)" strokeWidth="1" strokeDasharray="2 2" />
        <path
          d={pathD}
          fill="none"
          stroke={eqOn || hpfOn ? accentHex : '#475569'}
          strokeWidth={eqOn || hpfOn ? 1.5 : 1}
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
};
