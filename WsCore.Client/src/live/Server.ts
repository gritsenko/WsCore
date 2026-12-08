/**
 * Where a game's live socket goes: `?server=` (tests), else the server the build was made for
 * (`LIVE_SERVER` at build time — a whole `…/live/{slug}` address or just the server, to which
 * `/live/{slug}` is added), else this machine's dev server or production.
 */
export function liveServerUrl(
  slug: string,
  query: URLSearchParams,
  built: string = __LIVE_SERVER__,
  dev: boolean = import.meta.env.DEV,
  host: string = typeof location === 'undefined' ? '' : location.hostname
): string {
  const given = query.get('server');
  if (given) return given;
  if (built)
    return /\/live\/[^/]+$/.test(built) ? built : `${built.replace(/\/+$/, '')}/live/${slug}`;
  return dev
    ? `ws://${host || 'localhost'}:5000/live/${slug}`
    : `wss://tox.gritsenko.biz/live/${slug}`;
}
