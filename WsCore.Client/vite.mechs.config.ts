import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./src/mechs/', import.meta.url)),
  base: './',
  // The game server the build talks to: `LIVE_SERVER=wss://…/live/voxel-mechs npm run build:mechs`
  // (empty = production, or :5000 in dev — see liveServerUrl).
  define: { __LIVE_SERVER__: JSON.stringify(process.env.LIVE_SERVER ?? '') },
  build: {
    outDir: '../../dist-mechs/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700,
  },
});
