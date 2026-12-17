import { describe, expect, it } from 'vitest';
import { PageModel } from './html';

/**
 * PageModel reads only computed styles and the tree for background colours, so a small fake document
 * exercises the canvas / background-propagation logic without a browser.
 */
type Style = Partial<Record<'backgroundColor' | 'backgroundImage' | 'colorScheme', string>>;

interface FakeElement {
  localName: string;
  id: string;
  parentElement: FakeElement | null;
  style: Style;
}

function page(opts: {
  html?: Style;
  body?: Style;
  /** Elements under <body>, outermost first; the last one is the text's element. */
  chain?: Style[];
  meta?: string;
}) {
  const node = (localName: string, parent: FakeElement | null, style: Style = {}): FakeElement => ({
    localName,
    id: '',
    parentElement: parent,
    style,
  });
  const html = node('html', null, opts.html);
  const body = node('body', html, opts.body);
  let leaf = body;
  for (const style of opts.chain ?? [{}]) leaf = node('div', leaf, style);
  let styleReads = 0;
  const win = {
    getComputedStyle(el: FakeElement) {
      styleReads++;
      return {
        backgroundColor: 'rgba(0, 0, 0, 0)',
        backgroundImage: 'none',
        colorScheme: 'normal',
        ...el.style,
      };
    },
  };
  const meta = opts.meta === undefined ? null : { getAttribute: () => opts.meta };
  const doc = { documentElement: html, body, querySelector: () => meta };
  const model = new PageModel(doc as unknown as Document, win as unknown as Window);
  return {
    model,
    colorsAt: (el: FakeElement = leaf) => model.ancestorColors(el as unknown as Element),
    leaf,
    body,
    html,
    styleReads: () => styleReads,
  };
}

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const GREY = { r: 127.5, g: 127.5, b: 127.5, a: 1 };

describe('PageModel background colours', () => {
  it('gives the UA canvas when nothing paints a background', () => {
    // <p>Hello</p><p style="display:none">secret</p> once overflowed the stack: canvas() asked the
    // transparent <body> what lay beneath it, which was the canvas again.
    const p = page({ chain: [{}] });
    expect(p.colorsAt()).toEqual([WHITE]);
    expect(p.colorsAt(p.body)).toEqual([WHITE]);
    expect(p.colorsAt(p.html)).toEqual([WHITE]);
  });

  it('propagates a <body> background to the canvas when <html> has none', () => {
    const p = page({ body: { backgroundColor: 'rgb(18, 52, 86)' } });
    expect(p.colorsAt()).toEqual([{ r: 18, g: 52, b: 86, a: 1 }]);
    expect(p.colorsAt(p.body)).toEqual([{ r: 18, g: 52, b: 86, a: 1 }]);
  });

  it('uses the <html> background as the canvas when only the root has one', () => {
    const p = page({ html: { backgroundColor: 'rgb(238, 238, 238)' } });
    expect(p.colorsAt()).toEqual([{ r: 238, g: 238, b: 238, a: 1 }]);
  });

  it('paints <body> as an ordinary box when <html> also has a background', () => {
    const p = page({
      html: { backgroundColor: 'rgb(0, 0, 0)' },
      body: { backgroundColor: 'rgb(255, 255, 255)' },
    });
    expect(p.colorsAt()).toEqual([WHITE]);
    expect(p.colorsAt(p.body)).toEqual([WHITE]);
    expect(p.colorsAt(p.html)).toEqual([{ r: 0, g: 0, b: 0, a: 1 }]);
  });

  it('composites nested translucent backgrounds down to the first opaque one', () => {
    const p = page({
      body: { backgroundColor: 'rgb(255, 0, 0)' },
      chain: [
        { backgroundColor: 'rgb(0, 0, 0)' },
        { backgroundColor: 'rgba(255, 255, 255, 0.5)' },
        {},
      ],
    });
    expect(p.colorsAt()).toEqual([GREY]);
  });

  it('composites a translucent root or propagated body background over the UA canvas', () => {
    expect(page({ html: { backgroundColor: 'rgba(0, 0, 0, 0.5)' } }).colorsAt()).toEqual([GREY]);
    expect(page({ body: { backgroundColor: 'rgba(0, 0, 0, 0.5)' } }).colorsAt()).toEqual([GREY]);
    const both = page({
      html: { backgroundColor: 'rgba(0, 0, 0, 0.5)' },
      body: { backgroundColor: 'rgba(255, 0, 0, 0.5)' },
    }).colorsAt();
    expect(both).toEqual([{ r: 191.25, g: 63.75, b: 63.75, a: 1 }]);
  });

  it('gives every gradient stop over what lies beneath', () => {
    const p = page({
      body: { backgroundImage: 'linear-gradient(rgb(255, 0, 0), rgba(0, 0, 255, 0.5))' },
    });
    expect(p.colorsAt()).toEqual([
      { r: 255, g: 0, b: 0, a: 1 },
      { r: 127.5, g: 127.5, b: 255, a: 1 },
    ]);
  });

  it('reports unknown pixels (null) for url() images unless an opaque layer covers them', () => {
    expect(page({ body: { backgroundImage: 'url("https://x.example/a.png")' } }).colorsAt()).toBe(
      null,
    );
    expect(page({ html: { backgroundImage: 'url("a.png")' } }).colorsAt()).toBe(null);
    const covered = page({
      body: { backgroundImage: 'url("a.png")' },
      chain: [{ backgroundColor: 'rgb(1, 2, 3)' }],
    });
    expect(covered.colorsAt()).toEqual([{ r: 1, g: 2, b: 3, a: 1 }]);
  });

  it('follows a dark colour scheme for the UA canvas', () => {
    const dark = { r: 18, g: 18, b: 18, a: 1 };
    expect(page({ meta: 'dark' }).colorsAt()).toEqual([dark]);
    expect(page({ html: { colorScheme: 'dark' } }).colorsAt()).toEqual([dark]);
    expect(page({ meta: 'light dark' }).colorsAt()).toEqual([WHITE]);
  });

  it('computes the canvas once and reuses it', () => {
    const p = page({ chain: [{}, {}] });
    p.colorsAt();
    const reads = p.styleReads();
    expect(p.colorsAt()).toEqual([WHITE]);
    expect(p.colorsAt(p.body)).toEqual([WHITE]);
    expect(p.styleReads()).toBe(reads);
  });
});

describe('PageModel.lowContrast', () => {
  const obs = (color: string, opacity = 1) =>
    ({ color, opacity }) as Parameters<PageModel['lowContrast']>[0];

  it('flags text in the colour of a composited background, not readable text', () => {
    const p = page({
      chain: [{ backgroundColor: 'rgb(0, 0, 0)' }, { backgroundColor: 'rgba(255, 255, 255, 0.5)' }],
    });
    const below = p.colorsAt();
    expect(p.model.lowContrast(obs('rgb(128, 128, 128)'), below, 1.5)).toBe(true);
    expect(p.model.lowContrast(obs('rgb(0, 0, 0)'), below, 1.5)).toBe(false);
    expect(p.model.lowContrast(obs('rgb(0, 0, 0)', 0.05), below, 1.5)).toBe(true);
  });

  it('never flags text over unknown pixels', () => {
    const p = page({ body: { backgroundImage: 'url("a.png")' } });
    expect(p.model.lowContrast(obs('rgb(255, 255, 255)'), p.colorsAt(), 1.5)).toBe(false);
  });
});
