import type {
  CheckId,
  CoverageEntry,
  FileKind,
  FindingNote,
  Hiddenness,
  Lang,
  PhraseCategory,
  Severity,
  Technique,
} from '@aburidashi/core';
import type { ScanProgress } from '../engine';

/** Paragraph text may use **strong** and `code` (rendered by ui/components/Rich). */
export type Rich = string;

export interface ProseSection {
  id: string;
  title: string;
  body: Rich[];
  list?: Rich[];
}

export type FormatColumn = 'pdf' | 'docx' | 'html' | 'md' | 'txt';
/** yes = checked, part = partly, no = not checked, na = does not apply to the format. */
export type CoverageMark = 'yes' | 'part' | 'no' | 'na';

export interface CoverageRow {
  label: string;
  detail: Rich;
  marks: Record<FormatColumn, CoverageMark>;
}

export interface Dict {
  lang: Lang;
  locale: string;
  meta: {
    appName: string;
    titleHome: string;
    titleAbout: string;
    titleCoverage: string;
    titleNotFound: string;
    titleResult: (fileName: string) => string;
  };
  nav: {
    primary: string;
    home: string;
    about: string;
    coverage: string;
    skip: string;
    language: string;
  };
  brand: { kana: string; tagline: string; homeLabel: string };
  network: {
    badge: string;
    badgeLabel: (external: number) => string;
    title: string;
    external: string;
    sameOrigin: string;
    requests: (n: number) => string;
    explain: Rich;
    sameOriginNote: string;
    externalUrls: string;
    unavailable: string;
    close: string;
  };
  hero: {
    kicker: string;
    titleLead: string;
    titleReveal: string;
    titleTail: string;
    lead: Rich;
    paperTitle: string;
    paperMeta: string;
    paperSection: string;
    paperHidden: string;
    paperTag: string;
    paperCaption: string;
  };
  drop: {
    title: string;
    titleActive: string;
    choose: string;
    hint: string;
    formats: string;
    limit: string;
    paste: string;
    pastedName: string;
    tooLarge: (name: string, size: string) => string;
    unsupported: (name: string) => string;
    empty: string;
  };
  samples: {
    title: string;
    lead: string;
    open: string;
    loading: string;
    failed: string;
    clean: string;
    trap: string;
  };
  privacy: { items: { title: string; body: string }[]; liveLabel: (n: number) => string };
  how: {
    title: string;
    lead: Rich;
    steps: { title: string; body: Rich }[];
    labels: { a: string; b: string; diff: string; ink0: string };
    more: string;
  };
  result: {
    heading: string;
    newScan: string;
    files: string;
    addMore: string;
    remove: (name: string) => string;
    cancel: string;
    retry: string;
    queued: string;
    scanningOf: (name: string) => string;
    errorTitle: string;
    /** Short status in the file list. */
    errorShort: string;
    /** Collapsed raw parser message under a scan error. */
    technicalDetail: string;
    selectFile: string;
    findingsCount: (n: number) => string;
  };
  progress: Record<ScanProgress['stage'], string> & {
    pageOf: (page: number, pages: number) => string;
  };
  errors: {
    tooLarge: string;
    unsupported: string;
    encrypted: string;
    read: string;
    parseFailed: string;
    aborted: string;
    generic: string;
    sample: string;
  };
  xray: {
    title: string;
    modeLabel: string;
    modes: Record<'human' | 'ai' | 'reveal', { label: string; hint: string }>;
    zoomLabel: string;
    zoomFit: string;
    zoom100: string;
    zoom150: string;
    pageNav: string;
    prev: string;
    next: string;
    pageOf: (page: number, pages: number) => string;
    pageLabel: (page: number) => string;
    imageHuman: (page: number) => string;
    imageTextless: (page: number) => string;
    replay: string;
    offPage: string;
    boxLabel: (severity: string, technique: string, text: string) => string;
    pageFindings: (n: number) => string;
    noPages: string;
    sourceLabel: string;
    lineLabel: (n: number) => string;
    invisibleChip: (count: number, first: string) => string;
    decodedPrefix: string;
    truncatedLines: (shown: number, total: number) => string;
    showAllLines: string;
    beyondLimit: string;
    marksAt: (n: number, line: number) => string;
    jumpFirst: string;
  };
  summary: {
    title: string;
    aiOnly: string;
    unitChars: string;
    ofTotal: (total: string, pct: string) => string;
    verdictCritical: string;
    verdictFound: string;
    verdictNone: string;
    /** No findings, but some check ran on only part of the file: not the green "none". */
    verdictLimited: string;
    /** The differential render covered pages 1..checked of total (checked 0: none of them). */
    gapPages: (checked: number, total: number) => string;
    /** Any other partial or skipped check, e.g. "HTML computed style: Partial". */
    gapOther: (check: string, status: string) => string;
    /** Next step under the verdict when something critical was found. */
    nextCritical: string;
    /** Next step under the verdict when high or medium findings were found. */
    nextFound: string;
    /** Under the big number when every finding is info. */
    infoOnly: string;
    notSafe: Rich;
    severityCounts: string;
    meta: string;
    kind: string;
    size: string;
    pages: string;
    duration: string;
    sha: string;
    coverage: string;
    announce: (file: string, counts: string, chars: string) => string;
    countsPhrase: (parts: string[]) => string;
    countItem: (label: string, n: number) => string;
    noFindingsPhrase: string;
    /** File list and announcement: no warnings, but part of the file was only partly checked. */
    partialPhrase: string;
  };
  findings: {
    title: string;
    empty: string;
    showInfo: (n: number) => string;
    hideInfo: string;
    /** Next to the info toggle: what info findings are. */
    infoHint: string;
    /** Shown when every finding is info, so the collapsed list does not look empty. */
    onlyInfo: string;
    aiReads: string;
    decoded: string;
    evidence: string;
    phrases: string;
    location: string;
    more: string;
    less: string;
    select: string;
    score: (n: number) => string;
    /** A long group shows its first findings; this button shows the rest. */
    showRemaining: (n: number) => string;
  };
  aiEye: {
    title: string;
    lead: string;
    hiddenTag: string;
    counts: (hidden: string, total: string) => string;
    expand: string;
    collapse: string;
    copy: string;
    copied: string;
    pageSep: (page: number) => string;
    empty: string;
  };
  exportMenu: {
    button: string;
    json: string;
    jsonHint: string;
    markdown: string;
    markdownHint: string;
    redact: string;
    redactHint: string;
    failed: string;
  };
  severity: Record<Severity, string>;
  severityHint: Record<Severity, string>;
  hiddenness: Record<Hiddenness, string>;
  technique: Record<Technique, { label: string; explain: string }>;
  techniqueGroups: { id: string; title: string; items: Technique[] }[];
  notes: Record<FindingNote, string>;
  phrase: Record<PhraseCategory, string>;
  check: Record<CheckId, string>;
  coverageStatus: Record<CoverageEntry['status'], string>;
  kind: Record<FileKind, string>;
  evidence: {
    ink: (pct: string) => string;
    contrast: (ratio: string) => string;
    background: (hex: string) => string;
    fill: (hex: string) => string;
    alpha: (a: string) => string;
    renderMode: (mode: string, invisible: boolean) => string;
    fontSize: (pt: string) => string;
    fontVsBody: (pt: string, body: string) => string;
    position: (x: string, y: string) => string;
    pageSize: (w: string, h: string) => string;
    codepoints: (list: string, count: string) => string;
    /** Labels of evidence.metrics.construct ('source' evidence). Unknown constructs fall back to `unknownConstruct`. */
    construct: Record<string, string>;
    unknownConstruct: string;
    /** A metadata field name (PDF info key, XMP property, Word property). */
    field: (name: string) => string;
    /** An attribute name (HTML 'attribute', Markdown 'md-attribute' raw HTML attributes). */
    attribute: (name: string) => string;
    /** The container of HTML fallback content: canvas, video, audio, iframe, object … */
    fallback: (tag: string) => string;
    /** Named Markdown values ('md-attribute' fields other than raw attributes). */
    mdField: Record<string, string>;
    /** An embedded file's name (PDF 'attachment'). */
    attachment: (name: string) => string;
    /** HTML 'covered': the element painted over the text, and its background colour. */
    coveredBy: (selector: string) => string;
    coverColor: (hex: string) => string;
  };
  location: {
    page: (n: number) => string;
    line: (line: number, column?: number) => string;
    /** Logical parts and DOCX package parts (exact paths, or the keys header, footer, footnotes, endnotes, settings, docprops, customxml). */
    part: Record<string, string>;
  };
  /** Engine coverage details ('pages 1-100 of 131', '3 comments' …) in words. */
  coverageDetail: {
    pages: (checked: number, total: number) => string;
    comments: (n: number) => string;
    fields: (n: number) => string;
    paragraphs: (paragraphs: number, parts: number) => string;
    layers: (hidden: number, total: number) => string;
  };
  about: {
    title: string;
    toc: string;
    lens: string;
    lead: Rich;
    diagramCaption: string;
    sections: ProseSection[];
    severityTitle: string;
    severityLead: Rich;
    severityRows: string[];
    severityCols: string[];
    severityCells: string[][];
  };
  coverage: {
    title: string;
    lead: Rich;
    formatsTitle: string;
    checkColumn: string;
    formats: Record<FormatColumn, string>;
    marks: Record<CoverageMark, string>;
    rows: CoverageRow[];
    techniquesTitle: string;
    techniquesLead: string;
    thresholdsTitle: string;
    thresholdsLead: Rich;
    thresholdName: string;
    thresholdValue: string;
    thresholds: {
      key:
        | 'minInkRatio'
        | 'minContrast'
        | 'minFontPt'
        | 'minFontPx'
        | 'maxPerceptionPages'
        | 'renderScale';
      label: string;
      detail: string;
      format: (value: number) => string;
    }[];
    limitsTitle: string;
    limits: Rich[];
  };
  notFound: { title: string; body: string; back: string };
  footer: {
    license: string;
    source: string;
    privacy: string;
    engine: (v: string) => string;
  };
}
