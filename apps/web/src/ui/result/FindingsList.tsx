import { type Finding, type PhraseCategory, SEVERITIES, type Severity } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import { useEffect, useId, useLayoutEffect, useRef } from 'preact/hooks';
import { formatEvidence, formatLocation, useT } from '../../i18n';
import { selectFinding, selection } from '../../state/store';
import { Icon } from '../components/Icon';
import { SeverityBadge, SeverityGlyph } from '../components/SeverityMark';
import { Visible } from '../components/Visible';
import { scrollBehavior } from './derived';
import { ResultPager } from './ResultPager';

const SNIPPET_MAX = 220;
/** Keep small lists expandable; never mount thousands of cards to reveal one distant match. */
export const GROUP_PAGE = 50;
const MAX_EXPANDED = GROUP_PAGE * 4;

function Snippet({ text }: { text: string }) {
  const t = useT();
  const open = useSignal(false);
  const chars = [...text];
  const long = chars.length > SNIPPET_MAX;
  const shown = long && !open.value ? `${chars.slice(0, SNIPPET_MAX).join('')}…` : text;
  return (
    <>
      <p class="snippet">
        <Visible text={shown} />
      </p>
      {long && (
        <button
          type="button"
          class="btn btn--quiet btn--small"
          aria-expanded={open.value}
          onClick={(e) => {
            e.stopPropagation();
            open.value = !open.value;
          }}
        >
          {open.value ? t.findings.less : t.findings.more}
        </button>
      )}
    </>
  );
}

function FindingItem({ f }: { f: Finding }) {
  const t = useT();
  const selected = selection.value?.id === f.id;
  const tech = t.technique[f.technique];
  const loc = formatLocation(f.location, t);
  const categories = [...new Set<PhraseCategory>(f.phraseHits.map((h) => h.category))];
  const chips = f.evidence.flatMap((ev) => formatEvidence(ev, t, f.technique));
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the header button is the keyboard path; the card click is a mouse convenience
    <li
      id={`finding-${f.id}`}
      class={
        selected ? `finding finding--${f.severity} is-selected` : `finding finding--${f.severity}`
      }
      onClick={(e) => {
        if (!(e.target as Element).closest('button, a, summary')) selectFinding(f.id, 'list');
      }}
    >
      <button
        type="button"
        class="finding__head"
        aria-pressed={selected}
        aria-describedby={`finding-${f.id}-explain`}
        onClick={() => selectFinding(f.id, 'list')}
      >
        <SeverityBadge severity={f.severity} />
        <span class="finding__tech">{tech.label}</span>
        {loc && <span class="finding__loc">{loc}</span>}
      </button>
      <p class="finding__explain" id={`finding-${f.id}-explain`}>
        {tech.explain}
        <span class="finding__hidden">{t.hiddenness[f.hiddenness]}</span>
      </p>
      <div class="finding__block">
        <p class="finding__k">{t.findings.aiReads}</p>
        <Snippet text={f.text} />
      </div>
      {f.decoded && (
        <div class="finding__block finding__block--decoded">
          <p class="finding__k">{t.findings.decoded}</p>
          <p class="ghost-text">{f.decoded}</p>
        </div>
      )}
      {categories.length > 0 && (
        <ul class="tag-list" aria-label={t.findings.phrases}>
          {categories.map((c) => (
            <li key={c} class={c === 'canary' ? 'tag tag--canary' : 'tag tag--phrase'}>
              {t.phrase[c]}
            </li>
          ))}
        </ul>
      )}
      {chips.length > 0 && (
        <ul class="evidence-list" aria-label={t.findings.evidence}>
          {chips.map((c, i) => (
            <li key={i} class={c.code ? 'evidence evidence--code' : 'evidence'}>
              {c.swatch && (
                <span class="swatch" style={{ background: c.swatch }} aria-hidden="true" />
              )}
              {c.text}
            </li>
          ))}
        </ul>
      )}
      {f.notes
        .filter((n) => n !== 'legit-variant' || f.technique !== 'ivs-legit')
        .map((n) => (
          <p key={n} class={`note note--${n}`}>
            <Icon name={n === 'possible-canary' ? 'info' : 'alert'} size={16} />
            {t.notes[n]}
          </p>
        ))}
    </li>
  );
}

function FindingGroup({ s, items }: { s: Severity; items: Finding[] }) {
  const t = useT();
  const all = useSignal(false);
  const page = useSignal(0);
  const paged = items.length > MAX_EXPANDED;
  const start = page.value * GROUP_PAGE;
  const shown = all.value ? items : items.slice(start, start + GROUP_PAGE);
  const sel = selection.value;

  useLayoutEffect(() => {
    if (!sel || sel.origin === 'list') return;
    const index = items.findIndex((f) => f.id === sel.id);
    if (index < 0) return;
    if (paged) page.value = Math.floor(index / GROUP_PAGE);
    else if (index >= GROUP_PAGE) all.value = true;
  }, [sel]);

  return (
    <div class={`findings__group findings__group--${s}`}>
      <h3 class="findings__group-title" id={`group-${s}`}>
        <SeverityGlyph severity={s} />
        {t.severity[s]}
        <span class="findings__group-n">{items.length}</span>
        {/* The info toggle already explains info findings. */}
        {s !== 'info' && <span class="findings__group-hint">{t.severityHint[s]}</span>}
      </h3>
      {paged && (
        <ResultPager
          label={t.findings.rangeLabel(t.severity[s])}
          page={page}
          count={items.length}
          size={GROUP_PAGE}
        />
      )}
      <ul class="findings__list" aria-labelledby={`group-${s}`}>
        {shown.map((f) => (
          <FindingItem key={f.id} f={f} />
        ))}
      </ul>
      {!paged && shown.length < items.length && (
        <button
          type="button"
          class="btn btn--ghost btn--small findings__more"
          onClick={() => {
            all.value = true;
          }}
        >
          {t.findings.showRemaining(items.length - shown.length)}
        </button>
      )}
    </div>
  );
}

/**
 * Findings grouped by severity. Info findings (legitimate IVS and the like) are collapsed behind a toggle by
 * default; the summary still counts them. Selecting an info finding in the viewer opens them.
 */
export function FindingsList({ findings }: { findings: Finding[] }) {
  const t = useT();
  const showInfo = useSignal(false);
  const root = useRef<HTMLElement>(null);
  const infoId = useId();
  const groups = SEVERITIES.map((s) => ({
    s,
    items: findings.filter((f) => f.severity === s),
  })).filter((g) => g.items.length > 0);
  const sel = selection.value;

  useEffect(() => {
    if (!sel || sel.origin === 'list') return;
    const f = findings.find((x) => x.id === sel.id);
    if (f?.severity === 'info' && !showInfo.value) showInfo.value = true;
    requestAnimationFrame(() => {
      root.current
        ?.querySelector(`#finding-${CSS.escape(sel.id)}`)
        ?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
    });
  }, [sel]);

  const warnings = groups.filter((g) => g.s !== 'info');
  const info = groups.find((g) => g.s === 'info');

  return (
    <section class="findings" aria-labelledby="findings-title" ref={root}>
      <h2 id="findings-title" class="findings__title">
        {t.findings.title}
        <span class="findings__count">{t.result.findingsCount(findings.length)}</span>
      </h2>
      {findings.length === 0 && <p class="findings__empty">{t.findings.empty}</p>}
      {info && warnings.length === 0 && <p class="findings__empty">{t.findings.onlyInfo}</p>}
      {warnings.map(({ s, items }) => (
        <FindingGroup key={s} s={s} items={items} />
      ))}
      {info && (
        <div class="findings__info">
          <div class="findings__info-bar">
            <button
              type="button"
              class="btn btn--quiet btn--small findings__toggle"
              aria-expanded={showInfo.value}
              aria-controls={infoId}
              onClick={() => {
                showInfo.value = !showInfo.value;
              }}
            >
              <Icon name="down" size={16} class="findings__chev" />
              {showInfo.value ? t.findings.hideInfo : t.findings.showInfo(info.items.length)}
            </button>
            <p class="findings__info-hint">{t.findings.infoHint}</p>
          </div>
          <div id={infoId} class="findings__info-body">
            {showInfo.value && <FindingGroup s="info" items={info.items} />}
          </div>
        </div>
      )}
    </section>
  );
}
