import { useId, useRef } from 'preact/hooks';
import { formatBytes, formatNumber, useT } from '../../i18n';
import { network } from '../../state/store';
import { Icon } from './Icon';
import { useAnchoredPopover } from './popover';
import { Rich } from './Rich';

/** Header pill with the live count of external requests; opens the network panel. */
export function NetworkBadge() {
  const t = useT();
  const snap = network.value;
  const id = useId().replace(/:/g, '');
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useAnchoredPopover(trigger, panel, 'end');
  const external = snap?.external ?? 0;
  const alarm = external > 0;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        class={alarm ? 'net-badge net-badge--alarm' : 'net-badge'}
        popovertarget={`${id}-net`}
        aria-label={snap ? t.network.badgeLabel(external) : t.network.unavailable}
      >
        <span class="net-badge__dot" aria-hidden="true" />
        <span class="net-badge__label">{t.network.badge}</span>
        <span class="net-badge__count">{snap ? formatNumber(external, t.locale) : '–'}</span>
      </button>
      <div
        ref={panel}
        id={`${id}-net`}
        popover="auto"
        role="dialog"
        class="popover net-panel"
        aria-labelledby={`${id}-title`}
      >
        <h2 id={`${id}-title`} class="popover__title">
          <Icon name="signal" /> {t.network.title}
        </h2>
        {snap ? (
          <dl class="net-panel__stats">
            <div class={alarm ? 'net-stat net-stat--alarm' : 'net-stat net-stat--zero'}>
              <dt>{t.network.external}</dt>
              <dd>
                <span class="net-stat__big">{formatNumber(external, t.locale)}</span>
                <span class="net-stat__unit">
                  {t.network.requests(external)} · {formatBytes(snap.externalBytes, t.locale)}
                </span>
              </dd>
            </div>
            <div class="net-stat">
              <dt>{t.network.sameOrigin}</dt>
              <dd>
                <span class="net-stat__big">{formatNumber(snap.sameOrigin, t.locale)}</span>
                <span class="net-stat__unit">
                  {t.network.requests(snap.sameOrigin)} ·{' '}
                  {formatBytes(snap.sameOriginBytes, t.locale)}
                </span>
                <span class="net-stat__note">{t.network.sameOriginNote}</span>
              </dd>
            </div>
          </dl>
        ) : (
          <p>{t.network.unavailable}</p>
        )}
        {snap && snap.externalUrls.length > 0 && (
          <div class="net-panel__urls">
            <h3>{t.network.externalUrls}</h3>
            <ul>
              {snap.externalUrls.map((u) => (
                <li key={u}>
                  <code>{u}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p class="net-panel__explain">
          <Rich text={t.network.explain} />
        </p>
        <button
          type="button"
          class="btn btn--quiet btn--small"
          popovertarget={`${id}-net`}
          popovertargetaction="hide"
        >
          {t.network.close}
        </button>
      </div>
    </>
  );
}
