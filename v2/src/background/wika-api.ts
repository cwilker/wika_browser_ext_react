import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { StorageEntry } from '@polkadot/types/primitive/types';
import type { Codec } from '@polkadot/types/types';
import { WalletError } from '@/shared/errors';

/**
 * Hand-written types for the Wika pallets this extension uses. They stand in
 * for @polkadot/typegen output until it can be generated from chain metadata
 * (`npm run typegen` against a running node), and they check at runtime that
 * the connected chain actually has each pallet.
 */

type Unsub = () => void;
type Callback = (value: Codec) => void;

export interface Query0 {
  (): Promise<Codec>;
  (cb: Callback): Promise<Unsub>;
}
export interface Query1 {
  (a: string): Promise<Codec>;
  (a: string, cb: Callback): Promise<Unsub>;
  key(a: string): string;
  creator: StorageEntry;
}
export interface Query2 {
  (a: string, b: string): Promise<Codec>;
  (a: string, b: string, cb: Callback): Promise<Unsub>;
  key(a: string, b: string): string;
  creator: StorageEntry;
}

type TxFn = (...args: unknown[]) => SubmittableExtrinsic<'promise'>;

/** Storage and calls as declared in wika_node (randombishop/wika_node, pallets/likes and pallets/owners). */
export type WikaQuery = {
  system: { account: Query1 };
  likes: { likePrice: Query0; urls: Query1; likes: Query2 };
  owners: { requestPrice: Query0; owners: Query1; requests: Query1; results: Query1 };
};

export type WikaTx = {
  likes: { like: TxFn };
  owners: { requestUrlCheck: TxFn };
  balances: { transferKeepAlive: TxFn };
};

function check(root: Record<string, Record<string, unknown> | undefined>, section: string, method: string): void {
  if (typeof root[section]?.[method] !== 'function') {
    throw new WalletError('CHAIN_UNAVAILABLE', `This network does not support ${section}.${method}`);
  }
}

export function wikaQuery(api: ApiPromise): WikaQuery {
  const q = api.query as unknown as Record<string, Record<string, unknown> | undefined>;
  check(q, 'system', 'account');
  check(q, 'likes', 'likePrice');
  check(q, 'owners', 'owners');
  return api.query as unknown as WikaQuery;
}

export function wikaTx(api: ApiPromise): WikaTx {
  const t = api.tx as unknown as Record<string, Record<string, unknown> | undefined>;
  check(t, 'likes', 'like');
  check(t, 'owners', 'requestUrlCheck');
  check(t, 'balances', 'transferKeepAlive');
  return api.tx as unknown as WikaTx;
}
