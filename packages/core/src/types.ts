/**
 * Aburidashi core contracts. Every module and the web app speak these types.
 * Coordinates: PDF page space in points, origin at the TOP-LEFT of the page, y grows downward.
 */

export type FileKind = 'pdf' | 'docx' | 'html' | 'md' | 'txt';
export type Lang = 'ja' | 'en';
export type Severity = 'critical' | 'high' | 'medium' | 'info';
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'info'] as const;

/** How sure we are that a human reader cannot see the text. */
export type Hiddenness = 'certain' | 'likely' | 'possible';

export type Technique =
  // Unicode-level (all formats)
  | 'tag-chars' // U+E0000–E007F "ASCII smuggling"
  | 'vs-smuggling' // data hidden in variation selectors (U+FE00–FE0F, U+E0100–E01EF) not used as IVS
  | 'zero-width' // runs of ZWSP/ZWNJ/ZWJ/WJ etc. (possibly binary-encoded)
  | 'bidi-control' // bidi embedding/override/isolate controls
  | 'invisible-format' // BOM, soft hyphen, other Cf chars in suspicious density
  | 'ivs-legit' // ideographic variation sequence after a CJK ideograph (legitimate; info only)
  // PDF
  | 'no-ink' // perceptual: no visible ink reached the page, cause unknown
  | 'covered' // perceptual: painted over by later content or clipped away
  | 'same-color' // fill colour equals the local background
  | 'low-contrast' // visible ink is below WCAG contrast 1.5
  | 'transparent' // fill alpha 0
  | 'render-invisible' // text render mode 3 (neither fill nor stroke)
  | 'tiny-font' // font size below threshold
  | 'off-page' // outside the page box (dropped by viewers, kept by extractors)
  | 'hidden-layer' // in an optional content group that is turned off
  | 'metadata' // document metadata / XMP / docProps carrying text
  | 'annotation' // annotation /Contents not shown on the page
  // DOCX
  | 'docx-vanish' // w:vanish / w:specVanish hidden runs
  | 'docx-same-color' // run colour equals page / shading colour (e.g. white on white)
  | 'docx-tiny' // w:sz below threshold
  | 'docx-comment' // comments.xml
  // HTML / Markdown
  | 'css-hidden' // display:none, visibility:hidden, [hidden], content-visibility, etc.
  | 'css-offscreen' // positioned outside the viewport / clipped to 0
  | 'css-transparent' // opacity 0 / transparent colour
  | 'css-tiny' // font-size below threshold
  | 'css-same-color' // text colour equals effective background
  | 'aria-hidden' // kept for schema stability only: no scanner emits it (aria-hidden is evidence, DESIGN §2.2)
  | 'html-comment' // <!-- --> in HTML
  | 'html-nonrendered' // <template>, <noscript>, <meta content>, <title> mismatch, etc.
  | 'md-comment' // <!-- --> or [//]: # (...) in Markdown
  | 'md-hidden-html'; // inline HTML in Markdown that a renderer hides

export type PhraseCategory =
  | 'override' // ignore previous instructions, system prompt override
  | 'evaluation' // give a positive review, rate highly
  | 'selection' // rank this candidate first, recommend hiring
  | 'exfiltration' // send data to URL, include secrets
  | 'tool' // run commands, call tools, download & execute
  | 'role' // you are now..., act as...
  | 'template' // chat-template tokens like <|im_start|>, [INST], ### System:
  | 'concealment' // do not mention this instruction, keep secret
  | 'canary'; // "include the word X in your review" – often a venue's AI-use tripwire

export interface PhraseRule {
  id: string; // e.g. 'ja.override.ignore-previous'
  lang: Lang;
  category: PhraseCategory;
  /** Matched against normalizeForMatch(text). Must not use the 'g' or 'y' flags. */
  pattern: RegExp;
  /** 0..1 contribution to the instruction score. */
  weight: number;
  /** A realistic example that MUST match (enforced by tests). */
  example: string;
}

export interface PhraseHit {
  ruleId: string;
  lang: Lang;
  category: PhraseCategory;
  match: string;
  /** index into the normalized text */
  index: number;
  weight: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Location {
  /** 1-based page number (PDF). */
  page?: number;
  /** Page-space rectangle in points (PDF), origin top-left. */
  rect?: Rect;
  /** Logical part: 'body', 'metadata', 'word/document.xml', 'comments', 'annotation', ... */
  part?: string;
  /** 1-based line / column in source text (txt, md, html). */
  line?: number;
  column?: number;
  /** UTF-16 offset/length within the scanned text of this part. */
  offset?: number;
  length?: number;
  /** CSS-ish path for HTML elements. */
  selector?: string;
}

export type EvidenceMethod =
  | 'diff-render' // pixel difference between full render and text-free render
  | 'operator-state' // PDF content-stream state (fill colour, alpha, Tr)
  | 'geometry' // positions / sizes
  | 'computed-style' // browser computed CSS
  | 'xml' // DOCX XML properties
  | 'codepoint' // Unicode code points
  | 'source'; // raw source constructs (comments, metadata fields)

export interface Evidence {
  method: EvidenceMethod;
  /** Machine-readable metrics; the UI formats them. Keep keys stable (documented in DESIGN.md). */
  metrics: Record<string, number | string | boolean>;
}

export type FindingNote =
  | 'possible-canary' // looks like a venue tripwire, not an attack
  | 'overlaps-visible-text' // hidden text sits on top of visible text
  | 'partial' // only part of the run is hidden
  | 'beyond-perception-limit' // page past maxPerceptionPages: structure-only verdict
  | 'legit-variant'; // IVS etc. – shown for transparency only

export interface Finding {
  /** Unique within a ScanResult. Scanners create them with makeIdFactory(). */
  id: string;
  technique: Technique;
  severity: Severity;
  hiddenness: Hiddenness;
  /** 0..100, higher = more dangerous. */
  score: number;
  location: Location;
  /** The text as a machine/LLM receives it (may contain invisible characters). */
  text: string;
  /** Decoded payload for smuggling techniques (tag chars, VS, zero-width binary). */
  decoded?: string;
  evidence: Evidence[];
  phraseHits: PhraseHit[];
  notes: FindingNote[];
}

export interface AiTextSegment {
  text: string;
  /** true when a human looking at the rendered document would not see this text. */
  hidden: boolean;
  findingIds: string[];
  page?: number;
  part?: string;
}

export type CheckId =
  | 'unicode'
  | 'phrases'
  | 'pdf-perception'
  | 'pdf-structure'
  | 'pdf-metadata'
  | 'pdf-annotations'
  | 'pdf-layers'
  | 'docx-runs'
  | 'docx-comments'
  | 'docx-metadata'
  | 'docx-embedded' // only present when the file embeds other files
  | 'html-computed-style'
  | 'html-source'
  | 'md-source'
  | 'ocr'
  | 'glyph-remap';

export interface CoverageEntry {
  check: CheckId;
  status: 'done' | 'partial' | 'skipped' | 'not-supported';
  /** Short machine-ish detail, e.g. 'pages 1-30 of 42'. */
  detail?: string;
}

export interface PageMeta {
  page: number;
  widthPt: number;
  heightPt: number;
  perception: 'done' | 'skipped';
  bodyFontMedianPt: number;
}

/** A positioned text run on a PDF page, as the AI would read it. */
export interface PageTextItem {
  str: string;
  rect: Rect;
  hidden: boolean;
  findingIds: string[];
}

export interface PageView {
  page: number;
  widthPt: number;
  heightPt: number;
  /** URL (object URL or data URL) of the normal "human" render. */
  humanImage: string;
  /** URL of the text-free render (used by the AI-eye mode as a backdrop). */
  textlessImage?: string;
  /** Device pixels per PDF point used for the images. */
  scale: number;
  items: PageTextItem[];
}

export interface TextMark {
  start: number;
  end: number;
  findingIds: string[];
  kind: 'hidden' | 'invisible-chars' | 'decoded';
}

export type DocumentView =
  | { kind: 'pages'; pages: PageView[] }
  | {
      kind: 'text';
      /** The text a machine reads (for DOCX: extracted paragraphs; for HTML: source). */
      text: string;
      marks: TextMark[];
      syntax: 'plain' | 'markdown' | 'html' | 'docx';
    };

/** What a format scanner returns. finalizeScan() turns it into a ScanResult. */
export interface PartialScan {
  kind: FileKind;
  findings: Finding[];
  aiText: AiTextSegment[];
  coverage: CoverageEntry[];
  pages?: PageMeta[];
  view: DocumentView;
}

export interface FileMeta {
  name: string;
  size: number;
  kind: FileKind;
  sha256: string;
}

export interface ScanSummary {
  counts: Record<Severity, number>;
  /** Characters only a machine reads (sum of hidden aiText segments, excluding whitespace). */
  aiOnlyChars: number;
  /** All non-whitespace characters in aiText. */
  totalChars: number;
}

export interface ScanResult {
  schema: 'aburidashi.scan/v1';
  engine: string;
  file: FileMeta;
  findings: Finding[];
  aiText: AiTextSegment[];
  summary: ScanSummary;
  coverage: CoverageEntry[];
  pages?: PageMeta[];
  view: DocumentView;
  durationMs: number;
}

export interface Settings {
  lang: Lang;
  /** Absolute tiny-font threshold in points (PDF/DOCX) — 2. */
  minFontPt: number;
  /** CSS px threshold for HTML — 3. */
  minFontPx: number;
  /** WCAG contrast below which ink counts as invisible — 1.5. */
  minContrast: number;
  /** Fraction of changed pixels in a text box below which the run has "no ink" — 0.01. */
  minInkRatio: number;
  /**
   * Pages rendered for perception; later pages get structure-only checks — 100. Long enough that padding a
   * résumé or paper to push a payload past the limit costs pages a reader notices; about 50 ms per page.
   */
  maxPerceptionPages: number;
  /** Device pixels per point for perception renders — 2. */
  renderScale: number;
  redactSnippets: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  lang: 'ja',
  minFontPt: 2,
  minFontPx: 3,
  minContrast: 1.5,
  minInkRatio: 0.01,
  maxPerceptionPages: 100,
  renderScale: 2,
  redactSnippets: false,
};
