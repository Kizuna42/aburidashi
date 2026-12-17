import { useT } from '../../i18n';

type Variant = 'a' | 'b' | 'diff';

const BARS = [92, 86, 78, 94, 60];
const HIDDEN = 2;

/** Miniature page: A (as rendered), B (text removed) or A − B (ink per text run). */
export function MiniPage({ variant }: { variant: Variant }) {
  const t = useT();
  return (
    <div class={`mini mini--${variant}`} aria-hidden="true">
      <div class="mini__band" />
      <div class="mini__bars">
        {BARS.map((w, i) => (
          <span
            key={i}
            class={i === HIDDEN ? 'mini__bar mini__bar--hidden' : 'mini__bar'}
            style={{ '--w': `${w}%` }}
          >
            {variant === 'diff' && i === HIDDEN && (
              <span class="mini__tag">{t.how.labels.ink0}</span>
            )}
          </span>
        ))}
      </div>
      <div class="mini__box" />
    </div>
  );
}

/** A − B = diff, as three miniature pages with operators between them. */
export function DiffDiagram({ caption }: { caption?: string }) {
  const t = useT();
  const l = t.how.labels;
  return (
    <figure class="diff-diagram">
      <div class="diff-diagram__row">
        <div class="diff-diagram__cell">
          <MiniPage variant="a" />
          <span class="diff-diagram__label">{l.a}</span>
        </div>
        <span class="diff-diagram__op" aria-hidden="true">
          −
        </span>
        <div class="diff-diagram__cell">
          <MiniPage variant="b" />
          <span class="diff-diagram__label">{l.b}</span>
        </div>
        <span class="diff-diagram__op" aria-hidden="true">
          =
        </span>
        <div class="diff-diagram__cell">
          <MiniPage variant="diff" />
          <span class="diff-diagram__label diff-diagram__label--heat">{l.diff}</span>
        </div>
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}
