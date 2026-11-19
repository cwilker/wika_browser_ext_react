import { canonicalPageUrl } from '@wika/core';
/** Browser-owned tab/frame data only. Fragment carries UI state, never page identity. */
export function requireHostContext(source: string, context: { frameId?: number; tabId?: number }, documentUrl?: string): void {
  if (context.frameId !== 0 || context.tabId === undefined) throw new Error('Signed referrals require a top-level host page.');
  if (!documentUrl || canonicalPageUrl(documentUrl.split('#',1)[0]!) !== source)
    throw new Error('Referral source must match the current host page.');
}
