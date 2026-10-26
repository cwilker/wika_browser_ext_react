const TRACKING_PARAMS = new Set(['fbclid', 'gclid']);
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };

/**
 * Likes and ownership are keyed by URL string on chain, so every client must
 * produce the same string for the same page.
 *
 * Rule: lowercase scheme and host, drop default ports, drop the fragment, drop
 * utm_* / fbclid / gclid query params, keep the path and remaining query, and
 * remove a trailing slash except on the root.
 *
 * OPEN QUESTION (spec): confirm this rule with the Wika chain team.
 *
 * Returns null for anything that is not an http(s) URL.
 */
export function normalizeUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;

  const params: [string, string][] = [];
  url.searchParams.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k.startsWith('utm_') || TRACKING_PARAMS.has(k)) return;
    params.push([key, value]);
  });

  let path = url.pathname;
  if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '') || '/';

  const port = url.port && url.port !== DEFAULT_PORTS[url.protocol] ? `:${url.port}` : '';
  const query = params.length ? `?${new URLSearchParams(params).toString()}` : '';
  // URL already lowercases scheme and host.
  return `${url.protocol}//${url.hostname}${port}${path}${query}`;
}
