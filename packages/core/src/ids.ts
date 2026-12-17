/** Creates ids like 'pdf-1', 'pdf-2'. One factory per scan part keeps ids unique. */
export function makeIdFactory(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}
