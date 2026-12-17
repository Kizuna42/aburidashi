import { useEffect } from 'preact/hooks';
import { useT } from '../../i18n';
import { loadSamples, samples } from '../../state/samples';
import { openSample } from '../../state/scan';
import { lang } from '../../state/store';
import { Icon } from '../components/Icon';

export function KindBadge({ kind }: { kind: string }) {
  return (
    <span class={`kind-badge kind-badge--${kind}`}>
      {kind === 'md' ? 'MD' : kind.toUpperCase()}
    </span>
  );
}

export function SampleGallery() {
  const t = useT();
  const state = samples.value;
  const l = lang.value;
  useEffect(() => {
    void loadSamples();
  }, []);

  return (
    <section class="samples" aria-labelledby="samples-title">
      <div class="section-head">
        <h2 id="samples-title">{t.samples.title}</h2>
        <p>{t.samples.lead}</p>
      </div>
      {state.status === 'error' ? (
        <p class="samples__error">
          <Icon name="alert" />
          {t.samples.failed}
        </p>
      ) : state.status !== 'ready' ? (
        <ul class="samples__grid" aria-busy="true" aria-label={t.samples.loading}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <li key={i} class="sample-card sample-card--skeleton" aria-hidden="true" />
          ))}
        </ul>
      ) : (
        <ul class="samples__grid">
          {state.samples.map((s) => (
            <li key={s.id}>
              <button type="button" class="sample-card" onClick={() => openSample(s)}>
                <span class="sample-card__top">
                  <KindBadge kind={s.kind} />
                  <span class={s.clean ? 'sample-flag sample-flag--clean' : 'sample-flag'}>
                    {s.clean ? t.samples.clean : t.samples.trap}
                  </span>
                </span>
                <span class="sample-card__title">{s.title[l]}</span>
                <span class="sample-card__file">{s.displayName}</span>
                <span class="sample-card__desc">{s.description[l]}</span>
                <span class="sample-card__cta">
                  {t.samples.open}
                  <Icon name="arrow" size={16} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
