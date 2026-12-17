import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

export interface SegmentedOption<T extends string | number> {
  value: T;
  /** Visible text; also the radio's accessible name. */
  label: string;
  icon?: ComponentChildren;
  /** Extra class on the option (e.g. per-value styling). */
  class?: string;
}

/**
 * Segmented single choice built on native radio buttons: the browser provides arrow-key movement between
 * options, one tab stop for the group, and the checked state for assistive technology.
 * Each radio carries its name in aria-label and the visible face is aria-hidden, so the accessible tree has
 * exactly one node per option (a wrapping label alone would expose the text twice).
 */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  class: cls,
  describedBy,
}: {
  /** Accessible name of the radiogroup. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  class?: string;
  describedBy?: string;
}) {
  const name = useId();
  return (
    <div
      class={cls ? `seg ${cls}` : 'seg'}
      role="radiogroup"
      aria-label={label}
      aria-describedby={describedBy}
    >
      {options.map((o) => (
        <label key={String(o.value)} class={o.class ? `seg__opt ${o.class}` : 'seg__opt'}>
          <input
            type="radio"
            name={name}
            value={String(o.value)}
            checked={value === o.value}
            aria-label={o.label}
            onChange={() => onChange(o.value)}
          />
          <span class="seg__face" aria-hidden="true">
            {o.icon}
            {o.label}
          </span>
        </label>
      ))}
    </div>
  );
}
