/**
 * Replaces every match of a global pattern that ends at a '>' ("<a", then anything up to '>'). Text after the last
 * '>' cannot match, so it is kept away from the pattern: each "<a" there would search to the end of the text,
 * which takes quadratic time when a hostile file holds thousands of them.
 */
export function replaceTags(text: string, pattern: RegExp, replacement: string): string {
  const end = text.lastIndexOf('>') + 1;
  return text.slice(0, end).replace(pattern, replacement) + text.slice(end);
}
