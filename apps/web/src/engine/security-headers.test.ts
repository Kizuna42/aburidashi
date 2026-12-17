import { describe, expect, it } from 'vitest';
import { renderHeadersFile, SECURITY_HEADERS } from '../../scripts/security-headers.mjs';

/** Parses the Cloudflare _headers format: a path line, then indented "Name: value" lines. */
function parseHeaders(text: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      current = new Map();
      out.set(line.trim(), current);
      continue;
    }
    const at = line.indexOf(':');
    current?.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  return out;
}

describe('security headers', () => {
  const all = parseHeaders(renderHeadersFile()).get('/*');

  it('ships every header of SECURITY_HEADERS on every path', () => {
    expect(all && Object.fromEntries(all)).toEqual({ ...SECURITY_HEADERS });
  });

  it('isolates the browsing context and pins HTTPS', () => {
    expect(all?.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(all?.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(all?.get('Strict-Transport-Security')).toMatch(/^max-age=\d{8,}/);
    expect(all?.get('X-Frame-Options')).toBe('DENY');
  });

  it('keeps the CSP closed to other origins, frames from data:/blob: included', () => {
    const csp = new Map(
      (all?.get('Content-Security-Policy') ?? '').split(';').map((d) => {
        const [name = '', ...values] = d.trim().split(/\s+/);
        return [name, values] as const;
      }),
    );
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('connect-src')).toEqual(["'self'"]);
    expect(csp.get('frame-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
  });

  it('turns off powerful features the app never uses', () => {
    const policy = all?.get('Permissions-Policy') ?? '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'usb', 'payment', 'serial']) {
      expect(policy).toContain(`${feature}=()`);
    }
  });
});
