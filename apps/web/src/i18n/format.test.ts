import { DEFAULT_SETTINGS, type Evidence } from '@aburidashi/core';
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { formatCoverageDetail, formatEvidence, formatLocation, formatPart } from './format';
import { ja } from './ja';

const dicts = { en, ja };
const source = (metrics: Evidence['metrics']): Evidence => ({ method: 'source', metrics });

/** Every 'source' construct the engines emit (core pdf/meta, html, text; web engine/html). */
const CONSTRUCTS = [
  'html-comment',
  'md-comment',
  'md-ref-comment',
  'template',
  'noscript',
  'meta',
  'title',
  'info-dict',
  'xmp',
  'annotation',
  'docprops',
  'outline',
  'attachment',
  'md-attribute',
  'attribute',
  'fallback',
];

describe.each(Object.entries(dicts))('formatEvidence (%s)', (_, d) => {
  it('has a label for every construct the engines emit', () => {
    for (const c of CONSTRUCTS) {
      expect(d.evidence.construct[c], c).toBeTruthy();
      const [chip] = formatEvidence(source({ construct: c }), d);
      expect(chip?.text).toBe(d.evidence.construct[c]);
    }
  });

  it('never shows an unknown construct key as it is', () => {
    const chips = formatEvidence(source({ construct: 'brand-new-thing' }), d);
    expect(chips.map((c) => c.text)).toEqual([d.evidence.unknownConstruct]);
  });

  it('words the field per construct', () => {
    const texts = (m: Evidence['metrics']) => formatEvidence(source(m), d).map((c) => c.text);
    expect(texts({ construct: 'attribute', field: 'alt' })).toEqual([
      d.evidence.construct.attribute,
      d.evidence.attribute('alt'),
    ]);
    expect(texts({ construct: 'fallback', field: 'canvas' })).toEqual([
      d.evidence.construct.fallback,
      d.evidence.fallback('canvas'),
    ]);
    expect(texts({ construct: 'md-attribute', field: 'front-matter' })).toEqual([
      d.evidence.construct['md-attribute'],
      d.evidence.mdField['front-matter'],
    ]);
    expect(texts({ construct: 'md-attribute', field: 'aria-label' })).toEqual([
      d.evidence.construct['md-attribute'],
      d.evidence.attribute('aria-label'),
    ]);
    // A bookmark's field is always its title, a <title>'s is itself: no second chip.
    expect(texts({ construct: 'outline', field: 'Title' })).toEqual([d.evidence.construct.outline]);
    expect(texts({ construct: 'title', field: 'title' })).toEqual([d.evidence.construct.title]);
    expect(texts({ construct: 'attachment', field: 'cv.txt' })).toEqual([
      d.evidence.construct.attachment,
      d.evidence.attachment('cv.txt'),
    ]);
    expect(texts({ construct: 'info-dict', field: 'Subject' })).toEqual([
      d.evidence.construct['info-dict'],
      d.evidence.field('Subject'),
    ]);
  });

  it("labels an HTML 'covered' finding's cover and its colour", () => {
    const cover = formatEvidence(
      { method: 'computed-style', metrics: { property: 'covered-by', value: 'body > div#lid' } },
      d,
      'covered',
    );
    expect(cover).toEqual([{ text: d.evidence.coveredBy('body > div#lid'), code: true }]);
    const colour = formatEvidence(
      { method: 'computed-style', metrics: { property: 'background-color', value: '#FFFFFF' } },
      d,
      'covered',
    );
    expect(colour).toEqual([{ text: d.evidence.coverColor('#ffffff'), swatch: '#ffffff' }]);
    // The browser reports computed colours as rgb().
    const computed = formatEvidence(
      {
        method: 'computed-style',
        metrics: { property: 'background-color', value: 'rgb(255, 250, 240)' },
      },
      d,
      'covered',
    );
    expect(computed).toEqual([{ text: d.evidence.coverColor('#fffaf0'), swatch: '#fffaf0' }]);
    // Elsewhere background-color is the text's own background: shown as the CSS it is.
    const css = formatEvidence(
      { method: 'computed-style', metrics: { property: 'background-color', value: '#ffffff' } },
      d,
      'css-same-color',
    );
    expect(css[0]?.text).toBe('background-color:#ffffff');
  });
});

describe.each(Object.entries(dicts))('parts and coverage details (%s)', (_, d) => {
  it('names DOCX package parts instead of showing their paths', () => {
    for (const part of [
      'word/header1.xml',
      'word/footer2.xml',
      'word/footnotes.xml',
      'word/endnotes.xml',
      'word/settings.xml',
      'docProps/custom.xml',
      'customXml/item1.xml',
    ]) {
      expect(formatPart(part, d), part).not.toBe(part);
    }
    expect(formatPart('word/header1.xml', d)).toBe(d.location.part.header);
    expect(formatLocation({ part: 'word/document2.xml', offset: 0 }, d)).toBe('');
    expect(formatPart('source', d)).toBe(d.location.part.source);
    expect(formatPart('unknown/part.xml', d)).toBe('unknown/part.xml');
  });

  it("reads the engine's page-range detail at the current render limit", () => {
    const n = DEFAULT_SETTINGS.maxPerceptionPages;
    const isJa = d.lang === 'ja';
    expect(formatCoverageDetail({ detail: `pages 1-${n} of ${n + 31}` }, d)).toBe(
      isJa ? `全 ${n + 31} ページ中 1〜${n} ページ` : `pages 1–${n} of ${n + 31}`,
    );
    expect(formatCoverageDetail({ detail: 'pages 0 of 7' }, d)).toBe(
      isJa ? '全 7 ページとも未実施' : 'none of 7 pages',
    );
    expect(formatCoverageDetail({ detail: '3 comments' }, d)).toBe(
      isJa ? 'コメント 3 件' : '3 comments',
    );
    expect(formatCoverageDetail({ detail: '12 paragraphs in 3 parts' }, d)).toBe(
      isJa ? '3 パート・12 段落' : '12 paragraphs in 3 parts',
    );
    expect(formatCoverageDetail({ detail: '1 hidden of 2' }, d)).toBe(
      isJa ? '2 レイヤー中 1 件が非表示' : '1 of 2 layers hidden',
    );
    expect(formatCoverageDetail({ detail: '0 hidden of 0' }, d)).toBe(
      isJa ? 'レイヤーなし' : 'no layers',
    );
    expect(formatCoverageDetail({ detail: 'future check v2' }, d)).toBe('future check v2');
  });
});

describe('coverage details for people reading the result', () => {
  it.each([
    ['outline 0, attachments 0', 'しおり 0 件、添付ファイル 0 件'],
    [
      'outline 2000+, attachments 3, 1 attachment bodies not read in full',
      'しおり 2000 件以上、添付ファイル 3 件（うち 1 件は本文の一部または全部を未検査）',
    ],
    ['outline unreadable, attachments unreadable', 'しおりと添付ファイルを読み取れませんでした'],
    ['optional content unreadable', 'レイヤー情報を読み取れませんでした'],
    [
      '12 paragraphs in 3 parts; unreadable: word/header1.xml, word/footer1.xml',
      '3 パート・12 段落（word/header1.xml, word/footer1.xml を読み取れませんでした）',
    ],
    [
      'load timed out; first 42 text nodes (time limit)',
      '読み込み時間の上限に達しました。テキストノードを先頭から 42 件検査した時点で制限時間に達しました',
    ],
    ['document did not render', '文書を描画できませんでした'],
    [
      '400001 elements, rendered check skipped',
      '要素数が上限を超えたため、表示状態の検査を省略しました（400001 件）',
    ],
    ['first 20000 text nodes', '先頭のテキストノード 20000 件を検査'],
    ['first 2000 hit tests', '表示位置の照合は先頭の 2000 件まで'],
    ['8 hit tests (time limit)', '表示位置を 8 回照合した時点で時間上限に達しました'],
    ['decoded as shift_jis', 'shift_jis で読み込みました'],
    ['utf-16le BOM removed', 'utf-16le の先頭の BOM を除きました'],
    ['invalid UTF-8 replaced with U+FFFD', 'UTF-8 で読めない箇所を U+FFFD に置き換えました'],
  ])('labels %s in Japanese', (detail, expected) => {
    expect(formatCoverageDetail({ detail }, ja)).toBe(expected);
    expect(formatCoverageDetail({ detail }, en)).toBe(detail);
  });
});

describe('render limit in the copy', () => {
  const n = DEFAULT_SETTINGS.maxPerceptionPages;

  it.each(Object.entries(dicts))('%s: /coverage and /about follow maxPerceptionPages', (_, d) => {
    const row = d.coverage.rows.find((r) => r.marks.pdf === 'yes' && r.marks.docx === 'na');
    expect(row?.detail).toContain(String(n));
    const limits = d.about.sections.find((s) => s.id === 'limits')?.list ?? [];
    // "after page 100" / "101 ページ目以降"
    expect(limits.some((l) => l.includes(String(n)) || l.includes(String(n + 1)))).toBe(true);
    const json = JSON.stringify([d.coverage, d.about]);
    // No other page count is written into the copy (the old fixed "30" / "31").
    if (n !== 30) expect(json).not.toMatch(/\b3[01] (?:pages|ページ)|page 30\b|31 ページ目/);
  });
});

describe('coverage details for gaps a scan cannot close', () => {
  it.each([
    [
      '1 runs use fonts not embedded in the file',
      '1 run uses a font not embedded in the file',
      'ファイルに埋め込まれていないフォントを使う文字列 1 件は、描画の差分で確かめられません',
    ],
    [
      'pages 1-100 of 120; 12 runs use fonts not embedded in the file',
      'pages 1–100 of 120; 12 runs use fonts not embedded in the file',
      '全 120 ページ中 1〜100 ページ。ファイルに埋め込まれていないフォントを使う文字列 12 件は、描画の差分で確かめられません',
    ],
    [
      'pages 2 are images with little or no text',
      'page 2 is an image with little or no text',
      '2 ページは、文字がないかわずかしかない画像です。画像の中の文字は読めません',
    ],
    [
      'pages 2, 5-9 are images with little or no text',
      'pages 2, 5–9 are images with little or no text',
      '2、5〜9 ページは、文字がないかわずかしかない画像です。画像の中の文字は読めません',
    ],
    [
      'pages 1, 3 and 5 more are images with little or no text',
      'pages 1, 3 and 5 more are images with little or no text',
      '1、3 ページ（ほか 5 ページ）は、文字がないかわずかしかない画像です。画像の中の文字は読めません',
    ],
    [
      '1 embedded parts not scanned: word/a-b.docx',
      '1 embedded part not scanned: word/a-b.docx',
      '埋め込みファイル 1 件は未検査（word/a-b.docx）',
    ],
  ])('%s', (detail, inEnglish, inJapanese) => {
    expect(formatCoverageDetail({ detail }, en)).toBe(inEnglish);
    expect(formatCoverageDetail({ detail }, ja)).toBe(inJapanese);
  });
});
