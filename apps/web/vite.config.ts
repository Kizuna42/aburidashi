import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [preact()],
  build: { target: 'es2023', sourcemap: true },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
});
