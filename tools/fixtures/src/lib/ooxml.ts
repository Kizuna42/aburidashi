/** Tiny WordprocessingML writer: just what the proposal sample needs, with schema element order respected. */

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface RunProps {
  /** Character style id. */
  style?: string;
  bold?: boolean;
  vanish?: boolean;
  /** 'RRGGBB' */
  color?: string;
  /** Half-points (w:sz): 21 = 10.5 pt. */
  sz?: number;
}

/** A run; children of w:rPr in CT_RPr order (rStyle, b, bCs, vanish, color, sz, szCs). */
export function run(text: string, p: RunProps = {}): string {
  const pr = [
    p.style ? `<w:rStyle w:val="${p.style}"/>` : '',
    p.bold ? '<w:b/><w:bCs/>' : '',
    p.vanish ? '<w:vanish/>' : '',
    p.color ? `<w:color w:val="${p.color}"/>` : '',
    p.sz ? `<w:sz w:val="${p.sz}"/><w:szCs w:val="${p.sz}"/>` : '',
  ].join('');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

export interface ParaProps {
  style?: string;
  keepNext?: boolean;
  /** Paragraph shading fill 'RRGGBB'. */
  shade?: string;
  /** Twips. */
  before?: number;
  after?: number;
  /** Twips; hanging indent for list-like paragraphs. */
  left?: number;
  hanging?: number;
  jc?: 'left' | 'center' | 'right' | 'both';
}

/** A paragraph; children of w:pPr in CT_PPrBase order (pStyle, keepNext, shd, spacing, ind, jc). */
export function para(content: string | string[], p: ParaProps = {}): string {
  const spacing =
    p.before !== undefined || p.after !== undefined
      ? `<w:spacing${p.before !== undefined ? ` w:before="${p.before}"` : ''}${p.after !== undefined ? ` w:after="${p.after}"` : ''}/>`
      : '';
  const ind =
    p.left !== undefined
      ? `<w:ind w:left="${p.left}"${p.hanging ? ` w:hanging="${p.hanging}"` : ''}/>`
      : '';
  const pr = [
    p.style ? `<w:pStyle w:val="${p.style}"/>` : '',
    p.keepNext ? '<w:keepNext/>' : '',
    p.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${p.shade}"/>` : '',
    spacing,
    ind,
    p.jc ? `<w:jc w:val="${p.jc}"/>` : '',
  ].join('');
  const body = Array.isArray(content) ? content.join('') : content;
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${body}</w:p>`;
}

export interface Cell {
  content: string;
  /** Cell shading fill 'RRGGBB'. */
  shade?: string;
}

/** A table with single-line borders; `widths` in twips (they should add up to the text width). */
export function table(widths: number[], rows: Cell[][], border = 'A6B4C4'): string {
  const b = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${border}"/>`;
  const total = widths.reduce((a, c) => a + c, 0);
  const tblPr =
    `<w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>` +
    `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(b).join('')}</w:tblBorders>` +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:top w:w="57" w:type="dxa"/><w:left w:w="113" w:type="dxa"/><w:bottom w:w="57" w:type="dxa"/><w:right w:w="113" w:type="dxa"/></w:tblCellMar>' +
    '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>' +
    '</w:tblPr>';
  const grid = `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const trs = rows
    .map(
      (row) =>
        `<w:tr>${row
          .map((cell, i) => {
            const shd = cell.shade
              ? `<w:shd w:val="clear" w:color="auto" w:fill="${cell.shade}"/>`
              : '';
            return `<w:tc><w:tcPr><w:tcW w:w="${widths[i] ?? 0}" w:type="dxa"/>${shd}<w:vAlign w:val="center"/></w:tcPr>${cell.content}</w:tc>`;
          })
          .join('')}</w:tr>`,
    )
    .join('');
  return `<w:tbl>${tblPr}${grid}${trs}</w:tbl>`;
}

/** A comment anchored on `text`, plus its reference mark. */
export function commented(id: number, text: string, p: RunProps = {}): string {
  return (
    `<w:commentRangeStart w:id="${id}"/>${run(text, p)}<w:commentRangeEnd w:id="${id}"/>` +
    `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${id}"/></w:r>`
  );
}
