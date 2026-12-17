import type { Finding } from '../types';
import type { PdfMetadataInput } from './types';

/**
 * Text that a PDF carries outside the visible page: info dictionary (Title, Subject, Keywords, Author, Creator,
 * Producer, custom keys), XMP packet text nodes, and annotation /Contents. Each non-empty field becomes a finding
 * ('metadata' or 'annotation', hiddenness 'possible') ONLY when it has phrase hits or invisible characters, or is
 * longer than 200 characters; ordinary titles/authors are not findings.
 */
export function scanPdfMetadata(input: PdfMetadataInput, idFactory: () => string): Finding[] {
  throw new Error('not implemented');
}
