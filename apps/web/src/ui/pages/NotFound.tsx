import { useT } from '../../i18n';
import { PATHS } from '../../state/router';

export function NotFound() {
  const t = useT();
  return (
    <article class="doc-page not-found">
      <header class="doc-head">
        <p class="kicker">404</p>
        <h1 id="page-title" tabIndex={-1}>
          {t.notFound.title}
        </h1>
        <p class="doc-lead">{t.notFound.body}</p>
        <p>
          <a class="btn btn--primary" href={PATHS.home}>
            {t.notFound.back}
          </a>
        </p>
      </header>
    </article>
  );
}
