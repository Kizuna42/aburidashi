import { ENGINE_VERSION } from '@aburidashi/core';
import { useT } from '../../i18n';
import { PATHS } from '../../state/router';
import { LogoMark } from './LogoMark';

export const REPO_URL = 'https://github.com/Kizuna42/aburidashi';

export function Footer() {
  const t = useT();
  return (
    <footer class="site-footer">
      <div class="site-footer__inner">
        <div class="site-footer__brand">
          <LogoMark size={22} />
          <span>
            <span class="brand__word">Aburidashi</span>
            <span class="site-footer__tagline">{t.brand.tagline}</span>
          </span>
        </div>
        <ul class="site-footer__links">
          <li>
            <a href={PATHS.about}>{t.nav.about}</a>
          </li>
          <li>
            <a href={PATHS.coverage}>{t.nav.coverage}</a>
          </li>
          <li>
            <a href={REPO_URL} rel="external noopener" target="_blank">
              {t.footer.source}
            </a>
          </li>
        </ul>
        <p class="site-footer__meta">
          <span class="site-footer__privacy">{t.footer.privacy}</span>
          <span>{t.footer.license}</span>
          <span>{t.footer.engine(ENGINE_VERSION)}</span>
        </p>
      </div>
    </footer>
  );
}
