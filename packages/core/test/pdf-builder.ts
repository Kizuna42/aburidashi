/** Assembles small PDFs from content streams (Latin-1 only), for engine tests. */

/**
 * Fonts and images every page can use: F1 Helvetica (a standard font, whose outlines ship with pdf.js), F2 a
 * TrueType font that is not in the file, F3 Helvetica whose lower-case letters read as Hebrew ones, Im a grey
 * picture, Broken a JPEG that cannot be decoded. The tiling patterns:
 * Scan draws Im over the whole page, Logos a small one every 100 pt, Lines only strokes, Nested fills with Scan, and
 * Far draws Im over the page with a cell and steps far larger than the page.
 */
const RESOURCES =
  '/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 13 0 R >> /XObject << /Im 5 0 R /Broken 6 0 R >> /Pattern << /Scan 7 0 R /Logos 8 0 R /Lines 9 0 R /Nested 10 0 R /Far 11 0 R /Dense 12 0 R >> >>';

function stream(body: string, dict = ''): string {
  return `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;
}

function tile(side: number, step: number, body: string, pattern = ''): string {
  return stream(
    body,
    `/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 ${side} ${side}] /XStep ${step} /YStep ${step} /Resources << /XObject << /Im 5 0 R >> ${pattern} >>`,
  );
}

/**
 * Dense draws 64 tiny pictures in a cell of 100 pt that repeats every 12.5 pt, so 81 tiles lie over each point.
 */
const DENSE = Array.from(
  { length: 64 },
  (_, i) => `q 1 0 0 1 ${(i % 8) * 12} ${Math.floor(i / 8) * 12} cm /Im Do Q`,
).join(' ');

/** One page of 400 x 400 pt per content stream. */
export function pdf(...pages: string[]): Uint8Array {
  const first = 15;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /Font /Subtype /TrueType /BaseFont /Calibri /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${'500 '.repeat(95)}] /FontDescriptor << /Type /FontDescriptor /FontName /Calibri /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> >>`,
    stream(
      '80A080>',
      '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode',
    ),
    stream(
      'not a jpeg',
      '/Type /XObject /Subtype /Image /Width 800 /Height 800 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
    ),
    tile(400, 400, 'q 400 0 0 400 0 0 cm /Im Do Q'),
    tile(100, 100, 'q 20 0 0 20 40 40 cm /Im Do Q'),
    tile(10, 10, '0 0 m 10 10 l S'),
    tile(400, 400, '/Pattern cs /Scan scn 0 0 400 400 re f', '/Pattern << /Scan 7 0 R >>'),
    tile(90000, 90000, 'q 400 0 0 400 0 0 cm /Im Do Q'),
    tile(100, 12.5, DENSE),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 14 0 R >>',
    stream(
      '/CIDInit /ProcSet findresource begin begincmap /CMapName /Hebrew def /CMapType 2 def ' +
        '1 begincodespacerange <00> <FF> endcodespacerange ' +
        '2 beginbfrange <20> <20> <0020> <61> <7A> <05D0> endbfrange endcmap end',
    ),
    ...pages.flatMap((content, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] ${RESOURCES} /Contents ${first + 2 * i + 1} 0 R >>`,
      stream(content),
    ]),
  ];
  let out = '%PDF-1.7\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

/** A line of text; `before` holds operators such as a fill colour. */
export function line(text: string, { font = 'F1', y = 300, size = 12, before = '' } = {}): string {
  return `q ${before} BT /${font} ${size} Tf 40 ${y} Td (${text}) Tj ET Q`;
}

/** A picture (or another XObject) stretched over a box. */
export function picture(x: number, y: number, w: number, h: number, name = 'Im'): string {
  return `q ${w} 0 0 ${h} ${x} ${y} cm /${name} Do Q`;
}

/** A box filled with a tiling pattern. */
export function tiled(name: string, box = '0 0 400 400'): string {
  return `q /Pattern cs /${name} scn ${box} re f Q`;
}
