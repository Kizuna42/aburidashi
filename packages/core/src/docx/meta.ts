import { attr, childrenNamed, type Document, type Element, elements, inNs } from './xml';

/** One text-bearing document property. */
export interface MetaField {
  /** Package part, e.g. 'docProps/core.xml'. */
  part: string;
  /** Qualified field name, e.g. 'dc:description', 'app:Company', 'custom:Reviewer'. */
  field: string;
  value: string;
}

/** Dates, counters and revision numbers carry no prose. */
const CORE_SKIP = new Set(['revision', 'lastPrinted']);
const STRING_VARIANTS = new Set(['lpwstr', 'lpstr', 'bstr']);

function prefixOf(el: Element): string {
  for (const p of ['cp', 'dc', 'dcterms'] as const) if (inNs(el, p)) return p;
  return el.prefix ?? '';
}

/** docProps/core.xml: Dublin Core + OPC core properties (title, subject, description, keywords…). */
export function coreFields(doc: Document | null, part: string): MetaField[] {
  const root = doc?.documentElement;
  if (!root) return [];
  return elements(root)
    .filter((el) => !inNs(el, 'dcterms') && !CORE_SKIP.has(el.localName ?? ''))
    .map((el) => ({ part, field: `${prefixOf(el)}:${el.localName}`, value: el.textContent ?? '' }))
    .filter((f) => f.value.length > 0);
}

function isProse(value: string): boolean {
  return value.length > 0 && !/^\s*(true|false|[-+]?[\d.]+)\s*$/i.test(value);
}

/** docProps/app.xml: Company, Manager, Template, HyperlinkBase, TitlesOfParts entries… */
export function appFields(doc: Document | null, part: string): MetaField[] {
  const root = doc?.documentElement;
  if (!root) return [];
  const out: MetaField[] = [];
  for (const el of elements(root)) {
    if (!inNs(el, 'ep')) continue;
    const field = `app:${el.localName}`;
    const leaves = elements(el).length === 0 ? [el] : stringLeaves(el);
    for (const leaf of leaves) {
      const value = leaf.textContent ?? '';
      if (isProse(value)) out.push({ part, field, value });
    }
  }
  return out;
}

function stringLeaves(el: Element): Element[] {
  return elements(el).flatMap((c) =>
    STRING_VARIANTS.has(c.localName ?? '') ? [c] : stringLeaves(c),
  );
}

/** docProps/custom.xml: string-valued custom properties. */
export function customFields(doc: Document | null, part: string): MetaField[] {
  const root = doc?.documentElement;
  if (!root) return [];
  const out: MetaField[] = [];
  for (const prop of childrenNamed(root, 'cust', 'property')) {
    const name = attr(prop, null, 'name') ?? '';
    for (const leaf of stringLeaves(prop)) {
      const value = leaf.textContent ?? '';
      if (value.length > 0) out.push({ part, field: `custom:${name}`, value });
    }
  }
  return out;
}
