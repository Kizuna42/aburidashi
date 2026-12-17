import type { PartialScan, Settings } from '@aburidashi/core';
import { DEFAULT_SETTINGS } from '@aburidashi/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './hash';
import { detectKind, MAX_FILE_BYTES, type ScanError, scanFile } from './index';

/** Engine stand-ins: these tests cover dispatch, decoding, progress and errors, not the detectors. */
const fake = vi.hoisted(() => {
  const textCalls: { text: string; syntax: string }[] = [];
  const htmlSeen: string[] = [];
  const pdf: { error: unknown } = { error: undefined };
  const textView = (
    text: string,
    syntax: 'plain' | 'markdown' | 'html' | 'docx',
  ): PartialScan['view'] => ({ kind: 'text', text, marks: [], syntax });
  return {
    textCalls,
    htmlSeen,
    pdf,
    scanTextLike(text: string, syntax: 'plain' | 'markdown'): PartialScan {
      textCalls.push({ text, syntax });
      return {
        kind: syntax === 'markdown' ? 'md' : 'txt',
        findings: [],
        aiText: [{ text, hidden: false, findingIds: [] }],
        coverage: [
          { check: 'unicode', status: 'done' },
          { check: 'phrases', status: 'done' },
        ],
        view: textView(text, syntax),
      };
    },
    async scanDocx(bytes: Uint8Array): Promise<PartialScan> {
      if (bytes.length < 30) throw new Error('End of central directory not found');
      return {
        kind: 'docx',
        findings: [],
        aiText: [],
        coverage: [{ check: 'docx-runs', status: 'done' }],
        view: textView('', 'docx'),
      };
    },
    async scanHtml(html: string, _opts: { settings: Settings }): Promise<PartialScan> {
      htmlSeen.push(html);
      return {
        kind: 'html',
        findings: [],
        aiText: [{ text: html, hidden: false, findingIds: [] }],
        coverage: [
          { check: 'unicode', status: 'done' },
          { check: 'html-source', status: 'done' },
        ],
        view: textView(html, 'html'),
      };
    },
    async scanPdf(
      _bytes: Uint8Array,
      opts: { onProgress?: (p: { stage?: string; page?: number; pages?: number }) => void },
    ): Promise<PartialScan> {
      opts.onProgress?.({ stage: 'render', page: 1, pages: 2 });
      opts.onProgress?.({ page: 2, pages: 2 });
      opts.onProgress?.({ stage: 'weird' });
      if (pdf.error) throw pdf.error;
      return {
        kind: 'pdf',
        findings: [],
        aiText: [{ text: 'hello world', hidden: false, findingIds: [] }],
        coverage: [{ check: 'unicode', status: 'done' }],
        view: { kind: 'pages', pages: [] },
      };
    },
  };
});

vi.mock('@aburidashi/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@aburidashi/core')>()),
  scanTextLike: fake.scanTextLike,
  scanDocx: fake.scanDocx,
}));
// The DOCX engine may also be loaded lazily from its own entry point.
vi.mock('@aburidashi/core/docx', () => ({ scanDocx: fake.scanDocx }));
vi.mock('./html', () => ({ scanHtml: fake.scanHtml }));
vi.mock('./pdf', () => ({ scanPdf: fake.scanPdf }));

const enc = (s: string) => new TextEncoder().encode(s);
const opts = { settings: DEFAULT_SETTINGS };
const IDEOGRAPHIC_SPACE = '\u{3000}';
const REPLACEMENT = '\u{FFFD}';

/** A stored (uncompressed) ZIP with empty entries; detectKind reads only the central directory. */
function zip(names: readonly string[]): Uint8Array {
  const out: number[] = [];
  const central: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (a: number[], v: number) => {
    u16(a, v & 0xffff);
    u16(a, v >>> 16);
  };
  for (const name of names) {
    const bytes = [...enc(name)];
    const offset = out.length;
    u32(out, 0x04034b50);
    for (const v of [20, 0, 0, 0, 0]) u16(out, v); // version, flags, method, time, date
    for (const v of [0, 0, 0]) u32(out, v); // crc, sizes
    u16(out, bytes.length);
    u16(out, 0);
    out.push(...bytes);
    u32(central, 0x02014b50);
    for (const v of [20, 20, 0, 0, 0, 0]) u16(central, v); // versions, flags, method, time, date
    for (const v of [0, 0, 0]) u32(central, v); // crc, sizes
    for (const v of [bytes.length, 0, 0, 0, 0]) u16(central, v); // name, extra, comment, disk, attrs
    u32(central, 0); // external attrs
    u32(central, offset);
    central.push(...bytes);
  }
  const start = out.length;
  out.push(...central);
  u32(out, 0x06054b50);
  for (const v of [0, 0, names.length, names.length]) u16(out, v);
  u32(out, central.length);
  u32(out, start);
  u16(out, 0);
  return new Uint8Array(out);
}

async function failure(p: Promise<unknown>): Promise<ScanError> {
  try {
    await p;
  } catch (e) {
    return e as ScanError;
  }
  throw new Error('expected the scan to fail');
}

describe('detectKind', () => {
  it('trusts magic bytes before the name', () => {
    expect(detectKind('notes.txt', enc('%PDF-1.7\n...'))).toBe('pdf');
    expect(detectKind('proposal.bin', zip(['[Content_Types].xml', 'word/document.xml']))).toBe(
      'docx',
    );
    expect(detectKind('deck.pptx', zip(['[Content_Types].xml', 'ppt/presentation.xml']))).toBe(
      null,
    );
    expect(detectKind('fake.docx', zip(['a.txt']))).toBe(null);
    const many = zip([
      ...Array.from({ length: 300 }, (_, i) => `word/media/img${i}.png`),
      'word/document.xml',
    ]);
    expect(detectKind('x', many)).toBe('docx');
  });

  it('falls back to the name for an unreadable archive', () => {
    expect(detectKind('broken.docx', enc('PK\x03\x04garbage'))).toBe('docx');
    expect(detectKind('broken.zip', enc('PK\x03\x04garbage'))).toBe(null);
  });

  it('knows agent rule files and text formats by name', () => {
    const b = enc('hello');
    expect(detectKind('AGENTS.md', b)).toBe('md');
    expect(detectKind('skills/x/SKILL.md', b)).toBe('md');
    expect(detectKind('.cursor/rules/a.mdc', b)).toBe('md');
    expect(detectKind('C:\\Users\\a\\README.MARKDOWN', b)).toBe('md');
    expect(detectKind('.cursorrules', b)).toBe('txt');
    expect(detectKind('.mcp.json', b)).toBe('txt');
    expect(detectKind('config.YAML', b)).toBe('txt');
    expect(detectKind('pyproject.toml', b)).toBe('txt');
    expect(detectKind('llms.txt', b)).toBe('txt');
    expect(detectKind('page.HTM', b)).toBe('html');
    expect(detectKind('x.pdf', b)).toBe('pdf');
  });

  it('rejects unknown kinds', () => {
    const b = enc('hello');
    expect(detectKind('image.png', b)).toBe(null);
    expect(detectKind('README', b)).toBe(null);
    expect(detectKind('.env', b)).toBe(null);
    expect(detectKind('', new Uint8Array())).toBe(null);
  });
});

describe('scanFile', () => {
  beforeEach(() => {
    fake.textCalls.length = 0;
    fake.htmlSeen.length = 0;
    fake.pdf.error = undefined;
  });

  it('text: hashes the bytes, strips a UTF-8 BOM and records it', async () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('# AGENTS\nbody')]);
    const stages: string[] = [];
    const r = await scanFile(
      { name: 'AGENTS.md', bytes },
      { ...opts, onProgress: (p) => stages.push(p.stage) },
    );
    expect(fake.textCalls[0]).toEqual({ text: '# AGENTS\nbody', syntax: 'markdown' });
    expect(r.file).toEqual({
      name: 'AGENTS.md',
      size: bytes.length,
      kind: 'md',
      sha256: '5b1492654571c7d36f65e0f8b7907ffff6f2ef4cec9ff71a8bba2a07cbda2503',
    });
    expect(r.coverage[0]).toEqual({
      check: 'unicode',
      status: 'done',
      detail: 'utf-8 BOM removed',
    });
    expect(r.coverage[1]).toEqual({ check: 'phrases', status: 'done' });
    expect(r.schema).toBe('aburidashi.scan/v1');
    expect(stages).toEqual(['read', 'hash', 'parse', 'analyze', 'done']);
    expect(r.summary.totalChars).toBe(11);
  });

  it('text: decodes a UTF-16LE BOM', async () => {
    const r = await scanFile(
      { name: 'a.txt', bytes: new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x42, 0x30]) },
      opts,
    );
    expect(fake.textCalls[0]).toEqual({ text: 'Aあ', syntax: 'plain' });
    expect(r.coverage[0]?.detail).toBe('utf-16le BOM removed');
  });

  it('text: replaces invalid UTF-8 and says so; valid UTF-8 has no note', async () => {
    const r = await scanFile({ name: 'a.txt', bytes: new Uint8Array([0x61, 0xff, 0x62]) }, opts);
    expect(fake.textCalls[0]?.text).toBe(`a${REPLACEMENT}b`);
    expect(r.coverage[0]?.detail).toBe('invalid UTF-8 replaced with U+FFFD');
    const r2 = await scanFile(
      { name: 'a.txt', bytes: enc(`職務経歴書${IDEOGRAPHIC_SPACE}`) },
      opts,
    );
    expect(fake.textCalls[1]?.text).toBe(`職務経歴書${IDEOGRAPHIC_SPACE}`);
    expect(r2.coverage[0]).toEqual({ check: 'unicode', status: 'done' });
  });

  it('html: decodes the declared Shift_JIS when the bytes are not UTF-8', async () => {
    const head = enc('<html><head><meta charset="Shift_JIS"></head><body>');
    const bytes = new Uint8Array([...head, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]);
    const r = await scanFile({ name: 'p.html', bytes }, opts);
    expect(fake.htmlSeen.at(-1)).toBe('<html><head><meta charset="Shift_JIS"></head><body>日本語');
    expect(r.coverage[0]?.detail).toBe('decoded as shift_jis');
    expect(r.file.kind).toBe('html');
  });

  it('html: valid UTF-8 wins over a wrong declaration; a UTF-16 declaration means UTF-8', async () => {
    await scanFile({ name: 'p.html', bytes: enc('<meta charset="shift_jis">日本語') }, opts);
    expect(fake.htmlSeen.at(-1)).toBe('<meta charset="shift_jis">日本語');
    const bytes = new Uint8Array([...enc('<meta charset="utf-16">'), 0xff]);
    const r = await scanFile({ name: 'p.html', bytes }, opts);
    expect(fake.htmlSeen.at(-1)).toBe(`<meta charset="utf-16">${REPLACEMENT}`);
    expect(r.coverage[0]?.detail).toBe('invalid UTF-8 replaced with U+FFFD');
  });

  it('pdf: maps engine progress onto scan stages', async () => {
    const progress: unknown[] = [];
    const r = await scanFile(
      { name: 'x.pdf', bytes: enc('%PDF-1.4') },
      { ...opts, onProgress: (p) => progress.push(p) },
    );
    expect(r.file.kind).toBe('pdf');
    expect(progress).toEqual([
      { stage: 'read' },
      { stage: 'hash' },
      { stage: 'parse' },
      { stage: 'render', page: 1, pages: 2 },
      { stage: 'render', page: 2, pages: 2 },
      { stage: 'render' },
      { stage: 'done' },
    ]);
  });

  it('pdf: maps engine errors onto ScanError codes', async () => {
    const pdf = { name: 'x.pdf', bytes: enc('%PDF-1.4') };
    const broken = new Error('Invalid PDF structure');
    fake.pdf.error = broken;
    const e1 = await failure(scanFile(pdf, opts));
    expect(e1.name).toBe('ScanError');
    expect(e1.code).toBe('parse-failed');
    expect(e1.cause).toBe(broken);
    const password = new Error('need password');
    password.name = 'PasswordException';
    fake.pdf.error = password;
    expect((await failure(scanFile(pdf, opts))).code).toBe('unsupported');
    fake.pdf.error = new DOMException('aborted', 'AbortError');
    expect((await failure(scanFile(pdf, opts))).code).toBe('aborted');
  });

  it('docx: dispatches to the DOCX engine and maps its failure', async () => {
    const r = await scanFile({ name: 'p.docx', bytes: zip(['word/document.xml']) }, opts);
    expect(r.file.kind).toBe('docx');
    const e = await failure(scanFile({ name: 'p.docx', bytes: enc('PK\x03\x04xx') }, opts));
    expect(e.code).toBe('parse-failed');
  });

  it('rejects files over the size limit, unsupported kinds and aborted scans', async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    expect((await failure(scanFile({ name: 'a.txt', bytes: big }, opts))).code).toBe('too-large');
    const atLimit = new Uint8Array(MAX_FILE_BYTES);
    atLimit.set(enc('hi'));
    await expect(scanFile({ name: 'a.txt', bytes: atLimit }, opts)).resolves.toBeTruthy();
    expect((await failure(scanFile({ name: 'a.png', bytes: enc('x') }, opts))).code).toBe(
      'unsupported',
    );
    const controller = new AbortController();
    controller.abort();
    const aborted = scanFile(
      { name: 'a.txt', bytes: enc('x') },
      { ...opts, signal: controller.signal },
    );
    expect((await failure(aborted)).code).toBe('aborted');
  });
});

describe('sha256Hex', () => {
  it('hashes exactly the bytes of the view', async () => {
    const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(await sha256Hex(enc('abc'))).toBe(abc);
    expect(await sha256Hex(new Uint8Array([9, 9, ...enc('abc'), 9]).subarray(2, 5))).toBe(abc);
  });
});
