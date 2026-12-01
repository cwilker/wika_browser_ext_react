import { canonicalPageUrl } from './page-identity';

/** Page identity v1, shared with the runtime/core fixture corpus. Never strip queries or slashes. */
export function normalizeUrl(input: string): string | null {
  try { return canonicalPageUrl(input.split('#', 1)[0]!); } catch { return null; }
}
