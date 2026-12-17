import type { AiTextSegment, ScanResult } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { formatNumber, useT } from '../../i18n';
import { selectFinding, selection } from '../../state/store';
import { Icon } from '../components/Icon';
import { Visible } from '../components/Visible';
import { isSelected, scrollBehavior, topSeverity } from './derived';

function Separator({ seg, prev }: { seg: AiTextSegment; prev: AiTextSegment | undefined }) {
  const t = useT();
  if (seg.page !== undefined && seg.page !== prev?.page) {
    return <span class="ai-sep">{t.aiEye.pageSep(seg.page)}</span>;
  }
  if (
    seg.part &&
    seg.part !== prev?.part &&
    seg.part !== 'body' &&
    seg.part !== 'word/document.xml'
  ) {
    return <span class="ai-sep">{t.location.part[seg.part] ?? seg.part}</span>;
  }
  return null;
}

export function AiEyePane({ result }: { result: ScanResult }) {
  const t = useT();
  const open = useSignal(false);
  const copied = useSignal(false);
  const body = useRef<HTMLDivElement>(null);
  const segs = result.aiText;
  const { aiOnlyChars, totalChars } = result.summary;
  const sel = selection.value;

  useEffect(() => {
    if (!sel || sel.origin === 'ai') return;
    const el = body.current?.querySelector<HTMLElement>(`[data-fids~="${CSS.escape(sel.id)}"]`);
    if (!el || !body.current) return;
    if (!open.value && el.offsetTop > body.current.clientHeight - 40) open.value = true;
  }, [sel]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(segs.map((s) => s.text).join(''));
      copied.value = true;
      setTimeout(() => (copied.value = false), 1800);
    } catch {
      copied.value = false;
    }
  };

  return (
    <section class={open.value ? 'ai-eye is-open' : 'ai-eye'} aria-labelledby="ai-eye-title">
      <header class="ai-eye__head">
        <div>
          <h2 id="ai-eye-title">
            <Icon name="spark" size={18} />
            {t.aiEye.title}
          </h2>
          <p class="ai-eye__lead">{t.aiEye.lead}</p>
        </div>
        <div class="ai-eye__tools">
          <span class="ai-eye__counts">
            {t.aiEye.counts(
              formatNumber(aiOnlyChars, t.locale),
              formatNumber(totalChars, t.locale),
            )}
          </span>
          <button type="button" class="btn btn--ghost btn--small" onClick={copy}>
            <Icon name={copied.value ? 'check' : 'copy'} size={16} />
            <span aria-live="polite">{copied.value ? t.aiEye.copied : t.aiEye.copy}</span>
          </button>
        </div>
      </header>
      {segs.length === 0 ? (
        <p class="ai-eye__empty">{t.aiEye.empty}</p>
      ) : (
        <>
          <div class="ai-eye__body" ref={body} id="ai-eye-body">
            {segs.map((seg, i) => {
              const prev = segs[i - 1];
              const sep = <Separator seg={seg} prev={prev} />;
              if (!seg.hidden) {
                return (
                  <span key={i}>
                    {sep}
                    <Visible text={seg.text} tone="quiet" />
                  </span>
                );
              }
              const sev = topSeverity(seg.findingIds) ?? 'medium';
              const first = seg.findingIds[0];
              return (
                <span key={i}>
                  {sep}
                  {/* biome-ignore lint/a11y/useKeyWithClickEvents: mouse shortcut only; the findings list is the keyboard path */}
                  <mark
                    class={`ai-hidden ai-hidden--${sev}${isSelected(seg.findingIds) ? ' is-selected' : ''}`}
                    data-fids={seg.findingIds.join(' ')}
                    onClick={first ? () => selectFinding(first, 'ai') : undefined}
                  >
                    <span class="ai-hidden__tag">{t.aiEye.hiddenTag}</span>
                    <Visible text={seg.text} />
                  </mark>
                </span>
              );
            })}
          </div>
          <button
            type="button"
            class="btn btn--ghost btn--small ai-eye__toggle"
            aria-expanded={open.value}
            aria-controls="ai-eye-body"
            onClick={() => {
              open.value = !open.value;
              if (!open.value)
                body.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
            }}
          >
            <Icon name="down" size={16} class={open.value ? 'icon--flip' : undefined} />
            {open.value ? t.aiEye.collapse : t.aiEye.expand}
          </button>
        </>
      )}
    </section>
  );
}
