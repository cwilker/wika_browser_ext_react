import { browser } from 'wxt/browser';
import { DISCOVERY_FETCH_REQUEST, discoveryRequest, type DiscoveryFetch } from '@/shared/discovery-transport';
import { WalletError } from '@/shared/errors';

export function discoveryOrigin(): string {
  const configured = import.meta.env.WXT_DISCOVERY_URL;
  if (!configured || new URL(configured).protocol !== 'https:') throw new WalletError('INVALID', 'Discovery is not configured for this wallet build.');
  return new URL(configured).origin;
}
export async function discoveryFetch(input: DiscoveryFetch): Promise<unknown> {
  const origin = discoveryOrigin();
  const { path, init } = discoveryRequest(input);
  let result: { status: number; body: unknown } | undefined;
  try {
    const response = await fetch(origin + path, { ...init, signal: AbortSignal.timeout(10000) });
    const text = await response.text();
    if (text.length > 600000) throw new Error('Response too large');
    result = { status: response.status, body: JSON.parse(text) };
  } catch { /* A local certificate exception can be available to an open Discovery tab. */ }
  if (!result) {
    const url = new URL(origin);
    const tabs = await browser.tabs.query({ url: url.protocol + '//' + url.hostname + '/*' });
    for (const tab of tabs) {
      if (tab.id === undefined || !tab.url || new URL(tab.url).origin !== origin) continue;
      const value: unknown = await browser.tabs.sendMessage(tab.id, { kind: DISCOVERY_FETCH_REQUEST, input }, { frameId: 0 }).catch(() => null);
      if (value && typeof value === 'object' && 'status' in value && typeof value.status === 'number' && 'body' in value) {
        result = { status: value.status, body: value.body }; break;
      }
    }
  }
  if (!result) throw new WalletError('INVALID', 'Could not reach the comment service. Check that Discovery is running and its HTTPS certificate is trusted by this browser. On the LAN testnet, install the local certificate and restart Chrome, then retry.', { reason: 'discovery-unreachable' });
  if (result.status < 200 || result.status >= 300) {
    const body = result.body;
    throw new WalletError('INVALID', body && typeof body === 'object' && 'message' in body && typeof body.message === 'string' ? body.message : 'Discovery is temporarily unavailable.');
  }
  return result.body;
}
