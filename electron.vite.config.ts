import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  main: {
    build: {
      // The root manifest lists only packages loaded from disk at runtime.
      // Source dependencies live in apps/desktop and are bundled by default.
      externalizeDeps: true, outDir: 'out/main',
      rollupOptions: { input: { index: resolve('apps/desktop/src/main/index.ts'), cli: resolve('apps/desktop/src/main/cli.ts') } },
    },
  },
  preload: {
    build: { externalizeDeps: false, outDir: 'out/preload', rollupOptions: { input: { index: resolve('apps/desktop/src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } },
  },
  renderer: {
    root: 'apps/desktop', publicDir: '../../public', base: '/',
    resolve: { alias: { '@': resolve('apps/desktop/src/renderer') } },
    plugins: [react(), tailwindcss()],
    build: { copyPublicDir: false, outDir: resolve('out/renderer'), rollupOptions: { input: resolve('apps/desktop/index.html') } },
    worker: { format: 'es' },
  },
});
