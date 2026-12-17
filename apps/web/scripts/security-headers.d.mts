export declare const CONTENT_SECURITY_POLICY: string;
export declare const SECURITY_HEADERS: Readonly<{
  'Content-Security-Policy': string;
  'Referrer-Policy': string;
  'X-Content-Type-Options': string;
  'Permissions-Policy': string;
}>;
export declare function renderHeadersFile(): string;
