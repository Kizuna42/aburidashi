import { describe, expect, it } from 'vitest';
import { cleanErrorDetail } from './errorDetail';

describe('cleanErrorDetail', () => {
  it('drops the jszip documentation URL and its "see" phrase', () => {
    const raw =
      "Not a valid DOCX file: the ZIP container could not be read (Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html)";
    const out = cleanErrorDetail(raw);
    expect(out).not.toMatch(/https?:|stuk\.github/);
    expect(out).toContain("Can't find end of central directory");
    expect(out.endsWith(')')).toBe(true);
  });

  it('leaves a message without URLs as it is', () => {
    expect(cleanErrorDetail('broken.pdf: could not be parsed (Invalid PDF structure.)')).toBe(
      'broken.pdf: could not be parsed (Invalid PDF structure.)',
    );
  });

  it('removes an empty pair of parentheses left by a lone URL', () => {
    expect(cleanErrorDetail('failed (https://example.com/x)')).toBe('failed');
  });
});
