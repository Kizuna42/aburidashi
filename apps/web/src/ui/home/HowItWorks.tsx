import { useT } from '../../i18n';
import { PATHS } from '../../state/router';
import { Icon } from '../components/Icon';
import { Rich } from '../components/Rich';
import { MiniPage } from './DiffDiagram';

const VARIANTS = ['a', 'b', 'diff'] as const;

export function HowItWorks() {
  const t = useT();
  const labels = [t.how.labels.a, t.how.labels.b, t.how.labels.diff];
  return (
    <section class="how" aria-labelledby="how-title">
      <div class="section-head">
        <h2 id="how-title">{t.how.title}</h2>
        <p>
          <Rich text={t.how.lead} />
        </p>
      </div>
      <ol class="how__steps">
        {t.how.steps.map((step, i) => (
          <li key={step.title} class="how__step">
            <MiniPage variant={VARIANTS[i] ?? 'a'} />
            <div class="how__text">
              <h3>
                <span class={i === 2 ? 'how__label how__label--heat' : 'how__label'}>
                  {labels[i]}
                </span>
                {step.title}
              </h3>
              <p>
                <Rich text={step.body} />
              </p>
            </div>
          </li>
        ))}
      </ol>
      <p class="how__more">
        <a href={PATHS.about} class="link-arrow">
          {t.how.more}
          <Icon name="arrow" size={16} />
        </a>
      </p>
    </section>
  );
}
