/** out.push(...items) without its limit: a call with more than about 100,000 arguments overflows the stack. */
export function append<T>(out: T[], items: readonly T[]): void {
  for (const item of items) out.push(item);
}

/** Keep insertion order without copying the whole group for each new entry. */
export function appendToGroup<K, T>(groups: Map<K, T[]>, key: K, item: T): void {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}
