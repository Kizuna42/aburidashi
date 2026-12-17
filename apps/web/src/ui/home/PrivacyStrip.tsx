import { useT } from '../../i18n';
import { network } from '../../state/store';
import { Icon, type IconName } from '../components/Icon';

const ICONS: IconName[] = ['lock', 'spark', 'trash'];

export function PrivacyStrip() {
  const t = useT();
  const external = network.value?.external ?? 0;
  return (
    <section class="privacy" aria-label={t.footer.privacy}>
      <div class="privacy__inner">
        <ul class="privacy__items">
          {t.privacy.items.map((item, i) => (
            <li key={item.title}>
              <Icon name={ICONS[i] ?? 'shield'} size={22} />
              <div>
                <strong>{item.title}</strong>
                <span>{item.body}</span>
              </div>
            </li>
          ))}
        </ul>
        <p class={external > 0 ? 'privacy__live privacy__live--alarm' : 'privacy__live'}>
          <span class="net-badge__dot" aria-hidden="true" />
          {network.value ? t.privacy.liveLabel(external) : t.network.unavailable}
        </p>
      </div>
    </section>
  );
}
