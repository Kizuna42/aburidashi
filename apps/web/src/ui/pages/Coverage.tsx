import { DEFAULT_SETTINGS } from '@aburidashi/core';
import { type CoverageMark, type FormatColumn, useT } from '../../i18n';
import { Rich } from '../components/Rich';

const COLUMNS: FormatColumn[] = ['pdf', 'docx', 'html', 'md', 'txt'];
const SYMBOL: Record<CoverageMark, string> = { yes: '●', part: '◐', no: '○', na: '–' };

function Mark({ mark }: { mark: CoverageMark }) {
  const t = useT();
  return (
    <span class={`cov-mark cov-mark--${mark}`}>
      <span aria-hidden="true">{SYMBOL[mark]}</span>
      <span class="sr-only">{t.coverage.marks[mark]}</span>
    </span>
  );
}

export function Coverage() {
  const t = useT();
  const c = t.coverage;
  return (
    <article class="doc-page coverage">
      <header class="doc-head">
        <p class="kicker">{t.nav.coverage}</p>
        <h1 id="page-title" tabIndex={-1}>
          {c.title}
        </h1>
        <p class="doc-lead">
          <Rich text={c.lead} />
        </p>
      </header>

      <section class="doc-section" aria-labelledby="cov-formats">
        <h2 id="cov-formats">{c.formatsTitle}</h2>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: wide tables scroll horizontally on small screens */}
        <section class="table-scroll" aria-labelledby="cov-formats" tabIndex={0}>
          <table class="cov-table">
            <thead>
              <tr>
                <th scope="col">{c.checkColumn}</th>
                {COLUMNS.map((col) => (
                  <th key={col} scope="col">
                    {c.formats[col]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {c.rows.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    <span class="cov-table__label">{row.label}</span>
                    <span class="cov-table__detail">
                      <Rich text={row.detail} />
                    </span>
                  </th>
                  {COLUMNS.map((col) => (
                    <td key={col}>
                      <Mark mark={row.marks[col]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <ul class="cov-legend">
          {(Object.keys(SYMBOL) as CoverageMark[]).map((m) => (
            <li key={m}>
              <span class={`cov-mark cov-mark--${m}`} aria-hidden="true">
                {SYMBOL[m]}
              </span>
              {c.marks[m]}
            </li>
          ))}
        </ul>
      </section>

      <section class="doc-section" aria-labelledby="cov-tech">
        <h2 id="cov-tech">{c.techniquesTitle}</h2>
        <p>{c.techniquesLead}</p>
        <div class="tech-groups">
          {t.techniqueGroups.map((g) => (
            <div key={g.id} class="tech-group">
              <h3>{g.title}</h3>
              <dl class="tech-list">
                {g.items.map((id) => (
                  <div key={id}>
                    <dt>{t.technique[id].label}</dt>
                    <dd>{t.technique[id].explain}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section class="doc-section" aria-labelledby="cov-thresholds">
        <h2 id="cov-thresholds">{c.thresholdsTitle}</h2>
        <p>
          <Rich text={c.thresholdsLead} />
        </p>
        <div class="table-scroll">
          <table class="kv-table">
            <thead>
              <tr>
                <th scope="col">{c.thresholdName}</th>
                <th scope="col">{c.thresholdValue}</th>
              </tr>
            </thead>
            <tbody>
              {c.thresholds.map((th) => (
                <tr key={th.key}>
                  <th scope="row">
                    <span class="cov-table__label">{th.label}</span>
                    <span class="cov-table__detail">{th.detail}</span>
                  </th>
                  <td>
                    <code>{th.format(DEFAULT_SETTINGS[th.key])}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="doc-section" aria-labelledby="cov-limits">
        <h2 id="cov-limits">{c.limitsTitle}</h2>
        <ul class="doc-list">
          {c.limits.map((l) => (
            <li key={l}>
              <Rich text={l} />
            </li>
          ))}
        </ul>
        <p class="callout">
          <Rich text={t.summary.notSafe} />
        </p>
      </section>
    </article>
  );
}
