import type { Finding, TextMark } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { mode, revealRun, selectFinding, selection } from '../../state/store';
import { Visible } from '../components/Visible';
import { findingMap, isSelected, scrollBehavior, topSeverity } from './derived';
import { type Piece, splitLines } from './textSegments';

const INITIAL_LINES = 4000;
const BLOCK = 200;
/** Offer a jump when the first mark sits below roughly one screen of source. */
const JUMP_AFTER_LINE = 24;

function markKind(marks: readonly TextMark[]): TextMark['kind'] {
  if (marks.some((m) => m.kind === 'hidden')) return 'hidden';
  if (marks.some((m) => m.kind === 'decoded')) return 'decoded';
  return 'invisible-chars';
}

function Ghosts({ piece }: { piece: Piece }) {
  const t = useT();
  const shown = new Set<string>();
  const out: Finding[] = [];
  for (const m of piece.ending) {
    for (const id of m.findingIds) {
      const f = findingMap.value.get(id);
      if (f?.decoded && !shown.has(id)) {
        shown.add(id);
        out.push(f);
      }
    }
  }
  return (
    <>
      {out.map((f) => (
        <span key={f.id} class={`tm-ghost tm-ghost--${f.severity}`} data-fids={f.id}>
          <span class="tm-ghost__label">{t.xray.decodedPrefix}</span>
          {f.decoded}
        </span>
      ))}
    </>
  );
}

function PieceView({ piece, line }: { piece: Piece; line: number }) {
  const t = useT();
  const m = mode.value;
  if (m === 'human') return <>{piece.text}</>;
  if (piece.marks.length === 0) return <Visible text={piece.text} tone="quiet" />;
  const ids = [...new Set(piece.marks.flatMap((mk) => mk.findingIds))];
  const sev = topSeverity(ids) ?? 'info';
  const kind = markKind(piece.marks);
  const first = findingMap.value.get(ids[0] ?? '');
  const select = () => {
    if (ids[0]) selectFinding(ids[0], 'viewer');
  };
  return (
    <>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: mouse shortcut only; every mark is reachable by keyboard through the findings list */}
      <mark
        class={`tm tm--${kind} tm--${sev}${isSelected(ids) ? ' is-selected' : ''}`}
        data-fids={ids.join(' ')}
        style={{ '--line': Math.min(line, 60) }}
        onClick={select}
      >
        {first && (
          <span class="sr-only">
            {t.severity[first.severity]} · {t.technique[first.technique].label}:{' '}
          </span>
        )}
        {/* Info marks (soft hyphen, word joiner …) stay grey like the summary: red is kept for warnings. */}
        <Visible text={piece.text} tone={sev === 'info' ? 'quiet' : 'alert'} />
      </mark>
      {piece.ending.length > 0 && <Ghosts piece={piece} />}
    </>
  );
}

export function TextView({ text, marks }: { text: string; marks: readonly TextMark[] }) {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  const showAll = useSignal(false);
  const lines = useMemo(() => splitLines(text, marks), [text, marks]);
  const limit = showAll.value ? lines.length : Math.min(lines.length, INITIAL_LINES);

  const sel = selection.value;
  useLayoutEffect(() => {
    if (!sel || sel.origin === 'viewer') return;
    const target = marks.find((mk) => mk.findingIds.includes(sel.id));
    if (target && !showAll.value) {
      const lineOfMark = text.slice(0, target.start).split('\n').length;
      if (lineOfMark > INITIAL_LINES) {
        showAll.value = true;
        return;
      }
    }
    requestAnimationFrame(() => {
      const el = root.current?.querySelector<HTMLElement>(`[data-fids~="${CSS.escape(sel.id)}"]`);
      el?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    });
  }, [sel, showAll.value]);

  const first = marks.reduce<TextMark | undefined>(
    (a, mk) => (mk.findingIds.length > 0 && (!a || mk.start < a.start) ? mk : a),
    undefined,
  );
  const firstLine = first ? text.slice(0, first.start).split('\n').length : 0;

  const jumpToFirst = () => {
    const go = () => {
      const el = root.current?.querySelector<HTMLElement>('mark[data-fids]');
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      el.classList.remove('is-flash');
      void el.offsetWidth;
      el.classList.add('is-flash');
    };
    if (firstLine > limit) {
      showAll.value = true;
      requestAnimationFrame(() => requestAnimationFrame(go));
    } else go();
  };

  const blocks: Piece[][][] = [];
  for (let i = 0; i < limit; i += BLOCK) blocks.push(lines.slice(i, Math.min(limit, i + BLOCK)));
  const digits = String(lines.length).length;

  return (
    <div class="src-wrap">
      {first && firstLine > JUMP_AFTER_LINE && (
        <p class="src-jump">
          <span>{t.xray.marksAt(marks.length, firstLine)}</span>
          <button type="button" class="btn btn--ghost btn--small" onClick={jumpToFirst}>
            {t.xray.jumpFirst}
          </button>
        </p>
      )}
      <section
        ref={root}
        class={`src src--${mode.value}`}
        aria-label={t.xray.sourceLabel}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the scrollable code region must be keyboard-scrollable
        tabIndex={0}
        style={{ '--ln-digits': digits }}
        key={mode.value === 'reveal' ? `reveal-${revealRun.value}` : mode.value}
      >
        {blocks.map((block, b) => (
          <div class="src-block" key={b} style={{ '--block-lines': block.length }}>
            {block.map((pieces, i) => {
              const n = b * BLOCK + i + 1;
              return (
                <div class="src-line" key={n}>
                  <span class="src-ln" aria-hidden="true">
                    {n}
                  </span>
                  <span class="src-code">
                    {pieces.map((p) => (
                      <PieceView key={p.start} piece={p} line={n} />
                    ))}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </section>
      {limit < lines.length && (
        <p class="src-more">
          {t.xray.truncatedLines(limit, lines.length)}
          <button
            type="button"
            class="btn btn--ghost btn--small"
            onClick={() => (showAll.value = true)}
          >
            {t.xray.showAllLines}
          </button>
        </p>
      )}
    </div>
  );
}
