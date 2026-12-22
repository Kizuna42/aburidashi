/**
 * Redaction of the exported report. Finding text keeps a short start so that a reader can recognise it. Names
 * that a document chooses itself (an author, a style, an attachment) are masked whole: most of them are short,
 * so a kept start would be the whole name.
 */
import type { Evidence } from './types';

const REDACT_KEEP = 12;
const REDACTION_MARK = '█';

/** Keeps the first `keep` code points and masks every later one, so the length in code points is unchanged. */
function mask(text: string, keep: number): string {
  let out = '';
  let i = 0;
  for (const ch of text) out += i++ < keep ? ch : REDACTION_MARK;
  return out;
}

export function redactText(text: string): string {
  return mask(text, REDACT_KEEP);
}

/** Metrics whose strings the engine writes itself: its own names, '#rrggbb' colours and code point labels. */
const ENGINE_KEYS: ReadonlySet<string> = new Set([
  'element',
  'construct',
  'property',
  'fill',
  'bgColor',
  'blendMode',
  'codepoints',
]);

/** 'source' field names that a format or the engine defines. Any other name may be the document's own. */
const FIXED_FIELDS: ReadonlySet<string> = new Set(
  [
    // PDF information dictionary and outline
    'Title Author Subject Keywords Creator Producer',
    // XMP and OPC core properties
    'dc:title dc:creator dc:subject dc:description dc:language dc:identifier dc:rights',
    'cp:keywords cp:category cp:lastModifiedBy cp:contentStatus cp:contentType cp:version',
    'pdf:Keywords pdf:Producer xmp:CreatorTool xmpRights:UsageTerms',
    // Word extended properties
    'app:Template app:Manager app:Company app:Application app:AppVersion app:HyperlinkBase',
    'app:PresentationFormat app:TitlesOfParts app:HeadingPairs app:HLinks',
    // HTML and Markdown
    'title description keywords author og:title og:description twitter:title twitter:description',
    'alt aria-label aria-description aria-roledescription aria-placeholder aria-valuetext placeholder',
    'label summary content value srcdoc front-matter fence-info ref-label',
    'audio canvas iframe object video',
  ].flatMap((names) => names.split(' ')),
);
/** Annotation fields: a subtype of the PDF specification, with the key the text came from. */
const ANNOTATION_FIELD =
  /^(?:Annotation|Text|Link|FreeText|Line|Square|Circle|Polygon|PolyLine|Highlight|Underline|Squiggly|StrikeOut|Stamp|Caret|Ink|Popup|FileAttachment|Widget|Redact)(?: \/(?:T|RC|TU|V|DV|AP))?$/;

const HEX_COLOR = /#[0-9a-f]{3,8}\b/gi;
/** The words of a measured value: 'true', 'noFill', '9525x0', 'rgb(255, 255, 255)', '0.5px', 'rect(0 0 0 0)'. */
const VALUE_WORDS: ReadonlySet<string> = new Set(
  (
    'true text nofill x none hidden collapse zero area image gradient rgb rgba white black transparent ' +
    'px pt em rem vw vh rect inset circle scale scalex scaley translate translatex translatey matrix ' +
    'hsl hsla hwb lab lch oklab oklch color srgb deg'
  ).split(' '),
);

function isMeasurement(value: string): boolean {
  if (!/^[\x20-\x7e]*$/.test(value)) return false;
  const words = value.replace(HEX_COLOR, '').match(/[a-z]+/gi) ?? [];
  return words.every((w) => VALUE_WORDS.has(w.toLowerCase()));
}

/** Whether a string metric cannot carry a name from the document. Unknown keys count as names. */
function isEngineValue(key: string, value: string, metrics: Evidence['metrics']): boolean {
  if (ENGINE_KEYS.has(key)) return true;
  if (key === 'style') return value === 'docDefaults';
  if (key === 'field') {
    return metrics.construct === 'annotation'
      ? ANNOTATION_FIELD.test(value)
      : FIXED_FIELDS.has(value);
  }
  if (key !== 'value') return false;
  // The author of a comment, and a selector made of the page's own ids.
  if (metrics.element === 'w:comment' || metrics.property === 'covered-by') return false;
  return isMeasurement(value);
}

/** Masks every string in the evidence that may be a name from the document; measurements stay. */
export function redactEvidence(e: Evidence): Evidence {
  const metrics: Evidence['metrics'] = {};
  for (const [key, value] of Object.entries(e.metrics)) {
    const keep = typeof value !== 'string' || isEngineValue(key, value, e.metrics);
    metrics[key] = keep ? value : mask(value, 0);
  }
  return { method: e.method, metrics };
}

/** Coverage details of a DOCX that end with a list of part names, which the package chooses. */
const PART_LIST =
  /^(\d+ embedded parts not scanned: |\d+ paragraphs in \d+ parts; unreadable: )(.+)$/su;

export function redactCoverageDetail(detail: string): string {
  const m = PART_LIST.exec(detail);
  return m ? `${m[1]}${mask(m[2] ?? '', 0)}` : detail;
}
