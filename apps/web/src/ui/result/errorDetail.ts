/**
 * The technical detail of a scan error, made fit to show: parser messages can carry URLs (jszip points at its
 * own documentation). Those are dropped, along with the "see …" phrase around them, and whitespace is folded.
 */
export function cleanErrorDetail(detail: string): string {
  return detail
    .replace(/(?:[,;:]?\s*(?:if it is,\s*)?see\s+)?(?:https?|ftp):\/\/[^\s)]+/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([).,:;])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
