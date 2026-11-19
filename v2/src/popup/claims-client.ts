import { type WikaClaimsApi, type WalletAdapter } from '@wika/core';
import { decodeAddress } from '@polkadot/util-crypto';
import { u8aEq } from '@polkadot/util';
import { decodeClaims, encodeAction } from '@/shared/claims';
import type { AccountMeta } from '@/shared/types';
import { client } from '@/ui/client';

/** No keys or actual signing reach the popup. The final review invokes native background signing. */
export function nativeClaimAdapter(
  account: AccountMeta,
  genesisHash: string,
): { claims: WikaClaimsApi; wallet: WalletAdapter } {
  const context = { accountId: account.id, genesisHash };
  const claims: WikaClaimsApi = {
    genesisHash,
    isSameAccount: (a, b) => {
      try {
        return u8aEq(decodeAddress(a), decodeAddress(b));
      } catch {
        return false;
      }
    },
    recover:async input=>decodeClaims(await client.request('claims.recover',{...context,url:input.target})),
    getNetwork: async () => decodeClaims(await client.request('claims.network', {})),
    getPage: async (url) => decodeClaims(await client.request('claims.page', { url })),
    getPeriod: async (url, period) =>
      decodeClaims(await client.request('claims.period', { url, period: String(period) })),
    createProof: async (_account, _signer, url) =>
      decodeClaims(await client.request('claims.proof', { ...context, url })),
    quote: async (_address, action) =>
      decodeClaims(await client.request('claims.quote', { ...context, action: encodeAction(action) })),
    submit: async (_account, _signer, action, options) => {
      if (options?.signal?.aborted) throw new Error('Cancelled before submission');
      if (options?.maxTotal === undefined) throw new Error('Review fees before submission');
      await options.beforeSign?.();
      return decodeClaims(
        await client.request('claims.submit', {
          ...context,
          action: encodeAction(action),
          maxTotal: String(options.maxTotal),
        }),
      );
    },
  };
  return {
    claims,
    wallet: {
      connect: async () => [{ address: account.address, name: account.name, source: 'wika-native', genesisHash }],
      getSigner: async () => ({}),
    },
  };
}
