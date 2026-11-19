import {quoteEconomics} from "@wika/core";
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import { checkAddress, decodeAddress } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { decodeDispatchError, WalletError, type DispatchErrorLike } from '@/shared/errors';
import { formatAmount } from '@/shared/units';
import { normalizeUrl } from '@/shared/url';
import { MAX_URL_BYTES, type AccountId, type ActivityEntry, type Hex, type TxEstimate, type TxParams, type TxStatus } from '@/shared/types';
import { getAccount } from './accounts';
import { bus } from './bus';
import { chain, codecToString, decodeBalance } from './chain';
import { getPair } from './keyring';
import { getActivity, setLocal } from './storage';
import { wikaQuery, wikaTx } from './wika-api';

export const ACTIVITY_CAP = 200;
const CHAIN_TIMEOUT_MS = 10_000;

// ---- Activity log ----------------------------------------------------------

let writeQueue: Promise<unknown> = Promise.resolve();

/** Serialize read-modify-write cycles on the activity list. */
function withActivity<T>(fn: (list: ActivityEntry[]) => { list: ActivityEntry[]; result: T }): Promise<T> {
  const run = writeQueue.then(async () => {
    const { list, result } = fn(await getActivity());
    await setLocal({ activity: list.slice(0, ACTIVITY_CAP) });
    bus.emit('activity');
    return result;
  });
  writeQueue = run.catch(() => {});
  return run;
}

function upsert(entry: ActivityEntry): Promise<ActivityEntry> {
  return withActivity((list) => {
    const rest = list.filter((e) => e.id !== entry.id);
    return { list: [entry, ...rest].sort((a, b) => b.createdAt - a.createdAt), result: entry };
  });
}

function patch(id: string, changes: Partial<ActivityEntry>): Promise<ActivityEntry | undefined> {
  return withActivity((list) => {
    let updated: ActivityEntry | undefined;
    const next = list.map((e) => (e.id === id ? (updated = { ...e, ...changes, updatedAt: Date.now() }) : e));
    return { list: next, result: updated };
  });
}

export async function getEntry(id: string): Promise<ActivityEntry> {
  const entry = (await getActivity()).find((e) => e.id === id);
  if (!entry) throw new WalletError('NOT_FOUND', 'Transaction not found');
  return entry;
}

// ---- Building and validating -----------------------------------------------

async function api(): Promise<ApiPromise> {
  try {
    return await chain.ready(CHAIN_TIMEOUT_MS);
  } catch {
    throw new WalletError('CHAIN_UNAVAILABLE', 'The network is unreachable. Check the connection and try again.');
  }
}

/** Validate and canonicalize params; the background never trusts the popup's checks. */
export function validateParams(params: TxParams, ss58Prefix: number): TxParams {
  switch (params.kind) {
    case 'like':
    case 'claim': {
      const url = canonicalUrl(params.url);
      if (params.kind === 'claim') return { kind: 'claim', url };
      const referrerUrl = params.referrerUrl?.trim() ? canonicalUrl(params.referrerUrl) : undefined;
      return { kind: 'like', url, count: params.count, referrerUrl, ...(params.economicTerms?{economicTerms:params.economicTerms}:{}) };
    }
    case 'send': {
      validateAddress(params.to, ss58Prefix);
      if (BigInt(params.amount) <= 0n) throw new WalletError('INVALID', 'Amount must be greater than zero');
      return params;
    }
  }
}

function canonicalUrl(input: string): string {
  if (new TextEncoder().encode(input).length > MAX_URL_BYTES) throw new WalletError('INVALID', 'That address is too long');
  const url = normalizeUrl(input);
  if (!url) throw new WalletError('INVALID', 'Only http(s) pages can be liked or claimed');
  if (new TextEncoder().encode(url).length > MAX_URL_BYTES) throw new WalletError('INVALID', 'That address is too long');
  return url;
}

export function validateAddress(address: string, ss58Prefix: number): void {
  try {
    decodeAddress(address);
  } catch {
    throw new WalletError('INVALID', 'That is not a valid address');
  }
  const [ok, error] = checkAddress(address, ss58Prefix);
  if (!ok) throw new WalletError('INVALID', `Address is not for this network${error ? ` (${error})` : ''}`);
}

function buildExtrinsic(a: ApiPromise, params: TxParams): SubmittableExtrinsic<'promise'> {
  switch (params.kind) {
    case 'like': {
      // like(url, url_ref, num_likes): url_ref is the referring page; '' for none.
      return params.economicTerms ? a.tx.likes!.likeWithTerms!(params.url,params.count,params.economicTerms.version,params.economicTerms.hash) : wikaTx(a).likes.like(params.url, params.referrerUrl ?? '', params.count);
    }
    case 'claim':
      if (a.query.owners?.currentPeriod) throw new WalletError('INVALID', 'This node requires a signed publishing proof. Use a Wika page-claim component; this wallet can sign its proof and transaction. The popup claim form is for legacy nodes.');
      return wikaTx(a).owners.requestUrlCheck(params.url);
    case 'send':
      return wikaTx(a).balances.transferKeepAlive(params.to, params.amount);
  }
}

async function actionCost(a: ApiPromise, params: TxParams): Promise<bigint> {
  switch (params.kind) {
    case 'like':
      return BigInt(codecToString(await wikaQuery(a).likes.likePrice())) * BigInt(params.count);
    case 'claim':
      return BigInt(codecToString(await wikaQuery(a).owners.requestPrice()));
    case 'send':
      return BigInt(params.amount);
  }
}

export async function estimate(accountId: AccountId, raw: TxParams): Promise<TxEstimate> {
  const account = await getAccount(accountId);
  const a = await api();
  const params = validateParams(raw, chain.info.ss58Prefix);
  const economicQuote=await nativeEconomicQuote(a,account.address,params,false);
  const tx = buildExtrinsic(a, params);
  const [info, cost, balanceInfo] = await Promise.all([
    tx.paymentInfo(account.address),
    actionCost(a, params),
    wikaQuery(a).system.account(account.address),
  ]);
  const fee = BigInt(info.partialFee.toString());
  const total = fee + cost;
  const free = BigInt(decodeBalance(balanceInfo).free);
  return { economicQuote:economicQuote?.economics,economicTerms:params.kind==='like'?params.economicTerms:undefined,fee: fee.toString(), cost: cost.toString(), total: total.toString(), freeBalance: free.toString() };
}

// ---- Submitting ------------------------------------------------------------

function describe(params: TxParams, decimals: number, symbol: string): string {
  switch (params.kind) {
    case 'like':
      return `${params.url} received ${params.count} like${params.count === 1 ? '' : 's'}`;
    case 'send':
      return `Sent ${formatAmount(BigInt(params.amount), decimals, symbol)}`;
    case 'claim':
      return `Ownership check requested for ${params.url}`;
  }
}

function notify(entry: ActivityEntry): void {
  const title = entry.status === 'finalized' ? 'Transaction finalized' : 'Transaction failed';
  const message =
    entry.status === 'finalized' ? describe(entry.params, chain.info.decimals, chain.info.symbol) : (entry.error ?? 'Unknown error');
  browser.notifications
    ?.create(entry.id, { type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title, message })
    .catch(() => {});
}

export async function submit(accountId: AccountId, raw: TxParams): Promise<ActivityEntry> {
  const account = await getAccount(accountId);
  const a = await api();
  const params = validateParams(raw, chain.info.ss58Prefix);
  const pair = await getPair(accountId);
  await nativeEconomicQuote(a,account.address,params,true);
  const tx = buildExtrinsic(a, params);

  const [cost, balanceInfo, info] = await Promise.all([
    actionCost(a, params),
    wikaQuery(a).system.account(account.address),
    tx.paymentInfo(account.address),
  ]);
  const fee = BigInt(info.partialFee.toString());
  if (BigInt(decodeBalance(balanceInfo).free) < cost + fee) {
    throw new WalletError('INSUFFICIENT_BALANCE', 'Your balance does not cover this transaction and its fee');
  }

  const now = Date.now();
  // Persist before submission: the worker can be killed at any time.
  const entry = await upsert({
    id: crypto.randomUUID(),
    accountId,
    address: account.address,
    networkId: chain.info.networkId,
    endpoint: chain.info.endpoint,
    params,
    status: 'pending',
    fee: fee.toString(),
    createdAt: now,
    updatedAt: now,
  });

  let unsub: (() => void) | undefined;
  let done = false;
  const finish = async (status: TxStatus, changes: Partial<ActivityEntry> = {}) => {
    if (done) return;
    done = true;
    unsub?.();
    const updated = await patch(entry.id, { status, ...changes });
    if (updated) notify(updated);
  };

  const onResult = (result: ISubmittableResult) => {
    const { status, dispatchError } = result;
    if (status.isReady || status.isBroadcast) {
      void patch(entry.id, { status: 'sending', txHash: tx.hash.toHex() as Hex });
    } else if (status.isInBlock) {
      const blockHash = status.asInBlock.toHex() as Hex;
      if (dispatchError) {
        void finish('failed', { blockHash, error: decodeDispatchError(dispatchError as unknown as DispatchErrorLike, a.registry) });
      } else {
        void patch(entry.id, { status: 'inBlock', blockHash });
      }
    } else if (status.isFinalized) {
      const blockHash = status.asFinalized.toHex() as Hex;
      if (dispatchError) {
        void finish('failed', { blockHash, error: decodeDispatchError(dispatchError as unknown as DispatchErrorLike, a.registry) });
      } else {
        void finish('finalized', { blockHash });
      }
    } else if (status.isInvalid || status.isDropped || status.isUsurped) {
      void finish('failed', { error: `Transaction ${status.type.toLowerCase()}` });
    }
  };

  try {
    unsub = await tx.signAndSend(pair, onResult);
    if (done) unsub();
  } catch (err) {
    await finish('failed', { error: err instanceof Error ? err.message : String(err) });
  }
  return (await getEntry(entry.id).catch(() => entry)) as ActivityEntry;
}

/**
 * After a worker restart, settle transactions that were in flight. With a block
 * hash we can read the outcome from that block's events; without one we cannot
 * tell, so the entry is marked unknown with a pointer to the explorer.
 */
export async function reconcile(): Promise<void> {
  const pending = (await getActivity()).filter((e) => ['pending', 'sending', 'inBlock'].includes(e.status));
  if (!pending.length) return;
  let a: ApiPromise;
  try {
    a = await chain.ready(CHAIN_TIMEOUT_MS);
  } catch {
    // Leave them for the next startup.
    return;
  }
  for (const entry of pending) {
    if (!entry.blockHash || !entry.txHash || entry.networkId !== chain.info.networkId) {
      await patch(entry.id, {
        status: 'unknown',
        error: 'The extension restarted before this transaction was confirmed. Check your balance or the explorer.',
      });
      continue;
    }
    try {
      const block = await a.rpc.chain.getBlock(entry.blockHash);
      const index = block.block.extrinsics.findIndex((x) => x.hash.toHex() === entry.txHash);
      const events = (await (await a.at(entry.blockHash)).query.system!.events!()) as unknown as {
        phase: { isApplyExtrinsic: boolean; asApplyExtrinsic: { eq(n: number): boolean } };
        event: { section: string; method: string; data: unknown[] };
      }[];
      const mine = events.filter((e) => e.phase.isApplyExtrinsic && e.phase.asApplyExtrinsic.eq(index));
      const failed = mine.find((e) => e.event.section === 'system' && e.event.method === 'ExtrinsicFailed');
      if (index < 0) {
        await patch(entry.id, { status: 'unknown', error: 'Transaction not found in its block' });
      } else if (failed) {
        await patch(entry.id, {
          status: 'failed',
          error: decodeDispatchError(failed.event.data[0] as DispatchErrorLike, a.registry),
        });
      } else {
        await patch(entry.id, { status: 'finalized' });
      }
    } catch {
      await patch(entry.id, { status: 'unknown', error: 'Could not read the transaction outcome' });
    }
  }
}

async function nativeEconomicQuote(a:ApiPromise,payer:string,params:TxParams,requireCommitment:boolean){
 if(params.kind!=='like' || !a.query.likes?.economicsActive || (await a.query.likes.economicsActive()).toString()!=='true')return;
 if(params.referrerUrl)throw new WalletError('INVALID','Use a host-signed referral from its website.');
 const q=await quoteEconomics(a as unknown as Parameters<typeof quoteEconomics>[0],payer,params.url,'',params.count,'0',(await a.rpc.chain.getHeader()).hash.toHex());
 if(requireCommitment && (!params.economicTerms || params.economicTerms.version!==2 || params.economicTerms.hash!==q.termsHash))throw new WalletError('INVALID','TermsChanged: review current payouts before signing.');
 params.economicTerms={version:2,hash:q.termsHash};return q;
}
