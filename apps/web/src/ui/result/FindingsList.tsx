import { type Finding, type PhraseCategory, SEVERITIES, type Severity } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { formatEvidence, formatLocation, useT } from '../../i18n';
import { selectFinding, selection } from '../../state/store';
import { Icon } from '../components/Icon';
import { SeverityBadge, SeverityGlyph } from '../components/SeverityMark';
import { Visible } from '../components/Visible';
import { scrollBehavior } from './derived';

const SNIPPET_MAX = 220;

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
  const chips = f.evidence.flatMap((ev) => formatEvidence(ev, t));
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

export function FindingsList({ findings }: { findings: Finding[] }) {
  const t = useT();
  const showInfo = useSignal(false);
  const root = useRef<HTMLElement>(null);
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

  const visibleGroups = groups.filter((g) => g.s !== 'info' || showInfo.value);
  const infoCount = groups.find((g) => g.s === 'info')?.items.length ?? 0;

  return (
    <section class="findings" aria-labelledby="findings-title" ref={root}>
      <h2 id="findings-title" class="findings__title">
        {t.findings.title}
        <span class="findings__count">{t.result.findingsCount(findings.length)}</span>
      </h2>
      {findings.length === 0 && <p class="findings__empty">{t.findings.empty}</p>}
      {visibleGroups.map(({ s, items }) => (
        <div key={s} class={`findings__group findings__group--${s}`}>
          <h3 class="findings__group-title" id={`group-${s}`}>
            <SeverityGlyph severity={s as Severity} />
            {t.severity[s]}
            <span class="findings__group-n">{items.length}</span>
            <span class="findings__group-hint">{t.severityHint[s]}</span>
          </h3>
          <ul class="findings__list" aria-labelledby={`group-${s}`}>
            {items.map((f) => (
              <FindingItem key={f.id} f={f} />
            ))}
          </ul>
        </div>
      ))}
      {infoCount > 0 && (
        <button
          type="button"
          class="btn btn--quiet btn--small findings__toggle"
          aria-expanded={showInfo.value}
          onClick={() => (showInfo.value = !showInfo.value)}
        >
          {showInfo.value ? t.findings.hideInfo : t.findings.showInfo(infoCount)}
        </button>
      )}
    </section>
  );
}
