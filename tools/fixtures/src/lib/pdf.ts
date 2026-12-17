import { readFileSync } from 'node:fs';
import { PDFDocument, type PDFFont, type PDFHexString, type StandardFonts } from 'pdf-lib';
import { CidFont, type TextFont } from './cid-font.ts';
import { FIXED_DATE } from './constants.ts';

const NOTO = new URL('../../node_modules/@expo-google-fonts/noto-sans-jp/', import.meta.url);
const notoCache = new Map<string, Uint8Array>();

function noto(file: string): Uint8Array {
  let bytes = notoCache.get(file);
  if (!bytes) {
    bytes = new Uint8Array(readFileSync(new URL(file, NOTO)));
    notoCache.set(file, bytes);
  }
  return bytes;
}

/** pdf-lib standard 14 font (WinAnsi, not embedded). */
export class StdFont implements TextFont {
  readonly multiByte = false;
  private readonly font: PDFFont;
  constructor(font: PDFFont) {
    this.font = font;
  }
  get ref() {
    return this.font.ref;
  }
  encode(text: string): PDFHexString {
    return this.font.encodeText(text);
  }
  widthOf(text: string, size: number): number {
    return this.font.widthOfTextAtSize(text, size);
  }
  glyphCount(text: string): number {
    return text.length;
  }
}

export interface PdfMeta {
  title: string;
  author: string;
  subject: string;
  keywords: string[];
  lang: string;
}

export class PdfBuilder {
  readonly doc: PDFDocument;
  private readonly cidFonts: CidFont[] = [];

  private constructor(doc: PDFDocument) {
    this.doc = doc;
  }

  static async create(meta: PdfMeta): Promise<PdfBuilder> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.setTitle(meta.title, { showInWindowTitleBar: true });
    doc.setAuthor(meta.author);
    doc.setSubject(meta.subject);
    doc.setKeywords(meta.keywords);
    doc.setLanguage(meta.lang);
    doc.setCreator('Aburidashi sample generator');
    doc.setProducer('pdf-lib 1.17.1 + harfbuzz subset');
    doc.setCreationDate(FIXED_DATE);
    doc.setModificationDate(FIXED_DATE);
    return new PdfBuilder(doc);
  }

  /** Noto Sans JP (SIL OFL 1.1). */
  notoSansJp(weight: 'regular' | 'bold'): CidFont {
    const file =
      weight === 'bold' ? '700Bold/NotoSansJP_700Bold.ttf' : '400Regular/NotoSansJP_400Regular.ttf';
    const font = new CidFont(
      this.doc,
      noto(file),
      weight === 'bold' ? 'NotoSansJP-Bold' : 'NotoSansJP-Regular',
    );
    this.cidFonts.push(font);
    return font;
  }

  async standard(name: StandardFonts): Promise<StdFont> {
    return new StdFont(await this.doc.embedFont(name));
  }

  async save(): Promise<Uint8Array> {
    for (const font of this.cidFonts) await font.finalize();
    return this.doc.save({ useObjectStreams: false });
  }
}
