import React, { useEffect, useRef, useState } from 'react';

interface HoldButtonProps {
  /** 0 = a normal tap; otherwise how long to hold before it fires (stage-safe) */
  holdMs: number;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  /** Colour of the fill that grows while holding */
  fillClassName?: string;
  title?: string;
  'aria-label'?: string;
  /** Shown instead of the children while holding */
  holdingLabel?: React.ReactNode;
  children: React.ReactNode;
}

/** A button that, when holdMs > 0, fires only after being held (fill shows the progress) */
export const HoldButton: React.FC<HoldButtonProps> = ({ holdMs, onConfirm, disabled, className = '', fillClassName = 'bg-white/30', title, holdingLabel, children, ...rest }) => {
  const [hold, setHold] = useState(0);
  const start = useRef<number | null>(null);
  const raf = useRef<number | null>(null);

  const cancel = () => {
    start.current = null;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setHold(0);
  };
  const begin = () => {
    start.current = performance.now();
    const step = () => {
      if (start.current === null) return;
      const p = Math.min(1, (performance.now() - start.current) / holdMs);
      setHold(p);
      if (p >= 1) {
        cancel();
        onConfirm();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => cancel, []);
  useEffect(() => {
    if (disabled || holdMs <= 0) cancel();
  }, [disabled, holdMs]);

  if (holdMs <= 0)
    return (
      <button type="button" disabled={disabled} onClick={onConfirm} className={className} title={title} aria-label={rest['aria-label']}>
        {children}
      </button>
    );

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={rest['aria-label']}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && start.current === null) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={cancel}
      onContextMenu={(e) => e.preventDefault()}
      className={`relative overflow-hidden touch-none select-none ${className}`}
    >
      <span className={`absolute inset-y-0 left-0 pointer-events-none ${fillClassName}`} style={{ width: `${hold * 100}%` }} aria-hidden />
      <span className="relative flex items-center gap-1.5 min-w-0">{hold > 0 && holdingLabel ? holdingLabel : children}</span>
    </button>
  );
};
