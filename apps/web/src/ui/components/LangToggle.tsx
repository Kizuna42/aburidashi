import type { Lang } from '@aburidashi/core';
import { useT } from '../../i18n';
import { lang, setLang } from '../../state/store';

const OPTIONS: { value: Lang; label: string; name: string }[] = [
  { value: 'ja', label: 'JA', name: '日本語' },
  { value: 'en', label: 'EN', name: 'English' },
];

export function LangToggle() {
  const t = useT();
  return (
    <fieldset class="lang-toggle">
      <legend class="sr-only">{t.nav.language}</legend>
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          class="lang-toggle__btn"
          aria-pressed={lang.value === o.value}
          lang={o.value}
          title={o.name}
          onClick={() => setLang(o.value)}
        >
          <span aria-hidden="true">{o.label}</span>
          <span class="sr-only">{o.name}</span>
        </button>
      ))}
    </fieldset>
  );
}
