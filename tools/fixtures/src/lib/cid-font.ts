import fontkit, { type Font } from '@pdf-lib/fontkit';
import { type PDFDocument, PDFHexString, type PDFRef, PDFString } from 'pdf-lib';
import subsetFont from 'subset-font';
import { isDefaultIgnorable, isVariationSelector } from './unicode.ts';

/** A font the sheet can draw with: pdf-lib standard fonts and {@link CidFont} both fit. */
export interface TextFont {
  readonly ref: PDFRef;
  /** Two-byte codes: word spacing (Tw) does not apply, so justification uses character spacing. */
  readonly multiByte: boolean;
  /** Byte string for the Tj operator. */
  encode(text: string): PDFHexString;
  widthOf(text: string, size: number): number;
  /** Glyphs the string draws; character spacing (Tc) is added after each of them. */
  glyphCount(text: string): number;
}

interface Unit {
  gid: number;
  /** What extractors should read for this glyph. */
  unicode: string;
  /** Advance in 1/1000 em. */
  width: number;
}

const HAN = /\p{Script=Han}/u;
const FIRST_EXTRA_CID = 0xc000;
/**
 * Advance (1/1000 em) of the blank glyph drawn for default-ignorable characters. Not zero: extractors such as
 * poppler drop identical characters stacked at one position (fake-bold removal), which would eat repeated tag
 * characters. Invisible runs therefore sit at the end of a line, where the blank advance shows nothing.
 */
const INVISIBLE_ADVANCE = 120;

/**
 * A TrueType CID font (Identity-H) written by hand instead of pdf-lib's embedder, for two reasons:
 * - Japanese: pdf-lib's own subsetting corrupts CJK glyphs, so the font is subset with harfbuzz (subset-font)
 *   and embedded whole;
 * - fidelity: the ToUnicode CMap is built from the strings actually drawn. Ideographic variation sequences
 *   (葛 + U+E0100) and default-ignorable characters (tag characters, zero-width, bidi controls) survive text
 *   extraction exactly as written; the latter are drawn as blank glyphs (see INVISIBLE_ADVANCE).
 *
 * CIDs are the glyph ids of the full font, so text can be encoded before the subset exists; CIDToGIDMap maps
 * them to the subset's glyph ids when the document is finalized. Extra CIDs (from 0xC000) carry a second
 * Unicode value for a glyph that is already mapped, and every invisible character.
 */
export class CidFont implements TextFont {
  readonly ref: PDFRef;
  readonly multiByte = true;
  private readonly font: Font;
  private readonly scale: number;
  private readonly cidOf = new Map<string, number>();
  private readonly units = new Map<number, Unit>();
  /** One string per full-font glyph id that reaches it, used to find the glyph again in the subset. */
  private readonly probe = new Map<number, string>();
  private readonly doc: PDFDocument;
  private readonly bytes: Uint8Array;
  private readonly psName: string;
  private nextExtra = FIRST_EXTRA_CID;
  private finalized = false;

  constructor(doc: PDFDocument, bytes: Uint8Array, psName: string) {
    this.doc = doc;
    this.bytes = bytes;
    this.psName = psName;
    this.ref = doc.context.nextRef();
    this.font = fontkit.create(bytes);
    this.scale = 1000 / this.font.unitsPerEm;
    if (this.font.numGlyphs >= FIRST_EXTRA_CID)
      throw new Error('font has too many glyphs for this CID layout');
  }

  encode(text: string): PDFHexString {
    if (this.finalized) throw new Error(`${this.psName}: encode() after finalize()`);
    let hex = '';
    for (const unit of this.split(text)) hex += this.cid(unit).toString(16).padStart(4, '0');
    return PDFHexString.of(hex);
  }

  widthOf(text: string, size: number): number {
    let w = 0;
    for (const unit of this.split(text)) w += unit.width;
    return (w * size) / 1000;
  }

  glyphCount(text: string): number {
    let n = 0;
    for (const _ of this.split(text)) n++;
    return n;
  }

  /** Subsets the font to the glyphs drawn and writes the font objects. Call once, after all drawing. */
  async finalize(): Promise<void> {
    if (this.finalized) throw new Error(`${this.psName}: finalize() twice`);
    this.finalized = true;
    const keep = new Set<string>([' ']);
    for (const s of this.probe.values()) for (const ch of s) keep.add(ch);
    const text = [...keep].sort().join('');
    const subsetBytes = new Uint8Array(
      await subsetFont(Buffer.from(this.bytes), text, { targetFormat: 'truetype' }),
    );
    const sub = fontkit.create(subsetBytes);
    const subGid = new Map<number, number>();
    for (const [gid, s] of this.probe) {
      const g = sub.glyphsForString(s);
      const id = g.length === 1 ? g[0]?.id : undefined;
      if (id === undefined || (id === 0 && s !== ' '))
        throw new Error(`${this.psName}: lost glyph for ${s}`);
      subGid.set(gid, id);
    }

    const ctx = this.doc.context;
    const cids = [...this.units.keys()].sort((a, b) => a - b);
    const maxCid = cids[cids.length - 1] ?? 0;
    const map = new Uint8Array((maxCid + 1) * 2);
    for (const cid of cids) {
      const unit = this.units.get(cid);
      const g = unit ? (subGid.get(unit.gid) ?? 0) : 0;
      map[cid * 2] = g >> 8;
      map[cid * 2 + 1] = g & 0xff;
    }
    const baseFont = `${subsetTag(text)}+${this.psName}`;
    const s = this.scale;
    const f = this.font;
    const descriptor = ctx.obj({
      Type: 'FontDescriptor',
      FontName: baseFont,
      Flags: 4,
      FontBBox: [f.bbox.minX * s, f.bbox.minY * s, f.bbox.maxX * s, f.bbox.maxY * s].map(
        Math.round,
      ),
      ItalicAngle: 0,
      Ascent: Math.round(f.ascent * s),
      Descent: Math.round(f.descent * s),
      CapHeight: Math.round(f.capHeight * s),
      StemV: 80,
      FontFile2: ctx.register(ctx.flateStream(subsetBytes, { Length1: subsetBytes.length })),
    });
    const cidFont = ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: baseFont,
      CIDSystemInfo: {
        Registry: PDFString.of('Adobe'),
        Ordering: PDFString.of('Identity'),
        Supplement: 0,
      },
      FontDescriptor: ctx.register(descriptor),
      DW: 1000,
      W: widthsArray(cids.map((cid) => [cid, this.units.get(cid)?.width ?? 1000])),
      CIDToGIDMap: ctx.register(ctx.flateStream(map)),
    });
    const type0 = ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: baseFont,
      Encoding: 'Identity-H',
      DescendantFonts: [ctx.register(cidFont)],
      ToUnicode: ctx.register(
        ctx.flateStream(
          toUnicodeCMap(cids.map((cid) => [cid, this.units.get(cid)?.unicode ?? ''])),
        ),
      ),
    });
    ctx.assign(this.ref, type0);
  }

  private cid(unit: Unit): number {
    const key = `${unit.gid}|${unit.width}|${unit.unicode}`;
    const known = this.cidOf.get(key);
    if (known !== undefined) return known;
    const natural = Math.round(this.font.getGlyph(unit.gid).advanceWidth * this.scale);
    const cid = !this.units.has(unit.gid) && unit.width === natural ? unit.gid : this.nextExtra++;
    if (cid > 0xffff) throw new Error(`${this.psName}: out of CIDs`);
    this.cidOf.set(key, cid);
    this.units.set(cid, unit);
    return cid;
  }

  private *split(text: string): Generator<Unit> {
    const cps = [...text];
    for (let i = 0; i < cps.length; i++) {
      const ch = cps[i] ?? '';
      const cp = ch.codePointAt(0) ?? 0;
      const next = cps[i + 1];
      const nextCp = next?.codePointAt(0) ?? 0;
      if (next && isVariationSelector(nextCp) && HAN.test(ch)) {
        const glyphs = this.font.glyphsForString(ch + next);
        const g = glyphs[0];
        if (glyphs.length === 1 && g && g.id !== 0) {
          i++;
          yield this.unit(g.id, ch + next);
          continue;
        }
      }
      if (isDefaultIgnorable(cp)) {
        yield { gid: this.blankGid(), unicode: ch, width: INVISIBLE_ADVANCE };
        continue;
      }
      const g = this.font.glyphForCodePoint(cp);
      if (g.id === 0)
        throw new Error(`${this.psName}: no glyph for U+${cp.toString(16).toUpperCase()}`);
      yield this.unit(g.id, ch);
    }
  }

  private unit(gid: number, unicode: string): Unit {
    if (!this.probe.has(gid)) this.probe.set(gid, unicode);
    return { gid, unicode, width: Math.round(this.font.getGlyph(gid).advanceWidth * this.scale) };
  }

  private blankGid(): number {
    const gid = this.font.glyphForCodePoint(0x20).id;
    if (!this.probe.has(gid)) this.probe.set(gid, ' ');
    return gid;
  }
}

/** [c [w …] c [w …] …] runs of consecutive CIDs. */
function widthsArray(entries: [number, number][]): (number | number[])[] {
  const out: (number | number[])[] = [];
  let run: number[] = [];
  let prev = -2;
  for (const [cid, w] of entries) {
    if (cid !== prev + 1) {
      run = [];
      out.push(cid, run);
    }
    run.push(w);
    prev = cid;
  }
  return out;
}

function toUnicodeCMap(entries: [number, string][]): string {
  const hex4 = (n: number) => n.toString(16).padStart(4, '0');
  const utf16 = (s: string) => {
    let h = '';
    for (let i = 0; i < s.length; i++) h += hex4(s.charCodeAt(i));
    return h;
  };
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(
      `${chunk.length} beginbfchar\n${chunk.map(([cid, u]) => `<${hex4(cid)}> <${utf16(u)}>`).join('\n')}\nendbfchar`,
    );
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <ffff>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

/** Six capital letters derived from the subset's characters (FNV-1a), as PDF subset tags look. */
function subsetTag(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let tag = '';
  for (let i = 0; i < 6; i++) {
    tag += String.fromCharCode(65 + (h % 26));
    h = Math.floor(h / 26) + i * 7919;
  }
  return tag;
}
