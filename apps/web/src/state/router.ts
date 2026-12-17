import { signal } from '@preact/signals';

export type Route = 'home' | 'about' | 'coverage' | 'not-found';

const ROUTES: Readonly<Record<string, Route>> = {
  '/': 'home',
  '/about': 'about',
  '/coverage': 'coverage',
};

export const PATHS: Readonly<Record<Exclude<Route, 'not-found'>, string>> = {
  home: '/',
  about: '/about',
  coverage: '/coverage',
};

function match(pathname: string): Route {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return ROUTES[trimmed] ?? 'not-found';
}

export const route = signal<Route>(
  typeof location === 'undefined' ? 'home' : match(location.pathname),
);

/** Counts client-side navigations so the shell can move focus only after one (not on first load). */
export const navCount = signal(0);

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  const url = new URL(to, location.href);
  const next = match(url.pathname);
  if (url.pathname + url.hash !== location.pathname + location.hash) {
    if (opts.replace) history.replaceState(null, '', url.pathname + url.hash);
    else history.pushState(null, '', url.pathname + url.hash);
  }
  route.value = next;
  navCount.value++;
  if (url.hash) {
    requestAnimationFrame(() => document.getElementById(url.hash.slice(1))?.scrollIntoView());
  } else {
    window.scrollTo({ top: 0 });
  }
}

function onClick(e: MouseEvent): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || a.target || a.hasAttribute('download') || a.getAttribute('rel')?.includes('external'))
    return;
  const href = a.getAttribute('href');
  if (!href || href.startsWith('#')) return;
  const url = new URL(href, location.href);
  if (url.origin !== location.origin || match(url.pathname) === 'not-found') return;
  e.preventDefault();
  navigate(url.pathname + url.hash);
}

/** Intercepts same-origin link clicks and back/forward. Returns a disposer. */
export function startRouter(): () => void {
  const onPop = () => {
    route.value = match(location.pathname);
    navCount.value++;
  };
  document.addEventListener('click', onClick);
  window.addEventListener('popstate', onPop);
  return () => {
    document.removeEventListener('click', onClick);
    window.removeEventListener('popstate', onPop);
  };
}
