import { type ScanResult, SEVERITIES } from '@aburidashi/core';
import { formatBytes, formatNumber, formatPercent, useT } from '../../i18n';
import { Icon } from '../components/Icon';
import { Rich } from '../components/Rich';
import { SeverityGlyph } from '../components/SeverityMark';

export function SummaryPanel({ result }: { result: ScanResult }) {
  const t = useT();
  const { counts, aiOnlyChars, totalChars } = result.summary;
  const ratio = totalChars > 0 ? aiOnlyChars / totalChars : 0;
  const level =
    counts.critical > 0 ? 'critical' : counts.high + counts.medium > 0 ? 'found' : 'none';
  const verdict =
    level === 'critical'
      ? t.summary.verdictCritical
      : level === 'found'
        ? t.summary.verdictFound
        : t.summary.verdictNone;
  const pages =
    result.pages?.length ?? (result.view.kind === 'pages' ? result.view.pages.length : 0);

  return (
    <section class="summary" aria-labelledby="summary-title">
      <h2 id="summary-title" class="summary__label">
        {t.summary.aiOnly}
      </h2>
      <p class="summary__big">
        <span class="summary__num">{formatNumber(aiOnlyChars, t.locale)}</span>
        <span class="summary__unit">{t.summary.unitChars}</span>
      </p>
      <p class="summary__ratio">
        {t.summary.ofTotal(formatNumber(totalChars, t.locale), formatPercent(ratio, t.locale))}
      </p>
      <div class="heatbar" aria-hidden="true">
        <span style={{ width: aiOnlyChars > 0 ? `max(3px, ${(ratio * 100).toFixed(2)}%)` : '0' }} />
      </div>
      <p class={`summary__verdict summary__verdict--${level}`}>
        <Icon name={level === 'none' ? 'shield' : 'alert'} size={18} />
        {verdict}
      </p>
      <ul class="summary__counts" aria-label={t.summary.severityCounts}>
        {SEVERITIES.map((s) => (
          <li key={s} class={counts[s] === 0 ? `count count--${s} is-zero` : `count count--${s}`}>
            <span class="count__n">{counts[s]}</span>
            <span class="count__label">
              <SeverityGlyph severity={s} size={10} />
              {t.severity[s]}
            </span>
          </li>
        ))}
      </ul>
      <p class="summary__disclaimer">
        <Rich text={t.summary.notSafe} />
      </p>
      <details class="summary__meta">
        <summary>
          {t.summary.meta} · {t.summary.coverage}
        </summary>
        <dl class="meta-list">
          <div>
            <dt>{t.summary.kind}</dt>
            <dd>{t.kind[result.file.kind]}</dd>
          </div>
          <div>
            <dt>{t.summary.size}</dt>
            <dd>{formatBytes(result.file.size, t.locale)}</dd>
          </div>
          {pages > 0 && (
            <div>
              <dt>{t.summary.pages}</dt>
              <dd>{formatNumber(pages, t.locale)}</dd>
            </div>
          )}
          <div>
            <dt>{t.summary.duration}</dt>
            <dd>{formatNumber(Math.round(result.durationMs), t.locale)} ms</dd>
          </div>
          <div class="meta-list__wide">
            <dt>{t.summary.sha}</dt>
            <dd>
              <code class="hash">{result.file.sha256}</code>
            </dd>
          </div>
        </dl>
        <h3 class="summary__subhead">{t.summary.coverage}</h3>
        <ul class="coverage-list">
          {result.coverage.map((c) => (
            <li key={c.check} class={`coverage-list__item coverage-list__item--${c.status}`}>
              <span class="coverage-list__check">{t.check[c.check]}</span>
              <span class="coverage-list__status">
                {t.coverageStatus[c.status]}
                {c.detail ? ` · ${c.detail}` : ''}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
