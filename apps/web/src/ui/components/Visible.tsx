import { useT } from '../../i18n';
import { codepointName, hex, splitInvisible } from '../text/invisible';

/** One collapsed run of invisible code points, e.g. ⟦U+E0041…⟧×52. */
export function InvisibleChip({
  codepoints,
  tone = 'alert',
}: {
  codepoints: number[];
  tone?: 'alert' | 'quiet';
}) {
  const t = useT();
  const first = codepoints[0] ?? 0;
  const label = hex(first);
  const name = codepointName(first);
  const n = codepoints.length;
  const title = codepoints
    .slice(0, 16)
    .map((cp) => {
      const nm = codepointName(cp);
      return nm ? `${hex(cp)} ${nm}` : hex(cp);
    })
    .join('\n');
  return (
    <span
      class={`chip-invisible chip-invisible--${tone}`}
      title={n > 16 ? `${title}\n…` : title}
      role="img"
      aria-label={t.xray.invisibleChip(n, name ? `${label} ${name}` : label)}
    >
      <span aria-hidden="true">
        ⟦{label}
        {n > 1 ? '…' : name && !name.startsWith('TAG') ? ` ${name}` : ''}⟧
        {n > 1 && <span class="chip-invisible__count">×{n}</span>}
      </span>
    </span>
  );
}

/** Text with every invisible run replaced by a chip, so what the AI reads becomes visible. */
export function Visible({ text, tone }: { text: string; tone?: 'alert' | 'quiet' }) {
  const pieces = splitInvisible(text);
  return (
    <>
      {pieces.map((p, i) =>
        p.kind === 'text' ? (
          p.text
        ) : (
          <InvisibleChip key={i} codepoints={p.codepoints} tone={tone} />
        ),
      )}
    </>
  );
}
