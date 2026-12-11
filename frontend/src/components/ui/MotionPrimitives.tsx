import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Global interruptible tap-indicator overlay.
 * Attaches once at the root and spawns a lightweight CSS ripple on button presses
 * without altering button bounds or blocking pointer events.
 */
export function TapIndicatorEffect() {
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (prefersReducedMotion()) return;
      const target = (e.target as HTMLElement | null)?.closest(
        'button:not(:disabled):not(.no-tap-scale), [role="button"]:not([aria-disabled="true"]):not(.no-tap-scale)',
      ) as HTMLElement | null;
      if (!target) return;

      const rect = target.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const cs = window.getComputedStyle(target);
      const restorePos = cs.position === 'static';
      const restoreOverflow = cs.overflow === 'visible';
      if (restorePos) target.style.position = 'relative';
      if (restoreOverflow) target.style.overflow = 'hidden';

      const size = Math.max(rect.width, rect.height, 44);
      const ring = document.createElement('span');
      ring.className = 'tap-ripple-ring';
      ring.style.width = `${size}px`;
      ring.style.height = `${size}px`;
      ring.style.left = `${e.clientX - rect.left}px`;
      ring.style.top = `${e.clientY - rect.top}px`;

      target.appendChild(ring);
      window.setTimeout(() => {
        ring.remove();
        if (restorePos && target.style.position === 'relative') target.style.position = '';
        if (restoreOverflow && target.style.overflow === 'hidden') target.style.overflow = '';
      }, 440);
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  return null;
}

/**
 * Interruptible smooth number counter.
 * Cancels in-flight animation frames whenever `value` updates and interpolates
 * cleanly from the current displayed figure to the new target.
 */
export function NumberCounter({
  value,
  duration = 520,
  decimals = 0,
  prefix = '',
  suffix = '',
  format,
  className = '',
}: {
  value: number;
  duration?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  format?: (val: number) => string;
  className?: string;
}) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState(safeTarget);
  const currentRef = useRef(safeTarget);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (prefersReducedMotion()) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    const from = currentRef.current;
    const delta = safeTarget - from;
    if (Math.abs(delta) < 0.0001) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + delta * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplay(safeTarget);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [safeTarget, duration]);

  const rounded = decimals > 0
    ? Number(display.toFixed(decimals))
    : Math.round(display);
  const formatted = format ? format(rounded) : rounded.toLocaleString('en-IN');

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

/**
 * Colored pill expand/collapse trigger button with smooth chevron rotation.
 */
export function ExpandButton({
  expanded,
  onClick,
  labelExpanded = 'Collapse',
  labelCollapsed = 'Expand',
  tone = 'emerald',
  className = '',
}: {
  expanded: boolean;
  onClick: () => void;
  labelExpanded?: string;
  labelCollapsed?: string;
  tone?: 'emerald' | 'sky' | 'amber' | 'violet' | 'rose';
  className?: string;
}) {
  const toneStyles: Record<string, { bg: string; border: string; text: string }> = {
    emerald: { bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.28)', text: 'var(--success-text, #059669)' },
    sky: { bg: 'rgba(14,165,233,0.12)', border: 'rgba(14,165,233,0.28)', text: 'var(--info-text, #0284C7)' },
    amber: { bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.28)', text: 'var(--warning-text, #D97706)' },
    violet: { bg: 'rgba(139,92,246,0.12)', border: 'rgba(139,92,246,0.28)', text: '#7C3AED' },
    rose: { bg: 'rgba(244,63,94,0.12)', border: 'rgba(244,63,94,0.28)', text: 'var(--danger-text, #E11D48)' },
  };
  const colors = toneStyles[tone] || toneStyles.emerald;

  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer select-none ${className}`}
      style={{
        background: expanded ? colors.bg : 'var(--surface-alt)',
        borderColor: expanded ? colors.border : 'var(--border)',
        color: expanded ? colors.text : 'var(--text-secondary)',
      }}
    >
      <span>{expanded ? labelExpanded : labelCollapsed}</span>
      <ChevronDown
        size={14}
        aria-hidden="true"
        className="transition-transform duration-200"
        style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
      />
    </button>
  );
}

/**
 * Interruptible expandable card built on CSS Grid row interpolation (`0fr` -> `1fr`),
 * allowing rapid open/close clicks to reverse mid-transition cleanly.
 */
export function ExpandableCard({
  title,
  subtitle,
  icon: Icon,
  badge,
  tone = 'emerald',
  defaultExpanded = true,
  expanded: controlledExpanded,
  onToggle,
  rightSlot,
  children,
  className = '',
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ElementType;
  badge?: React.ReactNode;
  tone?: 'emerald' | 'sky' | 'amber' | 'violet' | 'rose';
  defaultExpanded?: boolean;
  expanded?: boolean;
  onToggle?: (next: boolean) => void;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const expanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const toggle = () => {
    const next = !expanded;
    if (controlledExpanded === undefined) setInternalExpanded(next);
    onToggle?.(next);
  };

  const toneIcon: Record<string, { bg: string; color: string; border: string }> = {
    emerald: { bg: 'rgba(16,185,129,0.12)', color: '#059669', border: 'rgba(16,185,129,0.25)' },
    sky: { bg: 'rgba(14,165,233,0.12)', color: '#0284C7', border: 'rgba(14,165,233,0.25)' },
    amber: { bg: 'rgba(245,158,11,0.12)', color: '#D97706', border: 'rgba(245,158,11,0.25)' },
    violet: { bg: 'rgba(139,92,246,0.12)', color: '#7C3AED', border: 'rgba(139,92,246,0.25)' },
    rose: { bg: 'rgba(244,63,94,0.12)', color: '#E11D48', border: 'rgba(244,63,94,0.25)' },
  };
  const iconStyle = toneIcon[tone] || toneIcon.emerald;

  return (
    <section
      className={`rounded-2xl border shadow-sm overflow-hidden ${className}`}
      style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
    >
      <div
        className="px-5 py-4 flex flex-wrap items-center justify-between gap-3 cursor-pointer select-none"
        style={{
          borderBottom: expanded ? '1px solid var(--border)' : '1px solid transparent',
        }}
        onClick={toggle}
      >
        <div className="flex items-center gap-3 min-w-0">
          {Icon && (
            <div
              className="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0"
              style={{
                background: iconStyle.bg,
                borderColor: iconStyle.border,
                color: iconStyle.color,
              }}
            >
              <Icon size={16} aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-primary)' }}>
                {title}
              </h2>
              {badge !== undefined && badge !== null && (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border"
                  style={{
                    background: iconStyle.bg,
                    borderColor: iconStyle.border,
                    color: iconStyle.color,
                  }}
                >
                  {badge}
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] font-medium mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          {rightSlot}
          <ExpandButton expanded={expanded} onClick={toggle} tone={tone} />
        </div>
      </div>

      <div className="expandable-grid" data-expanded={expanded ? 'true' : 'false'}>
        <div className="expandable-inner">
          <div className="p-5 sm:p-6">{children}</div>
        </div>
      </div>
    </section>
  );
}

/**
 * Interruptible directional slide transition for tab panels & view switches.
 * Compares previous and next `orderIndex` to slide from right (forward) or left (backward),
 * cancelling any in-flight animation immediately on rapid switches.
 */
export function DirectionalSlideContainer({
  slideKey,
  orderIndex,
  children,
  className = '',
}: {
  slideKey: string | number;
  orderIndex: number;
  children: React.ReactNode;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const prevIndexRef = useRef(orderIndex);
  const animRef = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const prevIdx = prevIndexRef.current;
    prevIndexRef.current = orderIndex;
    if (prevIdx === orderIndex || prefersReducedMotion()) return;

    const el = containerRef.current;
    if (!el || typeof el.animate !== 'function') return;

    const direction = orderIndex > prevIdx ? 1 : -1;
    animRef.current?.cancel();
    animRef.current = el.animate(
      [
        { opacity: 0.25, transform: `translate3d(${direction * 22}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: 240,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
      },
    );

    return () => {
      animRef.current?.cancel();
    };
  }, [slideKey, orderIndex]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}

/**
 * Interruptible FLIP animation hook for sortable tables and reordered lists.
 * Call `capturePositions()` right before state update (or pass dependency values),
 * and row elements with `data-flip-id="<uniqueId>"` smoothly glide to their new positions.
 */
export function useAnimatedSort(containerRef: React.RefObject<HTMLElement | null>, deps: unknown[]) {
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const activeAnimsRef = useRef<Animation[]>([]);

  const capturePositions = () => {
    const container = containerRef.current;
    if (!container || prefersReducedMotion()) return;
    const map = new Map<string, number>();
    container.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((el) => {
      const id = el.dataset.flipId;
      if (id) map.set(id, el.getBoundingClientRect().top);
    });
    prevTopsRef.current = map;
  };

  useLayoutEffect(() => {
    const prevTops = prevTopsRef.current;
    const container = containerRef.current;
    if (!container || prevTops.size === 0 || prefersReducedMotion()) return;

    // Cancel any in-flight row animations so rapid re-sorts stay interruptible
    activeAnimsRef.current.forEach((a) => a.cancel());
    activeAnimsRef.current = [];

    const els = container.querySelectorAll<HTMLElement>('[data-flip-id]');
    els.forEach((el, idx) => {
      const id = el.dataset.flipId;
      if (!id || typeof el.animate !== 'function') return;
      const oldTop = prevTops.get(id);
      const newTop = el.getBoundingClientRect().top;
      if (oldTop === undefined) {
        const anim = el.animate(
          [
            { opacity: 0.4, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          {
            duration: 220,
            delay: Math.min(idx * 12, 120),
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
        );
        activeAnimsRef.current.push(anim);
        return;
      }

      const deltaY = oldTop - newTop;
      if (Math.abs(deltaY) > 1) {
        const anim = el.animate(
          [
            { transform: `translate3d(0, ${deltaY}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          {
            duration: 260,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          },
        );
        activeAnimsRef.current.push(anim);
      }
    });

    prevTopsRef.current = new Map();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { capturePositions };
}
