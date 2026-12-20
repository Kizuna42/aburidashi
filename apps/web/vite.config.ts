import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';
import { preparePublic } from './scripts/copy-pdfjs.mjs';
import { SECURITY_HEADERS } from './scripts/security-headers.mjs';

/** Keeps public/pdfjs/ and public/_headers current before Vite indexes or copies the public dir. */
function publicAssets(): Plugin {
  return {
    name: 'aburidashi:public-assets',
    config() {
      preparePublic();
    },
  };
}

export default defineConfig({
  plugins: [preact(), publicAssets()],
  build: { target: 'es2023', sourcemap: false },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
  // Same CSP and headers as production (public/_headers), so E2E runs under the shipped policy.
  preview: { port: 4173, strictPort: true, headers: { ...SECURITY_HEADERS } },
});
