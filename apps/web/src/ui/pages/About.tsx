import type { Severity } from '@aburidashi/core';
import { useT } from '../../i18n';
import { PATHS } from '../../state/router';
import { Icon } from '../components/Icon';
import { Rich } from '../components/Rich';
import { SeverityGlyph } from '../components/SeverityMark';
import { DiffDiagram } from '../home/DiffDiagram';

const MATRIX: Severity[][] = [
  ['critical', 'high'],
  ['high', 'medium'],
  ['medium', 'info'],
];

function SeverityTable() {
  const t = useT();
  const a = t.about;
  return (
    <div class="table-scroll">
      <table class="sev-table">
        <caption>{a.severityTitle}</caption>
        <thead>
          <tr>
            <td />
            {a.severityCols.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {a.severityRows.map((row, r) => (
            <tr key={row}>
              <th scope="row">{row}</th>
              {a.severityCols.map((col, c) => {
                const sev = MATRIX[r]?.[c] ?? 'info';
                return (
                  <td key={col} class={`sev-cell sev-cell--${sev}`}>
                    <SeverityGlyph severity={sev} size={11} />
                    {a.severityCells[r]?.[c]}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function About() {
  const t = useT();
  const a = t.about;
  return (
    <article class="doc-page about">
      <header class="doc-head">
        <p class="kicker">{t.nav.about}</p>
        <h1 id="page-title" tabIndex={-1}>
          {a.title}
        </h1>
        <p class="doc-lead">
          <Rich text={a.lead} />
        </p>
      </header>
      <DiffDiagram caption={a.diagramCaption} />
      <div class="doc-layout">
        <nav class="doc-toc" aria-label={a.toc}>
          <p class="doc-toc__title">{a.toc}</p>
          <ol>
            {a.sections.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.title}</a>
              </li>
            ))}
          </ol>
        </nav>
        <div class="doc-body">
          {a.sections.map((s, i) => (
            <section
              key={s.id}
              id={s.id}
              class={`doc-section doc-section--${s.id}`}
              aria-labelledby={`${s.id}-h`}
            >
              <h2 id={`${s.id}-h`}>
                <span class="doc-section__n" aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {s.title}
              </h2>
              {s.body.map((p) => (
                <p key={p}>
                  <Rich text={p} />
                </p>
              ))}
              {s.list && (
                <ul class="doc-list">
                  {s.list.map((li) => (
                    <li key={li}>
                      <Rich text={li} />
                    </li>
                  ))}
                </ul>
              )}
              {s.id === 'severity' && (
                <>
                  <p class="doc-note">
                    <Rich text={a.severityLead} />
                  </p>
                  <SeverityTable />
                </>
              )}
              {s.id === 'ethics' && <blockquote class="pull-quote">{a.lens}</blockquote>}
              {s.id === 'limits' && (
                <p>
                  <a href={PATHS.coverage} class="link-arrow">
                    {t.coverage.title}
                    <Icon name="arrow" size={16} />
                  </a>
                </p>
              )}
            </section>
          ))}
        </div>
      </div>
    </article>
  );
}
