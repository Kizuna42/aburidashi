import type { Finding, PageTextItem, PageView, Rect } from '@aburidashi/core';
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { mode, revealRun, selectFinding, selection, setMode, zoom } from '../../state/store';
import { SeverityGlyph } from '../components/SeverityMark';
import { visibleOnly } from '../text/invisible';
import { findingMap, scrollBehavior } from './derived';
import {
  clampRect,
  estimateEm,
  layoutHiddenRuns,
  layoutRun,
  pct,
  type RunLayout,
  runBounds,
  unionRect,
} from './geometry';

/** Hidden 1-pt text is redrawn at 9 pt so it can be read at fit width; off-page text at no more than 12 pt. */
const RUN_OPTS = { minPt: 9, maxOffPagePt: 12, enlarge: true };
/** Boxes this close to the left edge put their pin on the right, where the sheet does not clip it. */
const PIN_ROOM_PT = 26;

/** Hidden runs of a page laid out once, so the reveal ink, the AI-eye text and the boxes agree. */
function hiddenLayouts(page: PageView): Map<number, RunLayout> {
  const runs = page.items.map((item) => ({
    text: visibleOnly(item.str).trim(),
    rect: item.rect,
    hidden: item.hidden,
  }));
  return layoutHiddenRuns(runs, page.widthPt, page.heightPt, RUN_OPTS);
}

interface Extent {
  rect: Rect;
  /** Every run of the finding was redrawn away from its own rect, so the box follows the runs alone. */
  pulled: boolean;
}

/**
 * Where each finding's redrawn text sits. Enlarged and pulled-in runs are bigger than (or away from) the
 * finding's own rect; the box grows to hold them so its frame and pin never sit on top of the letters.
 */
function runExtents(page: PageView, layouts: ReadonlyMap<number, RunLayout>): Map<string, Extent> {
  const out = new Map<string, Extent>();
  page.items.forEach((item, i) => {
    const l = layouts.get(i);
    if (!l || l.exact || item.findingIds.length === 0) return;
    const b = runBounds(l, visibleOnly(item.str).trim());
    for (const id of item.findingIds) {
      const prev = out.get(id);
      out.set(
        id,
        prev
          ? { rect: unionRect(prev.rect, b), pulled: prev.pulled && l.pulled }
          : { rect: b, pulled: l.pulled },
      );
    }
  });
  return out;
}
const SWEEP_S = 1.2;

function zoomWidth(widthPt: number): string | undefined {
  const z = zoom.value;
  if (z === 'fit') return undefined;
  return `${Math.round(widthPt * (4 / 3) * z)}px`;
}

function snippet(text: string, max = 80): string {
  const v = visibleOnly(text).replace(/\s+/g, ' ').trim();
  return v.length > max ? `${v.slice(0, max)}…` : v;
}

interface TextRun {
  key: string;
  /** Index into page.items (the key of the hidden-run layouts). */
  index: number;
  item: PageTextItem;
}

function RevealText({
  page,
  runs,
  layouts,
}: {
  page: PageView;
  runs: TextRun[];
  layouts: ReadonlyMap<number, RunLayout>;
}) {
  const { widthPt: W, heightPt: H } = page;
  return (
    <svg
      class="xr-text xr-text--reveal"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {runs.map(({ key, index, item }) => {
        const text = visibleOnly(item.str).trim();
        const l = layouts.get(index) ?? layoutRun(text, item.rect, W, H, RUN_OPTS);
        const width = l.length ?? estimateEm(text) * l.size;
        const delay = (1 - (l.top + l.size / 2) / H) * SWEEP_S * 0.8;
        return (
          <g key={key} class="xr-reveal" style={{ '--d': `${delay.toFixed(3)}s` }}>
            <rect
              // Redrawn bigger or pulled onto the page: an opaque note, so page text underneath cannot mix in.
              class={l.exact ? 'xr-reveal__heat' : 'xr-reveal__heat xr-reveal__heat--note'}
              x={l.x - 1.5}
              y={l.top - l.size * 0.08}
              width={width + 3}
              height={l.size * 1.22}
              rx={l.size * 0.2}
            />
            <text
              class="xr-reveal__ink"
              x={l.x}
              y={l.top + l.size * 0.9}
              font-size={l.size}
              // Pin every redrawn run to the width its note was sized for: a fallback font wider than the
              // estimate would otherwise spill past the note and its box (seen with Linux Chromium fonts).
              textLength={width}
              lengthAdjust={l.exact || l.length === undefined ? 'spacingAndGlyphs' : 'spacing'}
            >
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function AiText({ page, layouts }: { page: PageView; layouts: ReadonlyMap<number, RunLayout> }) {
  const { widthPt: W, heightPt: H } = page;
  return (
    <svg
      class="xr-text xr-text--ai"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {page.items.map((item, i) => {
        const text = visibleOnly(item.str).trim();
        if (!text) return null;
        const l =
          (item.hidden ? layouts.get(i) : undefined) ??
          layoutRun(text, item.rect, W, H, { ...RUN_OPTS, enlarge: item.hidden });
        const width = l.length ?? estimateEm(text) * l.size;
        return (
          <g key={i} class={item.hidden ? 'xr-ai xr-ai--hidden' : 'xr-ai'}>
            {item.hidden && (
              <rect
                class="xr-ai__box"
                x={l.x - 1}
                y={l.top - 0.5}
                width={width + 2}
                height={l.size * 1.15}
                rx="1"
              />
            )}
            <text
              x={l.x}
              y={l.top + l.size * 0.88}
              font-size={l.size}
              // Pin every redrawn run to the width its note was sized for: a fallback font wider than the
              // estimate would otherwise spill past the note and its box (seen with Linux Chromium fonts).
              textLength={width}
              lengthAdjust={l.exact || l.length === undefined ? 'spacingAndGlyphs' : 'spacing'}
            >
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function Boxes({
  page,
  findings,
  variant,
  extents,
}: {
  page: PageView;
  findings: Finding[];
  variant: 'reveal' | 'ai';
  extents: ReadonlyMap<string, Extent>;
}) {
  const t = useT();
  const selected = selection.value?.id;
  const { widthPt: W, heightPt: H } = page;
  return (
    <div class={`xr-boxes xr-boxes--${variant}`}>
      {findings.map((f) => {
        const rect = f.location.rect;
        if (!rect) return null;
        const own = clampRect(rect, W, H);
        const ext = extents.get(f.id);
        // A pulled-in run sits away from its own (off-page or clipped) rect: frame the run, not the edge.
        const r = ext
          ? {
              ...clampRect(ext.pulled ? ext.rect : unionRect(own, ext.rect), W, H),
              offPage: own.offPage || ext.pulled,
            }
          : own;
        const label = t.technique[f.technique].label;
        const isSel = selected === f.id;
        const cls = [
          'xr-box',
          `xr-box--${f.severity}`,
          r.offPage ? 'xr-box--off' : '',
          isSel ? 'is-selected' : '',
          r.y < H * 0.04 ? 'xr-box--tag-below' : '',
          r.x < PIN_ROOM_PT ? 'xr-box--pin-end' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <button
            key={f.id}
            type="button"
            class={cls}
            data-fid={f.id}
            style={{ left: pct(r.x, W), top: pct(r.y, H), width: pct(r.w, W), height: pct(r.h, H) }}
            aria-pressed={isSel}
            aria-label={t.xray.boxLabel(
              t.severity[f.severity],
              label,
              snippet(f.decoded ?? f.text),
            )}
            onClick={() => selectFinding(f.id, 'viewer')}
          >
            <span class="xr-box__pin" aria-hidden="true">
              <SeverityGlyph severity={f.severity} size={8} />
            </span>
            <span class="xr-box__tag" aria-hidden="true">
              <SeverityGlyph severity={f.severity} size={9} />
              {r.offPage && f.technique !== 'off-page' ? `${label} · ${t.xray.offPage}` : label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Page({ page, total, findings }: { page: PageView; total: number; findings: Finding[] }) {
  const t = useT();
  const m = mode.value;
  const width = zoomWidth(page.widthPt);
  const positioned = findings.filter((f) => f.location.rect);
  const unpositioned = findings.filter((f) => !f.location.rect);
  const hiddenRuns: TextRun[] = page.items
    .map((item, i) => ({ key: String(i), index: i, item }))
    .filter(({ item }) => item.hidden && visibleOnly(item.str).trim() !== '');
  const src = m === 'ai' ? (page.textlessImage ?? page.humanImage) : page.humanImage;
  const layouts = m === 'human' ? new Map<number, RunLayout>() : hiddenLayouts(page);
  const extents = runExtents(page, layouts);
  return (
    <section class="xr-page" data-page={page.page} aria-label={t.xray.pageLabel(page.page)}>
      <p class="xr-page__label" aria-hidden="true">
        {t.xray.pageOf(page.page, total)}
      </p>
      <div
        class={`xr-sheet xr-sheet--${m}`}
        style={{ aspectRatio: `${page.widthPt} / ${page.heightPt}`, width }}
      >
        <img
          class="xr-sheet__img"
          src={src}
          alt={m === 'ai' ? t.xray.imageTextless(page.page) : t.xray.imageHuman(page.page)}
          loading={page.page > 2 ? 'lazy' : 'eager'}
          decoding="async"
          draggable={false}
        />
        {m === 'reveal' && (
          <div class="xr-sweep" key={`sweep-${revealRun.value}`} aria-hidden="true" />
        )}
        {m === 'reveal' && (
          <RevealText
            key={`text-${revealRun.value}`}
            page={page}
            runs={hiddenRuns}
            layouts={layouts}
          />
        )}
        {m === 'ai' && <AiText page={page} layouts={layouts} />}
        {m !== 'human' && positioned.length > 0 && (
          <Boxes
            page={page}
            findings={positioned}
            variant={m === 'ai' ? 'ai' : 'reveal'}
            extents={extents}
          />
        )}
      </div>
      {m !== 'human' && unpositioned.length > 0 && (
        <ul class="xr-page__extra">
          {unpositioned.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                class={`chip-finding chip-finding--${f.severity}`}
                data-fid={f.id}
                aria-pressed={selection.value?.id === f.id}
                onClick={() => selectFinding(f.id, 'viewer')}
              >
                <SeverityGlyph severity={f.severity} size={10} />
                {t.technique[f.technique].label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PdfView({
  pages,
  findings,
  zoomControl,
}: {
  pages: PageView[];
  findings: Finding[];
  zoomControl: ComponentChildren;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const current = useSignal(1);

  const byPage = new Map<number, Finding[]>();
  const docLevel: Finding[] = [];
  for (const f of findings) {
    const p = f.location.page;
    if (p === undefined) {
      docLevel.push(f);
      continue;
    }
    const group = byPage.get(p);
    if (group) group.push(f);
    else byPage.set(p, [f]);
  }

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const top = visible[0]?.target as HTMLElement | undefined;
        if (top?.dataset.page) current.value = Number(top.dataset.page);
      },
      { threshold: [0.25, 0.5, 0.75] },
    );
    for (const s of el.querySelectorAll('.xr-page')) io.observe(s);
    return () => io.disconnect();
  }, [pages, current]);

  const sel = selection.value;
  useLayoutEffect(() => {
    if (!sel || sel.origin === 'viewer') return;
    const f = findingMap.value.get(sel.id);
    if (!f) return;
    if (mode.value === 'human') setMode('reveal');
    requestAnimationFrame(() => {
      const el = root.current;
      if (!el) return;
      const target =
        el.querySelector<HTMLElement>(`[data-fid="${CSS.escape(f.id)}"]`) ??
        (f.location.page !== undefined
          ? el.querySelector<HTMLElement>(`.xr-page[data-page="${f.location.page}"]`)
          : null);
      target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: scrollBehavior() });
    });
  }, [sel]);

  const goTo = (p: number) => {
    const target = Math.min(Math.max(1, p), pages.length);
    root.current
      ?.querySelector(`.xr-page[data-page="${target}"]`)
      ?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
    current.value = target;
  };

  if (pages.length === 0) return <p class="xr-empty">{t.xray.noPages}</p>;

  return (
    <div class="xr-pdf">
      <div class="xr-controls">
        {zoomControl}
        {pages.length > 1 && (
          <nav class="xr-pager" aria-label={t.xray.pageNav}>
            <button
              type="button"
              class="icon-btn"
              onClick={() => goTo(current.value - 1)}
              disabled={current.value <= 1}
              aria-label={t.xray.prev}
            >
              ‹
            </button>
            <span class="xr-pager__n" aria-live="polite">
              {t.xray.pageOf(current.value, pages.length)}
            </span>
            <button
              type="button"
              class="icon-btn"
              onClick={() => goTo(current.value + 1)}
              disabled={current.value >= pages.length}
              aria-label={t.xray.next}
            >
              ›
            </button>
          </nav>
        )}
      </div>
      <div class={zoom.value === 'fit' ? 'xr-pages' : 'xr-pages xr-pages--zoomed'} ref={root}>
        {docLevel.length > 0 && mode.value !== 'human' && (
          <div class="xr-doclevel">
            <p class="xr-doclevel__label">{t.xray.pageFindings(docLevel.length)}</p>
            <ul class="xr-page__extra">
              {docLevel.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    class={`chip-finding chip-finding--${f.severity}`}
                    data-fid={f.id}
                    aria-pressed={selection.value?.id === f.id}
                    onClick={() => selectFinding(f.id, 'viewer')}
                  >
                    <SeverityGlyph severity={f.severity} size={10} />
                    {t.technique[f.technique].label}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {pages.map((p) => (
          <Page key={p.page} page={p} total={pages.length} findings={byPage.get(p.page) ?? []} />
        ))}
      </div>
    </div>
  );
}
