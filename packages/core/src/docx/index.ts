import type { PartialScan } from '../types';

/**
 * DOCX (ZIP of WordprocessingML). Reads word/document.xml, header*.xml, footer*.xml, footnotes.xml,
 * endnotes.xml, comments.xml and docProps/core.xml + app.xml + custom.xml with JSZip + @xmldom/xmldom
 * (no DOM APIs — must run in a Web Worker and in Node).
 * Techniques: docx-vanish (w:vanish / w:specVanish, incl. via run style), docx-same-color (w:color equals
 * page background w:background or paragraph/run shading, or white on default white page),
 * docx-tiny (w:sz < 2pt, i.e. < 4 half-points), docx-comment, metadata (docProps fields), plus scanUnicode on all text.
 * view: { kind: 'text', syntax: 'docx', text: paragraphs joined by newline (hidden runs included), marks }.
 */
export async function scanDocx(bytes: Uint8Array): Promise<PartialScan> {
  throw new Error('not implemented');
}
