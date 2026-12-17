import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';

/**
 * Keeps a [popover] element anchored under its trigger (CSS anchor positioning is not everywhere yet).
 * align 'end' lines up right edges, 'start' left edges; clamped to the viewport.
 */
export function useAnchoredPopover(
  trigger: RefObject<HTMLElement | null>,
  pop: RefObject<HTMLElement | null>,
  align: 'start' | 'end' = 'end',
): void {
  useEffect(() => {
    const el = pop.current;
    if (!el) return;
    const place = () => {
      const t = trigger.current;
      if (!t || !el.matches(':popover-open')) return;
      const r = t.getBoundingClientRect();
      const w = el.offsetWidth;
      const vw = document.documentElement.clientWidth;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, vw - w - 8));
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(r.bottom + 8)}px`;
    };
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === 'open') place();
    };
    el.addEventListener('toggle', onToggle);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
    return () => {
      el.removeEventListener('toggle', onToggle);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place);
    };
  }, [trigger, pop, align]);
}
