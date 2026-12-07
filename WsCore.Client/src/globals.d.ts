/** The app version from package.json (vite.config.ts `define`). */
declare const __APP_VERSION__: string;
/** Identifies this build; differs from /version.json once a newer build is deployed. */
declare const __APP_BUILD__: string;
/** Voxel Mechs: the game server's live socket URL baked into the build (`LIVE_SERVER`; empty = the default). */
declare const __LIVE_SERVER__: string;
