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
  /** Released before the hold completed (e.g. show a "hold to…" hint) */
  onShortPress?: () => void;
  /** Classes of the content wrapper (hold mode) */
  innerClassName?: string;
  /**
   * Inside a scrolling list: the page keeps native vertical scrolling (touch-action: pan-y) and
   * the hold is a long press. A finger that moves more than SCROLL_SLOP_PX, or a scroll the
   * browser takes over, cancels it (no short-press either).
   */
  scrollable?: boolean;
  children: React.ReactNode;
}

/** Movement that turns a long press into a scroll (cancels the hold) */
export const SCROLL_SLOP_PX = 10;

/** A button that, when holdMs > 0, fires only after being held (fill shows the progress) */
export const HoldButton: React.FC<HoldButtonProps> = ({ holdMs, onConfirm, disabled, className = '', fillClassName = 'bg-white/30', title, holdingLabel, onShortPress, innerClassName = 'flex items-center gap-1.5 min-w-0', scrollable = false, children, ...rest }) => {
  const [hold, setHold] = useState(0);
  const start = useRef<number | null>(null);
  /** Where the finger went down (scrollable mode) */
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const raf = useRef<number | null>(null);
  /** Always the latest callback: props can change while the finger is down */
  const confirmRef = useRef(onConfirm);
  confirmRef.current = onConfirm;
  const release = () => {
    const wasHolding = start.current !== null;
    cancel();
    if (wasHolding) onShortPress?.();
  };

  const cancel = () => {
    start.current = null;
    origin.current = null;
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
        confirmRef.current();
        return;
      }
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  };
  useEffect(() => cancel, []);
  // Safety net: the end of the touch is seen even if it never reaches the button (scroll taken
  // over by the browser, node re-rendered): a hold can never complete with no finger down
  useEffect(() => {
    if (hold <= 0) return;
    const end = (e: PointerEvent) => {
      const o = origin.current;
      if (o && o.id !== e.pointerId) return;
      if (start.current !== null) cancel();
    };
    window.addEventListener('pointercancel', end);
    window.addEventListener('pointerup', end);
    return () => {
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('pointerup', end);
    };
  }, [hold > 0]);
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
        if (scrollable) {
          // No pointer capture: the browser must stay free to scroll the list
          origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        } else e.currentTarget.setPointerCapture(e.pointerId);
        begin();
      }}
      onPointerMove={(e) => {
        const o = origin.current;
        if (!o || o.id !== e.pointerId || start.current === null) return;
        if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > SCROLL_SLOP_PX) cancel(); // it is a scroll
      }}
      onPointerUp={release}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && start.current === null) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={release}
      onContextMenu={(e) => e.preventDefault()}
      className={`relative overflow-hidden ${scrollable ? 'touch-pan-y' : 'touch-none'} select-none [-webkit-touch-callout:none] ${className}`}
    >
      <span className={`absolute inset-y-0 left-0 pointer-events-none ${fillClassName}`} style={{ width: `${hold * 100}%` }} aria-hidden />
      {/* pointer-events-none: the finger's target is always the button itself. The label swaps to
          holdingLabel under the finger; a touched node removed from the page would receive the
          pointercancel of a scroll and the hold would go on by itself */}
      <span className={`relative pointer-events-none ${innerClassName}`}>{hold > 0 && holdingLabel ? holdingLabel : children}</span>
    </button>
  );
};
