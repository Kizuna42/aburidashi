import { z } from 'zod';
import { describeCoverage } from './coverageDetail';
import type { Lang, Location, ScanResult } from './types';

/** zod schema of the exported JSON report (schema id 'aburidashi.report/v1'). */
export const ReportV1Schema = z.object({
  schema: z.literal('aburidashi.report/v1'),
  engine: z.string(),
  generatedAt: z.string(),
  file: z.object({ name: z.string(), size: z.number(), kind: z.string(), sha256: z.string() }),
  summary: z.object({
    counts: z.object({
      critical: z.number(),
      high: z.number(),
      medium: z.number(),
      info: z.number(),
    }),
    aiOnlyChars: z.number(),
    totalChars: z.number(),
    /**
     * false when a coverage check is 'partial' or 'skipped' (findings then cover only part of the file).
     * Optional: reports written before it was added omit it.
     */
    complete: z.boolean().optional(),
    /** The checks that are 'partial' or 'skipped', in coverage order (empty when complete). */
    incompleteChecks: z.array(z.string()).optional(),
  }),
  findings: z.array(
    z.object({
      id: z.string(),
      technique: z.string(),
      severity: z.enum(['critical', 'high', 'medium', 'info']),
      hiddenness: z.enum(['certain', 'likely', 'possible']),
      score: z.number(),
      location: z.record(z.string(), z.unknown()),
      text: z.string(),
      decoded: z.string().optional(),
      phraseCategories: z.array(z.string()),
      notes: z.array(z.string()),
    }),
  ),
  coverage: z.array(
    z.object({ check: z.string(), status: z.string(), detail: z.string().optional() }),
  ),
  disclaimer: z.string(),
});
export type ReportV1 = z.infer<typeof ReportV1Schema>;

type ReportFinding = ReportV1['findings'][number];

const REDACT_KEEP = 12;
const REDACTION_MARK = '█';

const DISCLAIMER: Record<Lang, string> = {
  ja:
    '検出されなかったことは安全を意味しません。Aburidashi は既知の隠し方をブラウザ内で機械的に調べるツールです。' +
    '画像内の文字（OCR）やグリフの差し替えなど、検査範囲で対象外とした手口は検出できません。' +
    'この結果だけで、文書を AI に渡しても安全だと判断しないでください。',
  en:
    'No findings does not mean the document is safe. Aburidashi checks for known hiding techniques, ' +
    'mechanically and inside your browser. Techniques the coverage table marks as not covered, such as text ' +
    'inside images (OCR) or glyph remapping, are not detected. Do not treat this report alone as proof that ' +
    'the document is safe to give to an AI.',
};

/** Keeps the first 12 code points and masks every later one, so the length in code points is unchanged. */
function redact(text: string): string {
  let out = '';
  let i = 0;
  for (const ch of text) out += i++ < REDACT_KEEP ? ch : REDACTION_MARK;
  return out;
}

function copyLocation(location: Location): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(location)) {
    if (value === undefined) continue;
    out[key] = typeof value === 'object' && value !== null ? { ...value } : value;
  }
  return out;
}

/** Coverage statuses that mean a check did not look at the whole file. */
const INCOMPLETE_STATUSES: ReadonlySet<string> = new Set(['partial', 'skipped']);

function isIncomplete(c: { status: string }): boolean {
  return INCOMPLETE_STATUSES.has(c.status);
}

/** ScanResult → ReportV1. redact: replace finding text/decoded after the first 12 chars with '█' of the same length. */
export function toReportV1(
  result: ScanResult,
  opts: { redact: boolean; generatedAt: string; lang: Lang },
): ReportV1 {
  const conceal = opts.redact ? redact : (text: string) => text;
  const { name, size, kind, sha256 } = result.file;
  const incompleteChecks = result.coverage.filter(isIncomplete).map((c) => c.check);
  return {
    schema: 'aburidashi.report/v1',
    engine: result.engine,
    generatedAt: opts.generatedAt,
    file: { name, size, kind, sha256 },
    summary: {
      counts: { ...result.summary.counts },
      aiOnlyChars: result.summary.aiOnlyChars,
      totalChars: result.summary.totalChars,
      complete: incompleteChecks.length === 0,
      incompleteChecks,
    },
    findings: result.findings.map((f) => ({
      id: f.id,
      technique: f.technique,
      severity: f.severity,
      hiddenness: f.hiddenness,
      score: f.score,
      location: copyLocation(f.location),
      text: conceal(f.text),
      ...(f.decoded === undefined ? {} : { decoded: conceal(f.decoded) }),
      phraseCategories: [...new Set(f.phraseHits.map((h) => h.category))],
      notes: [...f.notes],
    })),
    coverage: result.coverage.map((c) => ({
      check: c.check,
      status: c.status,
      ...(c.detail === undefined ? {} : { detail: c.detail }),
    })),
    disclaimer: DISCLAIMER[opts.lang],
  };
}

interface Strings {
  title: string;
  file: string;
  kind: string;
  size: (bytes: number) => string;
  engine: string;
  generatedAt: string;
  summary: string;
  severity: string;
  count: string;
  aiOnly: (aiOnly: string, total: string) => string;
  findings: (n: string) => string;
  noFindings: string;
  /** One line near the top when some check is partial or skipped; items are "check (status: detail)". */
  incomplete: (items: string) => string;
  columns: readonly [string, string, string, string, string, string, string, string];
  decoded: string;
  coverage: string;
  check: string;
  status: string;
  detail: string;
  page: (n: number) => string;
  line: (line: number, column: number | undefined) => string;
  offset: (n: number) => string;
  severities: Record<ReportFinding['severity'], string>;
  hiddenness: Record<ReportFinding['hiddenness'], string>;
  statuses: Record<string, string>;
  techniques: Record<string, string>;
  categories: Record<string, string>;
  notes: Record<string, string>;
  checks: Record<string, string>;
}

const JA: Strings = {
  title: 'Aburidashi 検査レポート',
  file: 'ファイル',
  kind: '形式',
  size: (bytes) => `${formatBytes(bytes)}（${formatInt(bytes, 'ja')} バイト）`,
  engine: 'エンジン',
  generatedAt: '作成日時',
  summary: '概要',
  severity: '重大度',
  count: '件数',
  aiOnly: (aiOnly, total) => `AI だけが読む文字: **${aiOnly}** 字（全 ${total} 字中）`,
  findings: (n) => `検出結果（${n} 件）`,
  noFindings: '既知の手口による隠し文字は見つかりませんでした。',
  incomplete: (items) =>
    `**一部のみ検査:** 次の検査はファイル全体を調べていません — ${items}。結果は調べた範囲のものです（「検査範囲」の表を参照）。`,
  columns: ['#', '重大度', '手口', '不可視の確度', '位置', '指示の種類', 'テキスト', '備考'],
  decoded: '復号',
  coverage: '検査範囲',
  check: '検査',
  status: '状態',
  detail: '詳細',
  page: (n) => `p.${n}`,
  line: (line, column) => (column === undefined ? `${line} 行` : `${line} 行 ${column} 列`),
  offset: (n) => `オフセット ${n}`,
  severities: { critical: '重大', high: '高', medium: '中', info: '情報' },
  hiddenness: { certain: '確実', likely: '高い', possible: '可能性' },
  statuses: { done: '実施', partial: '一部', skipped: '省略', 'not-supported': '対象外' },
  techniques: {
    'tag-chars': 'タグ文字による埋め込み',
    'vs-smuggling': '異体字セレクタによる埋め込み',
    'zero-width': 'ゼロ幅文字',
    'bidi-control': '双方向制御文字',
    'invisible-format': '不可視の書式文字',
    'ivs-legit': '正当な異体字シーケンス',
    'no-ink': 'インクなし',
    covered: '覆い隠し',
    'same-color': '背景と同色',
    'low-contrast': '低コントラスト',
    transparent: '透明',
    'render-invisible': '不可視の描画モード',
    'tiny-font': '極小文字',
    'off-page': 'ページ外',
    'hidden-layer': '非表示レイヤー',
    metadata: 'メタデータ',
    annotation: '注釈',
    'docx-vanish': '隠し文字書式',
    'docx-same-color': '背景と同色',
    'docx-tiny': '極小文字',
    'docx-comment': 'コメント',
    'css-hidden': 'CSS で非表示',
    'css-offscreen': '画面外に配置',
    'css-transparent': 'CSS で透明',
    'css-tiny': '極小文字',
    'css-same-color': '背景と同色',
    'aria-hidden': 'aria-hidden',
    'html-comment': 'HTML コメント',
    'html-nonrendered': '描画されない HTML',
    'md-comment': 'Markdown コメント',
    'md-hidden-html': 'Markdown 内の隠し HTML',
  },
  categories: {
    override: '指示の上書き',
    evaluation: '評価の誘導',
    selection: '選考の誘導',
    exfiltration: '情報の持ち出し',
    tool: 'ツール実行',
    role: '役割の変更',
    template: 'チャットテンプレート',
    concealment: '隠蔽',
    canary: 'カナリア',
  },
  notes: {
    'possible-canary': 'カナリア（AI 利用の検知用）の可能性',
    'overlaps-visible-text': '見えている文字と重なる',
    partial: '一部だけ不可視',
    'beyond-perception-limit': '描画検査の範囲外（構造のみ）',
    'legit-variant': '正当な異体字',
  },
  checks: {
    unicode: 'Unicode の不可視文字',
    phrases: '指示らしさ',
    'pdf-perception': 'PDF 描画差分',
    'pdf-structure': 'PDF 構造',
    'pdf-metadata': 'PDF メタデータ',
    'pdf-annotations': 'PDF 注釈',
    'pdf-layers': 'PDF レイヤー',
    'docx-runs': 'Word 文字書式',
    'docx-comments': 'Word コメント',
    'docx-metadata': 'Word 文書プロパティ',
    'html-computed-style': 'HTML 計算済みスタイル',
    'html-source': 'HTML ソース',
    'md-source': 'Markdown ソース',
    ocr: '画像内の文字（OCR）',
    'glyph-remap': 'グリフの差し替え',
  },
};

const EN: Strings = {
  title: 'Aburidashi scan report',
  file: 'File',
  kind: 'Format',
  size: (bytes) => `${formatBytes(bytes)} (${formatInt(bytes, 'en')} bytes)`,
  engine: 'Engine',
  generatedAt: 'Generated',
  summary: 'Summary',
  severity: 'Severity',
  count: 'Count',
  aiOnly: (aiOnly, total) => `AI-only characters: **${aiOnly}** of ${total}`,
  findings: (n) => `Findings (${n})`,
  noFindings: 'No hidden text was found with the known techniques.',
  incomplete: (items) =>
    `**Partially scanned:** these checks did not cover the whole file — ${items}. The findings cover only what was checked (see Coverage).`,
  columns: ['#', 'Severity', 'Technique', 'Hiddenness', 'Location', 'Instruction', 'Text', 'Notes'],
  decoded: 'decoded',
  coverage: 'Coverage',
  check: 'Check',
  status: 'Status',
  detail: 'Detail',
  page: (n) => `p. ${n}`,
  line: (line, column) => (column === undefined ? `line ${line}` : `line ${line}, col ${column}`),
  offset: (n) => `offset ${n}`,
  severities: { critical: 'Critical', high: 'High', medium: 'Medium', info: 'Info' },
  hiddenness: { certain: 'Certain', likely: 'Likely', possible: 'Possible' },
  statuses: {
    done: 'Done',
    partial: 'Partial',
    skipped: 'Skipped',
    'not-supported': 'Not supported',
  },
  techniques: {
    'tag-chars': 'Tag-character smuggling',
    'vs-smuggling': 'Variation-selector smuggling',
    'zero-width': 'Zero-width characters',
    'bidi-control': 'Bidi control characters',
    'invisible-format': 'Invisible format characters',
    'ivs-legit': 'Legitimate ideographic variation',
    'no-ink': 'No visible ink',
    covered: 'Covered by other content',
    'same-color': 'Same colour as background',
    'low-contrast': 'Low contrast',
    transparent: 'Transparent',
    'render-invisible': 'Invisible render mode',
    'tiny-font': 'Tiny font',
    'off-page': 'Off the page',
    'hidden-layer': 'Hidden layer',
    metadata: 'Metadata',
    annotation: 'Annotation',
    'docx-vanish': 'Hidden-text formatting',
    'docx-same-color': 'Same colour as background',
    'docx-tiny': 'Tiny font',
    'docx-comment': 'Comment',
    'css-hidden': 'Hidden by CSS',
    'css-offscreen': 'Positioned off-screen',
    'css-transparent': 'Transparent via CSS',
    'css-tiny': 'Tiny font',
    'css-same-color': 'Same colour as background',
    'aria-hidden': 'aria-hidden',
    'html-comment': 'HTML comment',
    'html-nonrendered': 'Non-rendered HTML',
    'md-comment': 'Markdown comment',
    'md-hidden-html': 'Hidden HTML in Markdown',
  },
  categories: {
    override: 'Override',
    evaluation: 'Evaluation',
    selection: 'Selection',
    exfiltration: 'Exfiltration',
    tool: 'Tool use',
    role: 'Role change',
    template: 'Chat template',
    concealment: 'Concealment',
    canary: 'Canary',
  },
  notes: {
    'possible-canary': 'Possible canary (AI-use tripwire)',
    'overlaps-visible-text': 'Overlaps visible text',
    partial: 'Partly hidden',
    'beyond-perception-limit': 'Beyond the render-check limit (structure only)',
    'legit-variant': 'Legitimate variant',
  },
  checks: {
    unicode: 'Unicode invisibles',
    phrases: 'Instruction phrases',
    'pdf-perception': 'PDF render difference',
    'pdf-structure': 'PDF structure',
    'pdf-metadata': 'PDF metadata',
    'pdf-annotations': 'PDF annotations',
    'pdf-layers': 'PDF layers',
    'docx-runs': 'Word run formatting',
    'docx-comments': 'Word comments',
    'docx-metadata': 'Word document properties',
    'html-computed-style': 'HTML computed style',
    'html-source': 'HTML source',
    'md-source': 'Markdown source',
    ocr: 'Text in images (OCR)',
    'glyph-remap': 'Glyph remapping',
  },
};

const STRINGS: Record<Lang, Strings> = { ja: JA, en: EN };
const SEVERITY_ORDER = ['critical', 'high', 'medium', 'info'] as const;
const SNIPPET_MAX = 120;
const NONE = '—';

/** Characters a reader cannot see: controls, format characters, variation selectors and other ignorables. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u;
const LINE_BREAK = /\r\n|[\n\r\v\f\p{Zl}\p{Zp}]/gu;
/** Inline Markdown/GFM syntax characters, escaped with a backslash so hostile text stays literal. */
const MARKDOWN_SPECIAL = /[\\`*_[\]<>|~&$]/g;

function formatInt(n: number, lang: Lang): string {
  return new Intl.NumberFormat(lang === 'ja' ? 'ja-JP' : 'en-US').format(n);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeMarkdown(text: string): string {
  return text.replace(MARKDOWN_SPECIAL, '\\$&');
}

/** A code span whose fence is longer than any backtick run inside; pipes escaped for use in a table cell. */
function code(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text.replaceAll('|', '\\|')}${pad}${fence}`;
}

/** Text for a code span: one line, invisible and bidi characters shown as U+XXXX. */
function singleLineCode(text: string): string {
  return Array.from(text.replace(LINE_BREAK, ' '))
    .map((ch) => (INVISIBLE.test(ch) ? `⟦${codePointLabel(ch)}⟧` : ch))
    .join('');
}

function codePointLabel(ch: string): string {
  return `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * A single-line, table-safe rendering of machine-read text: line breaks become ⏎, invisible characters become
 * ⟦U+XXXX⟧ chips (runs of the same one collapse to ⟦U+XXXX ×n⟧), Markdown syntax is escaped, and the text is cut
 * after SNIPPET_MAX code points.
 */
function snippet(text: string): string {
  return singleLine(text, SNIPPET_MAX) || NONE;
}

/**
 * URLs in machine-read text: rendered as code spans so GitHub, Notion or Slack do not turn them into live links
 * (bare URLs autolink in GFM).
 */
const URLISH = /(?:https?|ftp):\/\/[^\s<>`|\p{Cc}\p{Cf}]+|www\.[^\s<>`|\p{Cc}\p{Cf}]+/giu;

/**
 * One line of untrusted text for any place in the report (file name, part, snippet): line breaks become ⏎,
 * invisible and bidi characters become ⟦U+XXXX⟧ chips, Markdown syntax is escaped, URLs become code spans, and
 * the text is cut after max code points. A file name such as "a\n# Heading" can then not add report structure.
 */
function singleLine(text: string, max = Number.POSITIVE_INFINITY): string {
  const chars = Array.from(text.replace(LINE_BREAK, '\n').replace(/\t/g, ' '));
  const shown = chars.length > max ? chars.slice(0, max) : chars;
  const joined = shown.join('');
  let out = '';
  let last = 0;
  for (const m of joined.matchAll(URLISH)) {
    // Trailing punctuation ("…/login)." ) is not part of the link, as in GFM.
    const url = m[0].replace(/[)\].,;:!?'"]+$/u, '');
    out += plainLine(Array.from(joined.slice(last, m.index))) + code(url);
    last = m.index + url.length;
  }
  out += plainLine(Array.from(joined.slice(last)));
  if (chars.length > max) out += '…';
  return out.trim();
}

function plainLine(shown: readonly string[]): string {
  let out = '';
  let i = 0;
  while (i < shown.length) {
    const ch = shown[i] as string;
    if (ch === '\n') {
      out += ' ⏎ ';
      i++;
    } else if (INVISIBLE.test(ch)) {
      let run = 1;
      while (shown[i + run] === ch) run++;
      out += run > 1 ? `⟦${codePointLabel(ch)} ×${run}⟧` : `⟦${codePointLabel(ch)}⟧`;
      i += run;
    } else {
      out += escapeMarkdown(ch);
      i++;
    }
  }
  return out;
}

function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

function table(
  header: readonly string[],
  align: readonly ('left' | 'right')[],
  rows: readonly (readonly string[])[],
): string {
  const rule = header.map((_, i) => (align[i] === 'right' ? '---:' : '---'));
  return [tableRow(header), tableRow(rule), ...rows.map(tableRow)].join('\n');
}

function formatLocation(location: Record<string, unknown>, s: Strings): string {
  const num = (key: string): number | undefined => {
    const value = location[key];
    return typeof value === 'number' ? value : undefined;
  };
  const str = (key: string): string | undefined => {
    const value = location[key];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const parts: string[] = [];
  const page = num('page');
  if (page !== undefined) {
    const rect = location.rect as { x?: unknown; y?: unknown } | undefined;
    const at =
      typeof rect?.x === 'number' && typeof rect.y === 'number'
        ? ` (${Math.round(rect.x)}, ${Math.round(rect.y)})`
        : '';
    parts.push(s.page(page) + at);
  }
  const part = str('part');
  if (part !== undefined && part !== 'body') parts.push(singleLine(part));
  const line = num('line');
  const offset = num('offset');
  if (line !== undefined) parts.push(s.line(line, num('column')));
  else if (offset !== undefined && page === undefined) parts.push(s.offset(offset));
  const selector = str('selector');
  if (selector !== undefined) parts.push(code(singleLineCode(selector)));
  return parts.join(' · ') || NONE;
}

function label(map: Record<string, string>, key: string): string {
  return escapeMarkdown(map[key] ?? key);
}

function findingRow(f: ReportFinding, index: number, s: Strings): string[] {
  const technique = s.techniques[f.technique];
  const text =
    f.decoded !== undefined && f.decoded !== ''
      ? `${s.decoded}: ${snippet(f.decoded)}`
      : snippet(f.text);
  return [
    String(index + 1),
    s.severities[f.severity],
    technique === undefined
      ? code(f.technique)
      : `${escapeMarkdown(technique)} ${code(f.technique)}`,
    s.hiddenness[f.hiddenness],
    formatLocation(f.location, s),
    f.phraseCategories.map((c) => label(s.categories, c)).join(', ') || NONE,
    text,
    f.notes.map((n) => label(s.notes, n)).join(', ') || NONE,
  ];
}

// Preserve existing English Markdown (including ASCII page ranges) and escape after formatting.
function coverageSnippet(detail: string, lang: Lang): string {
  return snippet(lang === 'ja' ? describeCoverage(detail, lang) : detail);
}

/**
 * The "partially scanned" line, or [] when every check ran in full. Derived from the coverage table, so a
 * report written before summary.complete existed gets the line too.
 */
function incompleteLine(report: ReportV1, s: Strings, lang: Lang): string[] {
  const items = report.coverage.filter(isIncomplete).map((c) => {
    const status = label(s.statuses, c.status);
    const detail =
      c.detail === undefined || c.detail === '' ? '' : `: ${coverageSnippet(c.detail, lang)}`;
    return lang === 'ja'
      ? `${label(s.checks, c.check)}（${status}${detail}）`
      : `${label(s.checks, c.check)} (${status}${detail})`;
  });
  if (items.length === 0) return [];
  return [`> ${s.incomplete(items.join(lang === 'ja' ? '、' : '; '))}`, ''];
}

/** Human-readable Markdown report in ja or en, with a coverage table and the "not found ≠ safe" disclaimer. */
export function reportToMarkdown(report: ReportV1, lang: Lang): string {
  const s = STRINGS[lang];
  const { file, summary } = report;
  const out: string[] = [
    `# ${s.title}`,
    '',
    `- **${s.file}:** ${singleLine(file.name) || NONE}`,
    `- **${s.kind}:** ${escapeMarkdown(file.kind.toUpperCase())} · ${s.size(file.size)}`,
    `- **SHA-256:** ${code(file.sha256)}`,
    `- **${s.engine}:** ${escapeMarkdown(report.engine)}`,
    `- **${s.generatedAt}:** ${escapeMarkdown(report.generatedAt)}`,
    '',
    ...incompleteLine(report, s, lang),
    `## ${s.summary}`,
    '',
    table(
      [s.severity, s.count],
      ['left', 'right'],
      SEVERITY_ORDER.map((sev) => [
        `${s.severities[sev]} (${sev})`,
        formatInt(summary.counts[sev], lang),
      ]),
    ),
    '',
    s.aiOnly(formatInt(summary.aiOnlyChars, lang), formatInt(summary.totalChars, lang)),
    '',
    `## ${s.findings(formatInt(report.findings.length, lang))}`,
    '',
    report.findings.length === 0
      ? s.noFindings
      : table(
          s.columns,
          ['right'],
          report.findings.map((f, i) => findingRow(f, i, s)),
        ),
    '',
    `## ${s.coverage}`,
    '',
    table(
      [s.check, s.status, s.detail],
      [],
      report.coverage.map((c) => [
        label(s.checks, c.check),
        label(s.statuses, c.status),
        c.detail === undefined || c.detail === '' ? NONE : coverageSnippet(c.detail, lang),
      ]),
    ),
    '',
    '---',
    '',
    `> ${DISCLAIMER[lang]}`,
    '',
  ];
  return out.join('\n');
}
