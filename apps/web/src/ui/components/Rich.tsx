import type { ComponentChildren } from 'preact';

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`)/g;

/** Renders a dictionary string with **strong** and `code` spans. */
export function Rich({ text }: { text: string }) {
  const out: ComponentChildren[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const token = m[0];
    if (token.startsWith('**')) out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else out.push(<code key={key++}>{token.slice(1, -1)}</code>);
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
