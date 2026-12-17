export declare const CONTENT_SECURITY_POLICY: string;
export declare const PERMISSIONS_POLICY: string;
export declare const SECURITY_HEADERS: Readonly<{
  'Content-Security-Policy': string;
  'Referrer-Policy': string;
  'X-Content-Type-Options': string;
  'Permissions-Policy': string;
  'Cross-Origin-Opener-Policy': string;
  'Cross-Origin-Resource-Policy': string;
  'Strict-Transport-Security': string;
  'X-Frame-Options': string;
  'X-DNS-Prefetch-Control': string;
}>;
export declare function renderHeadersFile(): string;
