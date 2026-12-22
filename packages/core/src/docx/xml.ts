import { DOMParser, type Document, type Element, type Node } from '@xmldom/xmldom';

export type { Document, Element };

/** Namespace families: transitional and strict (ISO 29500) URIs are treated alike. */
const NAMESPACES = {
  w: [
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
  ],
  w14: ['http://schemas.microsoft.com/office/word/2010/wordml'],
  a: [
    'http://schemas.openxmlformats.org/drawingml/2006/main',
    'http://purl.oclc.org/ooxml/drawingml/main',
  ],
  wp: [
    'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing',
  ],
  wps: ['http://schemas.microsoft.com/office/word/2010/wordprocessingShape'],
  v: ['urn:schemas-microsoft-com:vml'],
  w16se: ['http://schemas.microsoft.com/office/word/2015/wordml/symex'],
  mc: ['http://schemas.openxmlformats.org/markup-compatibility/2006'],
  m: [
    'http://schemas.openxmlformats.org/officeDocument/2006/math',
    'http://purl.oclc.org/ooxml/officeDocument/math',
  ],
  rel: ['http://schemas.openxmlformats.org/package/2006/relationships'],
  cp: ['http://schemas.openxmlformats.org/package/2006/metadata/core-properties'],
  dc: ['http://purl.org/dc/elements/1.1/'],
  dcterms: ['http://purl.org/dc/terms/'],
  ep: [
    'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties',
    'http://purl.oclc.org/ooxml/officeDocument/extendedProperties',
  ],
  cust: [
    'http://schemas.openxmlformats.org/officeDocument/2006/custom-properties',
    'http://purl.oclc.org/ooxml/officeDocument/customProperties',
  ],
} as const;

export type Ns = keyof typeof NAMESPACES;

const ELEMENT_NODE = 1;

export function inNs(node: Node, ns: Ns): boolean {
  const uri = node.namespaceURI;
  return uri !== null && (NAMESPACES[ns] as readonly string[]).includes(uri);
}

export function isEl(node: Node | null | undefined, ns: Ns, local: string): boolean {
  return !!node && node.nodeType === ELEMENT_NODE && node.localName === local && inNs(node, ns);
}

export function elements(parent: Node): Element[] {
  const out: Element[] = [];
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === ELEMENT_NODE) out.push(c as Element);
  }
  return out;
}

export function child(parent: Node | undefined, ns: Ns, local: string): Element | undefined {
  if (!parent) return undefined;
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    if (isEl(c, ns, local)) return c as Element;
  }
  return undefined;
}

export function childrenNamed(parent: Node, ns: Ns, local: string): Element[] {
  return elements(parent).filter((e) => isEl(e, ns, local));
}

/** Attribute in a namespace family (e.g. w:val), or a plain attribute when ns is null. */
export function attr(el: Element | undefined, ns: Ns | null, local: string): string | undefined {
  if (!el) return undefined;
  if (ns === null) {
    const a = el.getAttributeNode(local);
    return a ? a.value : undefined;
  }
  for (const uri of NAMESPACES[ns]) {
    const a = el.getAttributeNodeNS(uri, local);
    if (a) return a.value;
  }
  return undefined;
}

/** ST_OnOff attribute value. */
export function isOn(v: string | undefined): boolean {
  return v !== undefined && ['1', 'true', 'on'].includes(v.trim().toLowerCase());
}

/** ST_OnOff: a present element without w:val is on. */
export function onOff(el: Element | undefined): boolean | undefined {
  if (!el) return undefined;
  const v = attr(el, 'w', 'val');
  if (v === undefined) return true;
  return !['false', '0', 'off'].includes(v.trim().toLowerCase());
}

export function intAttr(el: Element | undefined, ns: Ns | null, local: string): number | undefined {
  const v = attr(el, ns, local);
  if (v === undefined || !/^\s*-?\d+(\.\d+)?\s*$/.test(v)) return undefined;
  return Math.round(Number(v));
}

/** XML bytes → string, honouring a UTF-16 BOM (Office writes UTF-8, but OPC allows both). */
export function decodeXml(bytes: Uint8Array): string {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  const text = new TextDecoder(encoding).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parses an XML part. Only CR/CRLF are normalised (XML 1.0), so characters such as U+2028 survive for the
 * Unicode scanner. Recoverable errors are tolerated; fatal ones throw with the part name.
 */
export function parseXml(source: string, part: string): Document {
  const parser = new DOMParser({
    onError: () => {},
    normalizeLineEndings: (s: string) => s.replace(/\r\n?/g, '\n'),
  });
  let doc: Document;
  try {
    doc = parser.parseFromString(source, 'text/xml');
  } catch (e) {
    throw new Error(
      `${part} is not well-formed XML (${e instanceof Error ? e.message : String(e)})`,
    );
  }
  if (!doc.documentElement) throw new Error(`${part} has no root element`);
  return doc;
}
