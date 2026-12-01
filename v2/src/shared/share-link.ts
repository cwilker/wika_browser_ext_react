import {compactPersonalShareToken,expandCompactPersonalShareToken} from '@wika/core/personal-transport';
const REFERRAL_PREFIX = '#wika-ref=';
// Internal messages, cached entries and chain digests retain the original canonical SCALE token.
export const SHARE_TOKEN_PATTERN = /^0x(?:[0-9a-f]{2}){1,400}$/i;

export function directShareUrl(page: string, token: string): string | undefined {
  const url = new URL(page);
  if (!['http:', 'https:'].includes(url.protocol)) return undefined;
  if (page.includes('#') && !shareTokenFromUrl(page)) return undefined;
  const compact = compactPersonalShareToken(token);
  // Never rebind a signed authorization to another destination.
  if (expandCompactPersonalShareToken(compact, page.split('#', 1)[0]!) !== token.toLowerCase())
    throw new Error('The share destination does not match this page.');
  url.hash = REFERRAL_PREFIX + compact;
  return url.href;
}

/** Even malformed referral tags must block automatic likes and require explicit review. */
export function hasReferralTag(page?: string | null): boolean {
  const start = page?.indexOf('#') ?? -1;
  return start >= 0 && page!.slice(start).startsWith(REFERRAL_PREFIX);
}

export function shareTokenFromUrl(page?: string | null): string | undefined {
  if (!page || !hasReferralTag(page)) return undefined;
  const start = page.indexOf('#'), token = page.slice(start + REFERRAL_PREFIX.length);
  if (SHARE_TOKEN_PATTERN.test(token)) return token.toLowerCase();
  try {
    return expandCompactPersonalShareToken(token, page.slice(0, start));
  } catch { return undefined; }
}

export const sharedLikeReviewKey = (tabId: number) => `sharedLikeReview:${tabId}` as const;
