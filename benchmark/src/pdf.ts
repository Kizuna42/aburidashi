import type { Font } from './font.ts';

type Body = string | Uint8Array;
const latin1 = (s: string) => Buffer.from(s, 'latin1');
const hex4 = (n: number) => n.toString(16).padStart(4, '0').toUpperCase();
const utf16 = (s: string) =>
  Array.from({ length: s.length }, (_, i) => hex4(s.charCodeAt(i))).join('');
export const pdfText = (s: string) => `<FEFF${utf16(s)}>`;

/** Numbered objects written in order, without compression: the bytes do not depend on a zlib version. */
export class PdfFile {
  private readonly objects: (Uint8Array | undefined)[] = [];

  reserve(): number {
    return this.objects.push(undefined);
  }

  set(id: number, body: Body): void {
    this.objects[id - 1] = typeof body === 'string' ? latin1(body) : body;
  }

  add(body: Body): number {
    const id = this.reserve();
    this.set(id, body);
    return id;
  }

  stream(dict: string, data: Body): number {
    const bytes = typeof data === 'string' ? latin1(data) : data;
    return this.add(
      Buffer.concat([
        latin1(`<< ${dict} /Length ${bytes.length} >>\nstream\n`),
        bytes,
        latin1('\nendstream'),
      ]),
    );
  }

  save(root: number, info: number): Uint8Array {
    const parts: Uint8Array[] = [latin1('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n')];
    let at = parts[0]?.length ?? 0;
    let xref = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    this.objects.forEach((body, i) => {
      if (!body) throw new Error(`object ${i + 1} was reserved but not written`);
      const chunk = Buffer.concat([latin1(`${i + 1} 0 obj\n`), body, latin1('\nendobj\n')]);
      xref += `${String(at).padStart(10, '0')} 00000 n \n`;
      at += chunk.length;
      parts.push(chunk);
    });
    const trailer = `trailer\n<< /Size ${this.objects.length + 1} /Root ${root} 0 R /Info ${info} 0 R >>`;
    parts.push(latin1(`${xref}${trailer}\nstartxref\n${at}\n%%EOF\n`));
    return Buffer.concat(parts);
  }
}

/** An embedded font whose codes are given out per (glyph, extracted text), so the two can differ. */
export class EmbeddedFont {
  private readonly font: Font;
  private readonly codes = new Map<string, number>();
  private readonly units: { gid: number; text: string }[] = [];

  constructor(font: Font) {
    this.font = font;
  }

  /** `<codes> Tj`. `glyphs` draws other characters than the ones an extractor gets. */
  show(text: string, glyphs = text): string {
    const drawn = clusters(glyphs);
    return `<${clusters(text)
      .map((c, i) => this.code(c, drawn[i] ?? ' '))
      .join('')}> Tj`;
  }

  width(text: string, size: number): number {
    const units = clusters(text).reduce((sum, c) => sum + this.font.advance(this.font.gid(c)), 0);
    return (units * size) / 1000;
  }

  write(pdf: PdfFile): number {
    const map = new Uint8Array((this.units.length + 1) * 2);
    this.units.forEach(({ gid }, i) => {
      map[i * 2 + 2] = gid >> 8;
      map[i * 2 + 3] = gid & 255;
    });
    const { font } = this;
    const file = pdf.stream(`/Length1 ${font.bytes.length}`, font.bytes);
    const descriptor = pdf.add(
      `<< /Type /FontDescriptor /FontName /${font.name} /Flags 4 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight 733 /StemV 80 /FontFile2 ${file} 0 R >>`,
    );
    const widths = this.units.map((u) => font.advance(u.gid)).join(' ');
    const cid = pdf.add(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${font.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptor} 0 R /DW 1000 /W [1 [${widths}]] /CIDToGIDMap ${pdf.stream('', map)} 0 R >>`,
    );
    const unicode = pdf.stream('', this.toUnicode());
    return pdf.add(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${font.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`,
    );
  }

  private code(text: string, glyph: string): string {
    const gid = this.font.gid(glyph);
    const key = `${gid} ${text}`;
    let code = this.codes.get(key);
    if (code === undefined) {
      code = this.units.push({ gid, text });
      this.codes.set(key, code);
    }
    return hex4(code);
  }

  private toUnicode(): string {
    const lines = this.units.map(({ text }, i) => `<${hex4(i + 1)}> <${utf16(text)}>`);
    const blocks: string[] = [];
    for (let i = 0; i < lines.length; i += 100) {
      const block = lines.slice(i, i + 100);
      blocks.push(`${block.length} beginbfchar\n${block.join('\n')}\nendbfchar`);
    }
    return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
  }
}

/** A character with the variation selectors after it. */
function clusters(text: string): string[] {
  return text.match(/\P{Variation_Selector}\p{Variation_Selector}*/gu) ?? [];
}
