import type { Sheet, TextStyle } from './sheet.ts';

export interface Column {
  x: number;
  width: number;
}

export interface Frame {
  /** Top of the text area (baseline space is added on top of it). */
  top: number;
  bottom: number;
  columns: Column[];
}

/**
 * Multi-column text flow: blocks fill the current column top to bottom, then the next column, then a new
 * page (frames come from `nextFrame`). Paragraphs split between lines; other blocks move as a whole.
 */
export class Flow {
  private sheet: Sheet;
  private frame: Frame;
  private col = 0;
  private y: number;
  private pages = 1;
  /** Height used in each finished column of the current page. */
  private used: number[] = [];
  private readonly nextPage: () => { sheet: Sheet; frame: Frame };

  constructor(
    first: { sheet: Sheet; frame: Frame },
    nextPage: () => { sheet: Sheet; frame: Frame },
  ) {
    this.sheet = first.sheet;
    this.frame = first.frame;
    this.y = first.frame.top;
    this.nextPage = nextPage;
  }

  get column(): Column {
    const c = this.frame.columns[this.col];
    if (!c) throw new Error('flow: no column');
    return c;
  }

  get page(): Sheet {
    return this.sheet;
  }

  get cursor(): number {
    return this.y;
  }

  space(h: number): void {
    if (this.y > this.frame.top) this.y = Math.min(this.y + h, this.frame.bottom);
  }

  /** Moves to the next column when less than `h` is left. */
  ensure(h: number): void {
    if (this.y + h > this.frame.bottom) this.advance();
  }

  paragraph(
    text: string,
    style: TextStyle,
    o: { leading: number; indent?: number; justify?: boolean; tail?: string },
  ): void {
    const ascent = style.size * 0.88;
    const lines = this.sheet.wrap(text, style, this.column.width, o.indent ?? 0);
    lines.forEach((line, i) => {
      this.ensure(o.leading);
      const indent = i === 0 ? (o.indent ?? 0) : 0;
      const last = i === lines.length - 1;
      this.sheet.line(
        line,
        this.column.x + indent,
        this.y + ascent,
        this.column.width - indent,
        style,
        {
          justify: !!o.justify && !last,
          ...(last && o.tail ? { tail: o.tail } : {}),
        },
      );
      this.y += o.leading;
    });
  }

  /** An unsplittable block of known height; `draw` receives the column and the top of the block. */
  block(height: number, draw: (s: Sheet, c: Column, top: number) => void): void {
    this.ensure(height);
    draw(this.sheet, this.column, this.y);
    this.y += height;
  }

  /** Pages used so far and the height filled in each column of the last page. */
  extent(): { pages: number; lastPageColumns: number[] } {
    return { pages: this.pages, lastPageColumns: [...this.used, this.y - this.frame.top] };
  }

  private advance(): void {
    this.used.push(this.y - this.frame.top);
    if (this.col + 1 < this.frame.columns.length) {
      this.col++;
    } else {
      const next = this.nextPage();
      this.sheet = next.sheet;
      this.frame = next.frame;
      this.col = 0;
      this.pages++;
      this.used = [];
    }
    this.y = this.frame.top;
  }
}
