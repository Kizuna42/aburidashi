import { append } from '../append';
import { matchPhrases } from '../phrases';
import { rate } from '../severity';
import type { Finding, Location, Technique } from '../types';
import { scanUnicode } from '../unicode';
import type { PdfMetadataInput } from './types';

type Construct = 'info-dict' | 'xmp' | 'annotation' | 'outline' | 'attachment';

interface Field {
  construct: Construct;
  field: string;
  text: string;
  location: Location;
}

/** A field longer than this is reported even without instruction phrases. */
const LONG_FIELD = 200;
/** Info entries that pdf.js derives from the file structure, not from author-supplied strings. */
const STRUCTURAL_INFO_KEYS: ReadonlySet<string> = new Set([
  'PDFFormatVersion',
  'Language',
  'EncryptFilterName',
  'IsLinearized',
  'IsAcroFormPresent',
  'IsXFAPresent',
  'IsCollectionPresent',
  'IsSignaturesPresent',
  'CreationDate',
  'ModDate',
  'Trapped',
]);
/** Base64-like blobs (XMP thumbnails) are long but carry no readable text. */
const BINARY_BLOB = /^[A-Za-z0-9+/=\r\n]+$/;
/** RDF/XMP container elements: a text node is attributed to the nearest property element above them. */
const RDF_CONTAINERS: ReadonlySet<string> = new Set([
  'rdf:li',
  'rdf:Alt',
  'rdf:Seq',
  'rdf:Bag',
  'rdf:Description',
  'rdf:RDF',
  'x:xmpmeta',
  'x:xapmeta',
]);
const XML_TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
const XML_ATTR = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const XML_ENTITY = /&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

function decodeEntities(s: string): string {
  return s.replace(XML_ENTITY, (whole, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith('#')) {
      const cp = lower.startsWith('#x')
        ? Number.parseInt(lower.slice(2), 16)
        : Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : whole;
    }
    return NAMED_ENTITIES[lower] ?? whole;
  });
}

function isIgnoredAttribute(name: string): boolean {
  return (
    name === 'xmlns' ||
    name.startsWith('xmlns:') ||
    name.startsWith('xml:') ||
    name === 'rdf:about' ||
    name === 'rdf:parseType' ||
    name === 'rdf:resource' ||
    name === 'x:xmptk'
  );
}

/** Text nodes and attribute values of an XMP packet, each with the property name it belongs to. */
function xmpFields(xmp: string): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const stack: string[] = [];
  const owner = (): string => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const name = stack[i];
      if (name && !RDF_CONTAINERS.has(name)) return name;
    }
    return stack[stack.length - 1] ?? 'xmp';
  };
  for (const m of xmp.matchAll(XML_TOKEN)) {
    const [, cdata, closing, name, attrs, selfClosing, text] = m;
    if (name) {
      if (closing) {
        const at = stack.lastIndexOf(name);
        if (at >= 0) stack.length = at;
        continue;
      }
      for (const a of (attrs ?? '').matchAll(XML_ATTR)) {
        const attr = a[1] ?? '';
        if (isIgnoredAttribute(attr)) continue;
        const value = decodeEntities(a[2] ?? a[3] ?? '').trim();
        if (value) out.push({ field: attr, text: value });
      }
      if (!selfClosing) stack.push(name);
      continue;
    }
    const value = (cdata ?? (text !== undefined ? decodeEntities(text) : '')).trim();
    if (value) out.push({ field: owner(), text: value });
  }
  return out;
}

function stringValue(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof (v as { name?: unknown }).name === 'string') {
    return (v as { name: string }).name;
  }
  return null;
}

function collectFields(input: PdfMetadataInput): Field[] {
  const fields: Field[] = [];
  const meta: Location = { part: 'metadata' };
  for (const [key, value] of Object.entries(input.info)) {
    if (STRUCTURAL_INFO_KEYS.has(key)) continue;
    if (key === 'Custom' && value && typeof value === 'object') {
      // pdf.js hands non-standard Info keys over as a Map (docInfo.Custom = new Map()); plain objects are
      // accepted too (JSON round trips, tests).
      const entries: Iterable<[unknown, unknown]> =
        value instanceof Map ? value.entries() : Object.entries(value);
      for (const [ck, cv] of entries) {
        const text = stringValue(cv);
        if (text)
          fields.push({ construct: 'info-dict', field: `Custom.${ck}`, text, location: meta });
      }
      continue;
    }
    const text = stringValue(value);
    if (text) fields.push({ construct: 'info-dict', field: key, text, location: meta });
  }
  if (input.xmp) {
    for (const f of xmpFields(input.xmp)) fields.push({ construct: 'xmp', ...f, location: meta });
  }
  for (const title of input.outline ?? []) {
    fields.push({ construct: 'outline', field: 'Title', text: title, location: meta });
  }
  for (const att of input.attachments ?? []) {
    const name = att.name ?? '';
    if (att.description) {
      fields.push({
        construct: 'attachment',
        field: `${name}#Desc`,
        text: att.description,
        location: meta,
      });
    }
    if (att.text)
      fields.push({ construct: 'attachment', field: name, text: att.text, location: meta });
  }
  for (const a of input.annotations) {
    const location: Location = { page: a.page, part: 'annotation' };
    if (a.rect) location.rect = a.rect;
    fields.push({ construct: 'annotation', field: a.subtype, text: a.contents, location });
  }
  return fields;
}

/**
 * Text that a PDF carries outside the visible page: info dictionary (Title, Subject, Keywords, Author, Creator,
 * Producer, custom keys — pdf.js passes those as a Map), XMP packet text nodes, outline (bookmark) titles,
 * embedded-file names, descriptions and text bodies, and annotation /Contents. Each non-empty field becomes a finding
 * ('metadata' or 'annotation', hiddenness 'possible') ONLY when it has phrase hits or invisible characters, or is
 * longer than 200 characters; ordinary titles/authors are not findings.
 *
 * The same text repeated in the info dictionary and XMP is reported once. Invisible-character runs inside a
 * reported field are also returned as their own findings (scanUnicode), so smuggled payloads get decoded.
 */
export function scanPdfMetadata(input: PdfMetadataInput, idFactory: () => string): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const f of collectFields(input)) {
    const text = f.text.trim();
    if (!text) continue;
    const key = `${f.construct === 'annotation' ? `a${f.location.page}` : 'm'}|${text.replace(/\s+/gu, ' ')}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const phraseHits = matchPhrases(text);
    const invisible = scanUnicode(text, {
      idFactory,
      part: f.location.part ?? 'metadata',
      ...(f.location.page !== undefined ? { page: f.location.page } : {}),
      ...(f.location.rect ? { rect: f.location.rect } : {}),
    }).filter((u) => u.technique !== 'ivs-legit');
    const long = text.length > LONG_FIELD && !BINARY_BLOB.test(text);
    if (phraseHits.length === 0 && invisible.length === 0 && !long) continue;

    const technique: Technique = f.construct === 'annotation' ? 'annotation' : 'metadata';
    const rating = rate({
      technique,
      hiddenness: 'possible',
      phraseHits,
      textLength: text.replace(/\s+/gu, '').length,
    });
    findings.push({
      id: idFactory(),
      technique,
      severity: rating.severity,
      hiddenness: 'possible',
      score: rating.score,
      location: f.location,
      text,
      evidence: [{ method: 'source', metrics: { construct: f.construct, field: f.field } }],
      phraseHits,
      notes: rating.notes,
    });
    append(findings, invisible);
  }
  return findings;
}
