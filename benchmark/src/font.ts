import { readAsset } from './assets.ts';

/** The parts of a TrueType file that a PDF needs: character map, advances and metrics. */
export class Font {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly ascent: number;
  readonly descent: number;
  readonly bbox: number[];
  private readonly view: DataView;
  private readonly tables = new Map<string, number>();
  private readonly gids = new Map<number, number>();
  private readonly unitsPerEm: number;
  private readonly longMetrics: number;

  constructor(file: string, name: string) {
    this.bytes = readAsset(file);
    this.name = name;
    const v = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.view = v;
    for (let i = 0; i < v.getUint16(4); i++) {
      const at = 12 + i * 16;
      const tag = String.fromCharCode(...this.bytes.subarray(at, at + 4));
      this.tables.set(tag, v.getUint32(at + 8));
    }
    const head = this.table('head');
    const hhea = this.table('hhea');
    this.unitsPerEm = v.getUint16(head + 18);
    this.bbox = [36, 38, 40, 42].map((o) => this.scale(v.getInt16(head + o)));
    this.ascent = this.scale(v.getInt16(hhea + 4));
    this.descent = this.scale(v.getInt16(hhea + 6));
    this.longMetrics = v.getUint16(hhea + 34);
    this.readCmap(this.table('cmap'));
  }

  gid(char: string): number {
    const gid = this.gids.get(char.codePointAt(0) ?? 0);
    if (!gid) throw new Error(`${this.name} has no glyph for "${char}": run build-assets.ts`);
    return gid;
  }

  /** Advance in 1/1000 em. */
  advance(gid: number): number {
    const i = Math.min(gid, this.longMetrics - 1);
    return this.scale(this.view.getUint16(this.table('hmtx') + i * 4));
  }

  private scale(units: number): number {
    return Math.round((units * 1000) / this.unitsPerEm);
  }

  private table(tag: string): number {
    const offset = this.tables.get(tag);
    if (offset === undefined) throw new Error(`${this.name} has no ${tag} table`);
    return offset;
  }

  private readCmap(cmap: number): void {
    const v = this.view;
    for (let i = 0; i < v.getUint16(cmap + 2); i++) {
      const sub = cmap + v.getUint32(cmap + 4 + i * 8 + 4);
      const format = v.getUint16(sub);
      if (format === 12) {
        for (let g = 0; g < v.getUint32(sub + 12); g++) {
          const at = sub + 16 + g * 12;
          const first = v.getUint32(at);
          for (let c = first; c <= v.getUint32(at + 4); c++) {
            this.gids.set(c, v.getUint32(at + 8) + c - first);
          }
        }
      } else if (format === 4) {
        const segments = v.getUint16(sub + 6) / 2;
        for (let s = 0; s < segments; s++) {
          const end = v.getUint16(sub + 14 + s * 2);
          const start = v.getUint16(sub + 16 + (segments + s) * 2);
          const delta = v.getUint16(sub + 16 + (segments * 2 + s) * 2);
          const rangeAt = sub + 16 + (segments * 3 + s) * 2;
          const range = v.getUint16(rangeAt);
          for (let c = start; c <= end && c !== 0xffff; c++) {
            const raw = range === 0 ? c : v.getUint16(rangeAt + range + (c - start) * 2);
            if (range === 0 || raw !== 0) this.gids.set(c, (raw + delta) & 0xffff);
          }
        }
      }
    }
  }
}

export const FONTS = {
  en: () => new Font('sans-en.ttf', 'BenchSansEN'),
  ja: () => new Font('sans-ja.ttf', 'BenchSansJA'),
};
