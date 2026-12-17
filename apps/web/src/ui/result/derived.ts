import type { Finding, Severity } from '@aburidashi/core';
import { computed } from '@preact/signals';
import { activeResult, selection } from '../../state/store';

export const findingMap = computed<ReadonlyMap<string, Finding>>(
  () => new Map((activeResult.value?.findings ?? []).map((f) => [f.id, f])),
);

const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, info: 3 };

/** The most severe severity among the given finding ids (null when none resolve). */
export function topSeverity(ids: readonly string[]): Severity | null {
  let best: Severity | null = null;
  for (const id of ids) {
    const f = findingMap.value.get(id);
    if (f && (best === null || RANK[f.severity] < RANK[best])) best = f.severity;
  }
  return best;
}

export function isSelected(ids: readonly string[]): boolean {
  const sel = selection.value?.id;
  return sel !== undefined && ids.includes(sel);
}

export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}
