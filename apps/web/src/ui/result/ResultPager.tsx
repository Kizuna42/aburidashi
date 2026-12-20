import type { Signal } from '@preact/signals';
import { useId, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { Icon } from '../components/Icon';

interface PagerProps {
  label: string;
  page: Signal<number>;
  count: number;
  /** Findings show numbered ranges. Readers display one section at a time. */
  size?: number;
}

export function ResultPager({ label, page, count, size = 1 }: PagerProps) {
  const t = useT();
  const range = useRef<HTMLSelectElement>(null);
  const labelId = useId();
  const pages = Math.ceil(count / size);
  const start = page.value * size;
  if (pages <= 1) return null;
  function step(delta: number) {
    page.value += delta;
    // The button just used becomes disabled at the boundary. Keep keyboard focus in the pager.
    if (page.value === 0 || page.value === pages - 1) range.current?.focus({ preventScroll: true });
  }

  return (
    <div class={size === 1 ? 'result-pager result-pager--reader' : 'result-pager findings__pager'}>
      <span id={labelId} class={size === 1 ? 'result-pager__label' : 'sr-only'}>
        {label}
      </span>
      <button
        type="button"
        class="btn btn--ghost btn--small"
        aria-label={t.xray.prev}
        aria-describedby={labelId}
        disabled={start === 0}
        onClick={() => step(-1)}
      >
        <Icon name="left" size={16} />
      </button>
      <select
        ref={range}
        aria-labelledby={labelId}
        value={page.value}
        onChange={(e) => {
          page.value = Number(e.currentTarget.value);
        }}
      >
        {Array.from({ length: pages }, (_, i) => {
          const first = i * size + 1;
          const last = Math.min((i + 1) * size, count);
          return (
            <option key={i} value={i}>
              {first === last ? first : `${first}–${last}`} / {count}
            </option>
          );
        })}
      </select>
      <button
        type="button"
        class="btn btn--ghost btn--small"
        aria-label={t.xray.next}
        aria-describedby={labelId}
        disabled={start + size >= count}
        onClick={() => step(1)}
      >
        <Icon name="right" size={16} />
      </button>
    </div>
  );
}
