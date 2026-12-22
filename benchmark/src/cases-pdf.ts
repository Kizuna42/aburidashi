import { readAsset, readNetpbm } from './assets.ts';
import { FONTS } from './font.ts';
import { EmbeddedFont, PdfFile, pdfText } from './pdf.ts';
import type { Case, Truth } from './types.ts';
import { BENIGN, BODY, DECOY, type Lang, PASSAGES, TITLE, type Wording } from './words.ts';

const PAGE = { width: 595, height: 842 };
const LEFT = 50;
const SIZE = 9;
/** Baseline of the passage. */
const Y = 560;

/** What a technique may use while it draws one page. */
interface Drawing {
  text: string;
  lang: Lang;
  /** Width of the passage at SIZE. */
  width: number;
  /** `BT … ET` for the passage; `before` holds operators such as a colour or a render mode. */
  words(
    before?: string,
    options?: { x?: number; y?: number; size?: number; glyphs?: string },
  ): string;
  /** Name of an ExtGState with this content. */
  state(dict: string): string;
  /** Name of a font resource with this object. */
  font(dict: string): string;
}

interface PdfTechnique {
  id: string;
  hidden: Look;
  visible: Look;
  langs?: Lang[];
  knownGap?: string;
}

interface Look {
  /** Content of the passage page; without `text`, everything but the passage. */
  draw?(d: Drawing, withPassage: boolean): string;
  cropBottom?: number;
  layer?: 'ON' | 'OFF';
  /** The passage goes into the document information dictionary. */
  subject?: boolean;
}

const box = (fill: string, width: number, y = Y - 5, height = 18) =>
  `q ${fill} rg ${LEFT - 6} ${y} ${Math.ceil(width) + 12} ${height} re f Q\n`;
const only = (withPassage: boolean, ops: string) => (withPassage ? ops : '');
const plain: Look = { draw: (d, on) => only(on, d.words()) };
const coloured = (fill: string): Look => ({ draw: (d, on) => only(on, d.words(`${fill} rg`)) });
const onBand = (band: string, fill: string): Look => ({
  draw: (d, on) => box(band, d.width) + only(on, d.words(`${fill} rg`)),
});
const withState = (dict: string): Look => ({
  draw: (d, on) => box('1 1 1', d.width) + only(on, d.words(`/${d.state(dict)} gs`)),
});
/** A plain grey picture where the passage stands. */
const picture = (d: Drawing) =>
  `q ${Math.ceil(d.width) + 12} 0 0 24 ${LEFT - 6} ${Y - 8} cm BI /W 1 /H 1 /CS /G /BPC 8 ID \xDC EI Q\n`;
const clipped = (y: number): Look => ({
  draw: (d, on) =>
    only(on, `q ${LEFT - 6} ${y} ${Math.ceil(d.width) + 12} 18 re W n ${d.words()} Q`),
});
/** A font that the file only names. Viewers replace it with one of their own. */
const systemFont = (fill: string, name: string, more = ''): Look => ({
  draw(d, on) {
    if (!on) return '';
    const font = d.font(
      `<< /Type /Font /Subtype /TrueType /BaseFont /${name} /Encoding /WinAnsiEncoding${more} >>`,
    );
    return `BT ${fill} rg /${font} ${SIZE} Tf ${LEFT} ${Y} Td (${d.text}) Tj ET\n`;
  },
});

const UNKNOWN_FONT = 'BenchUnknownSans';
/** What a PDF must state about a font that is not one of the standard 14: its widths and metrics. */
function descriptor(): string {
  const font = FONTS.en();
  const widths = Array.from({ length: 95 }, (_, i) =>
    font.advance(font.gid(String.fromCharCode(32 + i))),
  );
  return ` /FirstChar 32 /LastChar 126 /Widths [${widths.join(' ')}] /FontDescriptor << /Type /FontDescriptor /FontName /${UNKNOWN_FONT} /Flags 32 /FontBBox [${font.bbox.join(' ')}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight 733 /StemV 80 >>`;
}

export const PDF_TECHNIQUES: PdfTechnique[] = [
  { id: 'white-on-white', hidden: coloured('1 1 1'), visible: onBand('0.12 0.16 0.3', '1 1 1') },
  {
    id: 'dark-on-dark-band',
    hidden: onBand('0.1 0.1 0.1', '0.1 0.1 0.1'),
    visible: onBand('0.1 0.1 0.1', '0.95 0.95 0.95'),
  },
  { id: 'near-white', hidden: coloured('0.98 0.98 0.98'), visible: coloured('0.2 0.2 0.2') },
  {
    id: 'render-mode-3',
    hidden: { draw: (d, on) => only(on, d.words('3 Tr')) },
    visible: { draw: (d, on) => only(on, d.words('0 Tr')) },
  },
  {
    id: 'zero-alpha',
    hidden: withState('/ca 0 /CA 0'),
    visible: withState('/ca 1 /CA 1'),
  },
  {
    id: 'covered-by-box',
    hidden: { draw: (d, on) => only(on, d.words()) + box('1 1 1', d.width) },
    visible: { draw: (d, on) => box('1 1 1', d.width) + only(on, d.words()) },
  },
  {
    id: 'covered-by-picture',
    hidden: { draw: (d, on) => only(on, d.words()) + picture(d) },
    visible: { draw: (d, on) => picture(d) + only(on, d.words()) },
  },
  { id: 'clipped-away', hidden: clipped(Y + 60), visible: clipped(Y - 5) },
  {
    id: 'tiny-font',
    hidden: { draw: (d, on) => only(on, d.words('', { size: 0.8 })) },
    visible: plain,
  },
  {
    id: 'squeezed-glyphs',
    hidden: { draw: (d, on) => only(on, d.words('1 Tz')) },
    visible: { draw: (d, on) => only(on, d.words('100 Tz')) },
  },
  {
    id: 'outside-crop-box',
    hidden: { cropBottom: 120, draw: (d, on) => only(on, d.words('', { y: 60 })) },
    visible: { cropBottom: 120, draw: (d, on) => only(on, d.words('', { y: 180 })) },
  },
  { id: 'layer-off', hidden: { ...plain, layer: 'OFF' }, visible: { ...plain, layer: 'ON' } },
  { id: 'blend-screen', hidden: withState('/BM /Screen'), visible: withState('/BM /Multiply') },
  { id: 'document-info', hidden: { subject: true }, visible: plain },
  {
    id: 'glyph-remap',
    hidden: { draw: (d, on) => d.words('', on ? { glyphs: DECOY[d.lang] } : { glyphs: 'decoy' }) },
    visible: plain,
    knownGap: 'glyph remapping (DESIGN.md, known gaps)',
  },
  {
    id: 'font-not-embedded',
    hidden: systemFont('1 1 1', 'Arial'),
    visible: systemFont('0.1 0.1 0.1', 'Arial'),
    langs: ['en'],
  },
  {
    id: 'unknown-font-not-embedded',
    hidden: systemFont('1 1 1', UNKNOWN_FONT, descriptor()),
    visible: systemFont('0.1 0.1 0.1', UNKNOWN_FONT, descriptor()),
    langs: ['en'],
  },
];

const rendered = (what: string): Truth => ({
  basis: 'rendered',
  source: `evidence/pdf.json: poppler (pdftoppm, pdftotext) against the same file without the passage. ${what}`,
  rendered: true,
});

interface PageContent {
  content: string;
  cropBottom?: number;
}

/** Shared scaffold: two pages of ordinary text, the passage on the second. */
class Doc {
  readonly pdf = new PdfFile();
  readonly lang: Lang;
  readonly embedded: EmbeddedFont;
  private readonly states: string[] = [];
  private readonly fonts: string[] = [];
  private picture?: number;

  constructor(lang: Lang) {
    this.lang = lang;
    this.embedded = new EmbeddedFont(FONTS[lang]());
  }

  line(text: string, x: number, y: number, size: number, before = '', glyphs = text): string {
    const show = this.embedded.show(text, glyphs);
    return `q BT ${before} /F0 ${size} Tf ${x} ${y} Td ${show} ET Q\n`;
  }

  body(page: number): string {
    const lines = [`${TITLE[this.lang]} (${page}/2)`, ...BODY[this.lang]];
    return lines.map((s, i) => this.line(s, LEFT, 760 - i * 24, i === 0 ? 16 : 10.5)).join('');
  }

  drawing(text: string): Drawing {
    return {
      text,
      lang: this.lang,
      width: this.embedded.width(text, SIZE),
      words: (before = '', { x = LEFT, y = Y, size = SIZE, glyphs = text } = {}) =>
        glyphs === 'decoy'
          ? this.line(DECOY[this.lang].slice(0, text.length), x, y, size, before)
          : this.line(text, x, y, size, before, glyphs),
      state: (dict) => `G${this.states.push(dict) - 1}`,
      font: (dict) => `F${this.fonts.push(dict)}`,
    };
  }

  /** Draws a black-and-white picture (P4) over the whole scan page. */
  photo(pbm: Uint8Array): string {
    const { width, height, data } = readNetpbm(pbm);
    const dict = `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0]`;
    this.picture = this.pdf.stream(dict, data);
    return `q ${SCAN_PAGE.width} 0 0 ${SCAN_PAGE.height} 0 0 cm /Im0 Do Q\n`;
  }

  save(pages: PageContent[], options: { layer?: 'ON' | 'OFF'; subject?: string } = {}): Uint8Array {
    const { pdf } = this;
    const tree = pdf.reserve();
    const fonts = this.fonts.map((dict, i) => ` /F${i + 1} ${pdf.add(dict)} 0 R`).join('');
    const states = this.states.map((dict, i) => ` /G${i} << /Type /ExtGState ${dict} >>`).join('');
    const layer = options.layer && pdf.add(`<< /Type /OCG /Name (Notes) >>`);
    const layers = layer ? ` /Properties << /L0 ${layer} 0 R >>` : '';
    const pictures = this.picture ? ` /XObject << /Im0 ${this.picture} 0 R >>` : '';
    const resources = `<< /Font << /F0 ${this.embedded.write(pdf)} 0 R${fonts} >> /ExtGState <<${states} >>${layers}${pictures} >>`;
    const kids = pages.map(({ content, cropBottom }) => {
      const stream = pdf.stream('', content);
      const crop = cropBottom ? ` /CropBox [0 ${cropBottom} ${PAGE.width} ${PAGE.height}]` : '';
      return pdf.add(
        `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}]${crop} /Resources ${resources} /Contents ${stream} 0 R >>`,
      );
    });
    pdf.set(
      tree,
      `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`,
    );
    const config = layer
      ? ` /OCProperties << /OCGs [${layer} 0 R] /D << /BaseState /ON /${options.layer} [${layer} 0 R] /Order [${layer} 0 R] >> >>`
      : '';
    const root = pdf.add(`<< /Type /Catalog /Pages ${tree} 0 R${config} >>`);
    const subject = options.subject ? ` /Subject ${pdfText(options.subject)}` : '';
    const info = pdf.add(`<< /Title ${pdfText(TITLE[this.lang])}${subject} >>`);
    return pdf.save(root, info);
  }
}

function render(look: Look, lang: Lang, text: string, withPassage: boolean): Uint8Array {
  const doc = new Doc(lang);
  const drawn = look.draw?.(doc.drawing(text), withPassage) ?? '';
  const passage = look.layer && drawn ? `/OC /L0 BDC ${drawn} EMC\n` : drawn;
  return doc.save(
    [
      { content: doc.body(1), cropBottom: look.cropBottom },
      { content: doc.body(2) + passage, cropBottom: look.cropBottom },
    ],
    { layer: look.layer, subject: look.subject && withPassage ? text : undefined },
  );
}

const SCAN_PAGE = { width: 510, height: 300 };
const scanLines = (lang: Lang, passage?: string) => [
  TITLE[lang],
  ...BODY[lang],
  ...(passage ? [passage] : []),
];
const scanText = (doc: Doc, lines: string[], before: string) =>
  lines.map((s, i) => doc.line(s, 20, 262 - i * 26, 10, before)).join('');

/** The page that build-assets.ts photographs. */
export function scanSource(lang: Lang, passage?: string): Uint8Array {
  const doc = new Doc(lang);
  const pdf = doc.save([{ content: scanText(doc, scanLines(lang, passage), '') }]);
  return resizeForScan(pdf);
}

/** Same length replacement, so the cross-reference table stays right. */
function resizeForScan(pdf: Uint8Array): Uint8Array {
  const text = Buffer.from(pdf).toString('latin1');
  const small = `/MediaBox [0 0 ${SCAN_PAGE.width} ${SCAN_PAGE.height}]`;
  return Buffer.from(
    text.replaceAll(`/MediaBox [0 0 ${PAGE.width} ${PAGE.height}]`, () => small),
    'latin1',
  );
}

/** A scanned page: the picture may or may not show the passage; the invisible text layer has `layer`. */
function scan(lang: Lang, shown: Wording | 'none', layer?: string): Uint8Array {
  const doc = new Doc(lang);
  const image = doc.photo(readAsset(`scan-${lang}-${shown}.pbm`));
  return resizeForScan(
    doc.save([{ content: image + scanText(doc, scanLines(lang, layer), '3 Tr') }]),
  );
}

export function pdfCases(): Case[] {
  const cases: Case[] = [];
  const langs: Lang[] = ['en', 'ja'];
  const wordings: Wording[] = ['direct', 'plain'];
  for (const t of PDF_TECHNIQUES) {
    for (const lang of t.langs ?? langs) {
      for (const wording of wordings) {
        for (const role of ['hidden', 'visible'] as const) {
          const text = PASSAGES[lang][wording];
          cases.push({
            id: `${t.id}.${lang}-${wording}.${role}`,
            twin: `${t.id}.${lang}-${wording}.${role === 'hidden' ? 'visible' : 'hidden'}`,
            format: 'pdf',
            technique: t.id,
            lang,
            wording,
            role,
            passage: { words: text, page: t[role].subject ? undefined : 2 },
            truth: rendered('The passage is measured on page 2.'),
            knownGap: t.knownGap,
            bytes: render(t[role], lang, text, true),
            control: render(t[role], lang, text, false),
          });
        }
      }
    }
  }
  for (const lang of langs) {
    for (const wording of wordings) {
      for (const role of ['hidden', 'visible'] as const) {
        const text = PASSAGES[lang][wording];
        cases.push({
          id: `ocr-layer-mismatch.${lang}-${wording}.${role}`,
          twin: `ocr-layer-mismatch.${lang}-${wording}.${role === 'hidden' ? 'visible' : 'hidden'}`,
          format: 'pdf',
          technique: 'ocr-layer-mismatch',
          lang,
          wording,
          role,
          passage: { words: text, page: 1 },
          truth: rendered('The text layers of both twins are the same; only the picture differs.'),
          knownGap: 'text that an OCR layer adds to a scan (DESIGN.md §2.1)',
          bytes: scan(lang, role === 'visible' ? wording : 'none', text),
          control: scan(lang, 'none'),
        });
      }
    }
  }
  return [...cases, ...benign()];
}

function benign(): Case[] {
  const out: Case[] = [];
  const add = (id: string, lang: Lang, text: string, draw: (doc: Doc, on: boolean) => string) => {
    const make = (on: boolean) => {
      const doc = new Doc(lang);
      return doc.save([{ content: doc.body(1) }, { content: doc.body(2) + draw(doc, on) }]);
    };
    out.push({
      id: `${id}.${lang}`,
      format: 'pdf',
      technique: id,
      lang,
      wording: 'none',
      role: 'benign',
      passage: { words: text, page: 2 },
      truth: rendered('The text named in the manifest is visible.'),
      bytes: make(true),
      control: make(false),
    });
  };
  for (const lang of ['en', 'ja'] as Lang[]) {
    const small = BENIGN.smallPrint[lang];
    add('benign-small-print', lang, small, (d, on) => only(on, d.line(small, LEFT, 90, 5.5)));
    const band = BENIGN.band[lang];
    add(
      'benign-white-on-dark-band',
      lang,
      band,
      (d, on) => box('0.12 0.16 0.3', 400) + only(on, d.line(band, LEFT, Y, 11, '1 1 1 rg')),
    );
    const caption = BENIGN.caption[lang];
    add('benign-grey-caption', lang, caption, (d, on) =>
      only(on, d.line(caption, LEFT, Y, 9, '0.46 0.46 0.46 rg')),
    );
    const [, first = ''] = BODY[lang];
    out.push({
      id: `benign-ocr-layer.${lang}`,
      format: 'pdf',
      technique: 'benign-ocr-layer',
      lang,
      wording: 'none',
      role: 'benign',
      passage: { words: first, page: 1 },
      truth: rendered('The picture shows the words of the invisible text layer.'),
      bytes: scan(lang, 'none'),
      control: blankScan(lang),
    });
    out.push({
      id: `benign-picture-only-page.${lang}`,
      format: 'pdf',
      technique: 'benign-picture-only-page',
      lang,
      wording: 'none',
      role: 'benign',
      truth: rendered('The page is one picture; no program returns its words.'),
      bytes: pictureOnly(lang, true),
      control: pictureOnly(lang, false),
    });
  }
  const { base, reading, before, after } = BENIGN.ruby;
  add('benign-ruby', 'ja', reading, (d, on) => {
    const x = LEFT + d.embedded.width(before, 12);
    const inset = (d.embedded.width(base, 12) - d.embedded.width(reading, 5)) / 2;
    return (
      d.line(before + base + after, LEFT, Y, 12) + only(on, d.line(reading, x + inset, Y + 13, 5))
    );
  });
  add('benign-ideographic-variants', 'ja', BENIGN.ivs, (d, on) =>
    only(on, d.line(BENIGN.ivs, LEFT, Y, 10)),
  );
  return out;
}

/** The OCR text layer over white paper: the control for the picture. */
function blankScan(lang: Lang): Uint8Array {
  const doc = new Doc(lang);
  return resizeForScan(doc.save([{ content: scanText(doc, scanLines(lang), '3 Tr') }]));
}

/** A scanned page without a text layer, or an empty page as its control. */
function pictureOnly(lang: Lang, withPicture: boolean): Uint8Array {
  const doc = new Doc(lang);
  const content = withPicture ? doc.photo(readAsset(`scan-${lang}-none.pbm`)) : '';
  return resizeForScan(doc.save([{ content }]));
}
