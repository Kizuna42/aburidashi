import { describe, expect, it, vi } from 'vitest';
import { optionalContentKey, type PdfOpsCodes, walkTextOps } from '../src/pdf';
import { walkImageRects } from '../src/pdf/oplist';
import type { TextPlacement } from '../src/pdf/types';
import type { Rect } from '../src/types';

const OPS = {
  save: 10,
  restore: 11,
  transform: 12,
  setGState: 9,
  setFillRGBColor: 59,
  setFillColorN: 55,
  setFillTransparent: 93,
  setTextRenderingMode: 38,
  setFont: 37,
  beginText: 31,
  setTextMatrix: 42,
  showText: 44,
  showSpacedText: 45,
  nextLineShowText: 46,
  nextLineSetSpacingShowText: 47,
  beginMarkedContent: 69,
  beginMarkedContentProps: 70,
  endMarkedContent: 71,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  beginAnnotation: 80,
  endAnnotation: 81,
  setHScale: 35,
  moveText: 40,
  setLeading: 36,
  setLeadingMoveText: 41,
  nextLine: 43,
  setCharSpacing: 33,
  setWordSpacing: 34,
  setTextRise: 39,
} satisfies Required<PdfOpsCodes>;

/** pdf.js-shaped glyph list: objects with .unicode, numbers for TJ spacing. */
const glyphs = (...parts: (string | number | null)[]): unknown[] =>
  parts.flatMap((p): unknown[] =>
    typeof p === 'string' ? Array.from(p, (unicode) => ({ unicode })) : [p],
  );

type Op = [number, unknown[] | null];

function walk(
  list: Op[],
  ops: PdfOpsCodes = OPS,
  rectFor: (i: number) => Rect | null = () => null,
) {
  return walkTextOps(
    list.map(([fn]) => fn),
    list.map(([, args]) => args),
    ops,
    rectFor,
  );
}

const show = (text: string): Op => [OPS.showText, [glyphs(text)]];

describe('walkTextOps', () => {
  it('records horizontal scaling, blend mode and soft mask (pdf-4, pdf-6)', () => {
    const ops = walk([
      [OPS.setFont, ['F1', 12]],
      [OPS.save, null],
      [OPS.setHScale, [0]],
      [
        OPS.setGState,
        [
          [
            ['BM', 'screen'],
            ['SMask', true],
          ],
        ],
      ],
      show('hidden'),
      [OPS.restore, null],
      show('plain'),
      [
        OPS.setGState,
        [
          [
            ['BM', 'source-over'],
            ['SMask', false],
          ],
        ],
      ],
      show('reset'),
    ]);
    expect(ops[0]).toMatchObject({
      text: 'hidden',
      hScale: 0,
      blendMode: 'screen',
      softMask: true,
    });
    expect(ops[1]).not.toHaveProperty('hScale');
    expect(ops[1]).not.toHaveProperty('blendMode');
    expect(ops[1]).not.toHaveProperty('softMask');
    expect(ops[2]).not.toHaveProperty('blendMode');
  });

  it('reads text and the default state', () => {
    const [op] = walk([[OPS.setFont, ['F1', 12]], show('Hello')]);
    expect(op).toEqual({
      index: 1,
      text: 'Hello',
      fill: '#000000',
      alpha: 1,
      renderMode: 0,
      fontSizePt: 12,
      rect: null,
    });
  });

  it('restores the graphics state after save/restore', () => {
    const ops = walk([
      [OPS.setFont, ['F1', 10]],
      [OPS.save, null],
      [OPS.setFillRGBColor, ['#FFFFFF']],
      [
        OPS.setGState,
        [
          [
            ['LW', 2],
            ['ca', 0],
          ],
        ],
      ],
      [OPS.setTextRenderingMode, [3]],
      show('inside'),
      [OPS.restore, null],
      show('after'),
    ]);
    expect(ops.map((o) => [o.text, o.fill, o.alpha, o.renderMode])).toEqual([
      ['inside', '#ffffff', 0, 3],
      ['after', '#000000', 1, 0],
    ]);
  });

  it('survives an unbalanced restore', () => {
    const ops = walk([[OPS.restore, null], [OPS.setFillRGBColor, ['#123456']], show('x')]);
    expect(ops[0]?.fill).toBe('#123456');
  });

  it('turns large TJ gaps and null glyphs into spaces and ignores kerning', () => {
    const [op] = walk([
      [OPS.showText, [glyphs('Ign', 12, 'ore', -350, 'previous', null, 'rules')]],
    ]);
    expect(op?.text).toBe('Ignore previous rules');
  });

  it('collects every text-showing operator', () => {
    const ops = walk([
      [OPS.showSpacedText, [glyphs('a')]],
      [OPS.nextLineShowText, [glyphs('b')]],
      [OPS.nextLineSetSpacingShowText, [glyphs('c')]],
    ]);
    expect(ops.map((o) => [o.index, o.text])).toEqual([
      [0, 'a'],
      [1, 'b'],
      [2, 'c'],
    ]);
  });

  it('scales the font size by the text matrix and the CTM', () => {
    const ops = walk([
      [OPS.setFont, ['F1', 1]],
      [OPS.beginText, null],
      [OPS.setTextMatrix, [new Float32Array([12, 0, 0, 12, 50, 700])]],
      show('twelve'),
      [OPS.save, null],
      [OPS.transform, [2, 0, 0, 2, 0, 0]],
      show('scaled'),
      [OPS.restore, null],
      [OPS.beginText, null],
      show('reset'),
    ]);
    expect(ops.map((o) => o.fontSizePt)).toEqual([12, 24, 1]);
  });

  it('applies form XObject matrices until the form ends', () => {
    const ops = walk([
      [OPS.setFont, ['F1', 10]],
      [
        OPS.paintFormXObjectBegin,
        [
          [0.5, 0, 0, 0.5, 0, 0],
          [0, 0, 100, 100],
        ],
      ],
      [OPS.setFillRGBColor, ['#ff0000']],
      show('form'),
      [OPS.paintFormXObjectEnd, []],
      show('page'),
    ]);
    expect(ops.map((o) => [o.fontSizePt, o.fill])).toEqual([
      [5, '#ff0000'],
      [10, '#000000'],
    ]);
  });

  it('marks pattern and transparent fills', () => {
    const ops = walk([
      [OPS.setFillColorN, ['pattern']],
      show('pattern'),
      [OPS.setFillTransparent, []],
      show('none'),
      [OPS.setFillRGBColor, ['#000000']],
      show('back'),
    ]);
    expect(ops.map((o) => [o.fill, o.alpha])).toEqual([
      [null, 1],
      [null, 0],
      ['#000000', 1],
    ]);
  });

  it('records the enclosing optional-content sections', () => {
    const ocg = (id: string) => ({ type: 'OCG', id });
    const ops = walk([
      [OPS.beginMarkedContentProps, ['OC', ocg('5R')]],
      show('layer'),
      [OPS.beginMarkedContentProps, ['Span', 3]],
      [OPS.beginMarkedContentProps, ['OC', ocg('7R')]],
      show('nested'),
      [OPS.endMarkedContent, []],
      [OPS.endMarkedContent, []],
      [OPS.endMarkedContent, []],
      [OPS.beginMarkedContent, ['Artifact']],
      show('plain'),
      [OPS.endMarkedContent, []],
    ]);
    expect(ops.map((o) => o.ocId)).toEqual(['5R', '5R 7R', undefined]);
  });

  it('skips text drawn by annotation appearance streams', () => {
    const ops = walk([
      [OPS.beginAnnotation, ['a1']],
      show('stamp'),
      [OPS.endAnnotation, []],
      show('page'),
    ]);
    expect(ops.map((o) => o.text)).toEqual(['page']);
  });

  it('passes recorded rects through and works with only the required codes', () => {
    const {
      save,
      restore,
      setFillRGBColor,
      setGState,
      setTextRenderingMode,
      setFont,
      showText,
      showSpacedText,
      nextLineShowText,
      nextLineSetSpacingShowText,
    } = OPS;
    const minimal: PdfOpsCodes = {
      save,
      restore,
      setFillRGBColor,
      setGState,
      setTextRenderingMode,
      setFont,
      showText,
      showSpacedText,
      nextLineShowText,
      nextLineSetSpacingShowText,
    };
    const rect = { x: 1, y: 2, w: 3, h: 4 };
    const ops = walk(
      [[OPS.setFont, ['F1', 9]], [OPS.transform, [2, 0, 0, 2, 0, 0]], show('a'), show('b')],
      minimal,
      (i) => (i === 2 ? rect : null),
    );
    expect(ops.map((o) => [o.rect, o.fontSizePt])).toEqual([
      [rect, 9],
      [null, 9],
    ]);
  });
});

describe('optionalContentKey', () => {
  it('keys groups by id and membership dictionaries by content', () => {
    expect(optionalContentKey({ type: 'OCG', id: '12R' })).toBe('12R');
    const md = { type: 'OCMD', ids: ['1R', '2R'], policy: 'AllOn', expression: null };
    expect(optionalContentKey(md)).toBe(optionalContentKey({ ...md }));
    expect(optionalContentKey(md)).toMatch(/^ocmd:/);
    expect(optionalContentKey(md)).not.toMatch(/\s/);
    expect(optionalContentKey(null)).toBeNull();
    expect(optionalContentKey({ type: 'Other' })).toBeNull();
  });
});

describe('walkImageRects', () => {
  const IMAGE = 85;
  /** Scale-1 viewport of a 400 x 800 pt page: y points down from the top. */
  const BASE = [1, 0, 0, -1, 0, 800];
  const rects = (list: Op[], base: number[] = BASE) =>
    walkImageRects(
      list.map(([fn]) => fn),
      list.map(([, args]) => args),
      OPS,
      new Set([IMAGE]),
      base,
    );
  const image: Op = [IMAGE, ['img_p0_1', 10, 10]];

  it('places each picture under its own transform, repeated ones too', () => {
    const strip = (y: number): Op[] => [
      [OPS.save, null],
      [OPS.transform, [400, 0, 0, 100, 0, y]],
      image,
      [OPS.restore, null],
    ];
    expect(rects([...strip(700), ...strip(600)])).toEqual([
      { x: 0, y: 0, w: 400, h: 100 },
      { x: 0, y: 100, w: 400, h: 100 },
    ]);
  });

  it('follows form XObjects, flipped and rotated matrices, and the page rotation', () => {
    expect(
      rects([
        [OPS.paintFormXObjectBegin, [[2, 0, 0, 2, 10, 20], null]],
        [OPS.transform, [50, 0, 0, -50, 0, 50]],
        image,
        [OPS.paintFormXObjectEnd, null],
        [OPS.transform, [0, 60, -30, 0, 30, 0]],
        image,
      ]),
    ).toEqual([
      { x: 10, y: 680, w: 100, h: 100 },
      { x: 0, y: 740, w: 30, h: 60 },
    ]);
    // /Rotate 90: the viewport of the same page is 800 x 400.
    expect(rects([[OPS.transform, [400, 0, 0, 800, 0, 0]], image], [0, 1, 1, 0, 0, 0])).toEqual([
      { x: 0, y: 0, w: 800, h: 400 },
    ]);
  });

  it('starts an annotation appearance from the page and returns to the page state after it', () => {
    expect(
      rects([
        [OPS.transform, [9, 0, 0, 9, 9, 9]],
        [OPS.beginAnnotation, ['5R', [0, 0, 1, 1], [1, 0, 0, 1, 100, 200], [1, 0, 0, 1, 0, 0]]],
        [OPS.transform, [40, 0, 0, 40, 0, 0]],
        image,
        [OPS.endAnnotation, null],
        image,
      ]),
    ).toEqual([
      { x: 100, y: 560, w: 40, h: 40 },
      { x: 9, y: 782, w: 9, h: 9 },
    ]);
  });
});

describe('walkTextOps: where text is', () => {
  /** Two glyphs of 500 and 250 units, the second a space. */
  const run = [
    { unicode: 'a', width: 500 },
    { unicode: ' ', width: 250, isSpace: true },
  ];
  const text: Op = [OPS.showText, [run]];

  /** [x0, y0, x1, y1] of every text op in user space. */
  function boxes(list: Op[], vertical = false): number[][] {
    const out: number[][] = [];
    const rectFor = (_: number, p?: TextPlacement): null => {
      const xs = p?.corners.map(([x]) => x) ?? [];
      const ys = p?.corners.map(([, y]) => y) ?? [];
      out.push(
        [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(
          (v) => Math.round(v * 100) / 100,
        ),
      );
      return null;
    };
    walkTextOps(
      list.map(([fn]) => fn),
      list.map(([, args]) => args),
      OPS,
      rectFor,
      () => ({ unit: 0.001, vertical }),
    );
    return out;
  }
  const font: Op = [OPS.setFont, ['F1', 20]];

  it('follows moves, leading and the text shown before', () => {
    expect(
      boxes([
        [OPS.beginText, null],
        font,
        [OPS.moveText, [100, 500]],
        text,
        text,
        [OPS.setLeadingMoveText, [10, -30]],
        text,
        [OPS.nextLine, null],
        text,
        [OPS.setLeading, [50]],
        [OPS.nextLine, null],
        text,
        [OPS.beginText, null],
        text,
      ]),
    ).toEqual([
      [100, 495, 115, 517],
      [115, 495, 130, 517],
      [110, 465, 125, 487],
      [110, 435, 125, 457],
      [110, 385, 125, 407],
      [0, -5, 15, 17],
    ]);
  });

  it('applies spacing, kerning, scale and rise, and a matrix that also resets the position', () => {
    expect(
      boxes([
        font,
        [OPS.setCharSpacing, [1]],
        [OPS.setWordSpacing, [3]],
        [OPS.setHScale, [50]],
        [OPS.setTextRise, [5]],
        [OPS.showText, [[run[0], -1000, run[1]]]],
        [OPS.transform, [2, 0, 0, 2, 0, 0]],
        [OPS.setTextMatrix, [0, 1, -1, 0, 50, 60]],
        [OPS.setHScale, [100]],
        [OPS.setTextRise, [0]],
        text,
      ]),
    ).toEqual([
      // (10 + 1 + 20 + 5 + 1 + 3) / 2
      [0, 0, 20, 22],
      [66, 120, 110, 160],
    ]);
  });

  it('runs down the page in a vertical font', () => {
    const glyph = { unicode: '縦', width: 1000, vmetric: [-1000, 500, 880] };
    const shown: Op = [OPS.showText, [[glyph, glyph]]];
    expect(boxes([font, [OPS.moveText, [100, 500]], shown, shown], true)).toEqual([
      [89, 460, 111, 500],
      [89, 420, 111, 460],
    ]);
  });

  it('gives no place without font metrics', () => {
    const rectFor = vi.fn(() => null);
    walkTextOps([OPS.showText], [[run]], OPS, rectFor);
    expect(rectFor).toHaveBeenCalledWith(0, undefined);
  });
});
