import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./src/city/', import.meta.url)),
  base: './',
  build: {
    outDir: '../../dist-city/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
  },
});
