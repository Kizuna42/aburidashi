import { useLayoutEffect, useRef } from 'preact/hooks';
import { useT } from '../../i18n';
import { PATHS, route } from '../../state/router';
import { LangToggle } from './LangToggle';
import { LogoMark } from './LogoMark';
import { NetworkBadge } from './NetworkBadge';

export function Header() {
  const t = useT();
  const current = route.value;
  const header = useRef<HTMLElement>(null);

  // Language, zoom and narrow screens can wrap the header. Keep sticky controls below it.
  useLayoutEffect(() => {
    const el = header.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--header-h', `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--header-h');
    };
  }, []);

  return (
    <header ref={header} class="site-header">
      <div class="site-header__inner">
        <a href={PATHS.home} class="brand" aria-label={t.brand.homeLabel}>
          <LogoMark />
          <span class="brand__word">Aburidashi</span>
          <span class="brand__kana" lang="ja" aria-hidden="true">
            {t.brand.kana}
          </span>
        </a>
        <nav class="site-nav" aria-label={t.nav.primary}>
          <a href={PATHS.about} aria-current={current === 'about' ? 'page' : undefined}>
            {t.nav.about}
          </a>
          <a href={PATHS.coverage} aria-current={current === 'coverage' ? 'page' : undefined}>
            {t.nav.coverage}
          </a>
        </nav>
        <div class="site-header__tools">
          <NetworkBadge />
          <LangToggle />
        </div>
      </div>
    </header>
  );
}
