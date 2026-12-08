import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./src/city/', import.meta.url)),
  base: './',
  // The game server the build talks to: `LIVE_SERVER=wss://host npm run build:city`
  // (empty = production, or :5000 in dev — see live/Server.ts).
  define: { __LIVE_SERVER__: JSON.stringify(process.env.LIVE_SERVER ?? '') },
  build: {
    outDir: '../../dist-city/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
  },
});
