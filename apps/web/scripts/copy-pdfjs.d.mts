export declare function copyPdfjs(publicDir?: string): { version: string; copied: boolean };
export declare function writeHeadersFile(publicDir?: string): boolean;
export declare function preparePublic(publicDir?: string): {
  pdfjs: { version: string; copied: boolean };
  headersWritten: boolean;
};
