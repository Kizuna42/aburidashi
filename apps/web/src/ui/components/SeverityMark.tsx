import type { Severity } from '@aburidashi/core';
import { useT } from '../../i18n';

const SHAPES: Record<Severity, string> = {
  critical: 'M6 0.8 11.2 6 6 11.2 0.8 6z',
  high: 'M6 1.2 11.2 10.4H0.8z',
  medium: 'M6 1.4a4.6 4.6 0 1 1 0 9.2 4.6 4.6 0 0 1 0-9.2z',
  info: 'M6 2.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6z',
};

/** Shape + colour per severity, so severity never relies on colour alone. */
export function SeverityGlyph({ severity, size = 12 }: { severity: Severity; size?: number }) {
  return (
    <svg
      class={`sev-glyph sev-glyph--${severity}`}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={SHAPES[severity]}
        fill={severity === 'info' ? 'none' : 'currentColor'}
        stroke="currentColor"
        stroke-width={severity === 'info' ? 1.6 : 0}
      />
    </svg>
  );
}

export function SeverityBadge({ severity, count }: { severity: Severity; count?: number }) {
  const t = useT();
  return (
    <span class={`sev-badge sev-badge--${severity}`}>
      <SeverityGlyph severity={severity} />
      <span>{t.severity[severity]}</span>
      {count !== undefined && <span class="sev-badge__count">{count}</span>}
    </span>
  );
}
