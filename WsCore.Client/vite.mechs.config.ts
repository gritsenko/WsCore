import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./src/mechs/', import.meta.url)),
  base: './',
  build: {
    outDir: '../../dist-mechs/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
  },
});
