/** out.push(...items) without its limit: a call with more than about 100,000 arguments overflows the stack. */
export function append<T>(out: T[], items: readonly T[]): void {
  for (const item of items) out.push(item);
}
