import { decodePersonalShare, personalShareForCall, quoteEconomics, quotePersonalReferral, referralPayloadForCall, validateReferral } from "@wika/core";
import type { ApiPromise } from '@polkadot/api';
import type { SubmittableExtrinsic } from '@polkadot/api/types';
import type { ISubmittableResult } from '@polkadot/types/types';
import { checkAddress, decodeAddress } from '@polkadot/util-crypto';
import { u8aEq, u8aToHex, u8aToString } from '@polkadot/util';
import { browser } from 'wxt/browser';
import { decodeDispatchError, WalletError, type DispatchErrorLike } from '@/shared/errors';
import { formatAmount } from '@/shared/units';
import { normalizeUrl } from '@/shared/url';
import { MAX_URL_BYTES, type AccountId, type ActivityEntry, type Hex, type TxEstimate, type TxParams, type TxStatus } from '@/shared/types';
import { getAccount } from './accounts';
import { bus } from './bus';
import { chain, codecToString, decodeBalance } from './chain';
import { getPair } from './keyring';
import { getActivity, getLocal, setLocal } from './storage';
import { wikaQuery, wikaTx } from './wika-api';

export const ACTIVITY_CAP = 200;
const CHAIN_TIMEOUT_MS = 10_000;

// ---- Activity log ----------------------------------------------------------

let writeQueue: Promise<unknown> = Promise.resolve();
let activityRecorder:((entries:ActivityEntry[])=>Promise<void>)|undefined;
/** Optional durable domain recorder; awaited before any caller may broadcast. */
export function setWebsiteActivityRecorder(recorder:(entries:ActivityEntry[])=>Promise<void>){activityRecorder=recorder;}

/** Serialize read-modify-write cycles on the activity list. */
function withActivity<T>(fn: (list: ActivityEntry[]) => { list: ActivityEntry[]; result: T }): Promise<T> {
  const run = writeQueue.then(async () => {
    const { list, result } = fn(await getActivity());
    await setLocal({ activity: list.filter(e=>!['finalized','failed'].includes(e.status)).concat(list.filter(e=>['finalized','failed'].includes(e.status)).slice(0,ACTIVITY_CAP)).sort((a,b)=>b.createdAt-a.createdAt) });
    await activityRecorder?.(list);
    bus.emit('activity');
    return result;
  });
  writeQueue = run.catch(() => {});
  return run;
}

export function upsert(entry: ActivityEntry): Promise<ActivityEntry> {
  return withActivity((list) => {
    const rest = list.filter((e) => e.id !== entry.id);
    return { list: [entry, ...rest].sort((a, b) => b.createdAt - a.createdAt), result: entry };
  });
}

export function restoreActivity(entries: ActivityEntry[]): Promise<void> {
  return withActivity(list => {
    const byHash = new Map(entries.map(entry => [entry.txHash, entry]));
    const merged = list.map(entry => {
      if (entry.params.kind !== 'comment' || !entry.txHash) return entry;
      const recovered = byHash.get(entry.txHash);
      if (!recovered || recovered.accountId !== entry.accountId ||
          (recovered.networkId !== entry.networkId && recovered.blockHash !== entry.blockHash)) return entry;
      byHash.delete(entry.txHash);
      return entry.status === 'finalized' ? entry : { ...recovered, id: entry.id, fee: entry.fee, optimistic:entry.optimistic ? {...entry.optimistic,status:'finalized' as const,commentId:recovered.params.kind === 'comment' ? recovered.params.commentId : entry.optimistic.commentId} : undefined };
    });
    return { list: [...merged, ...byHash.values()].sort((a, b) => b.createdAt - a.createdAt), result: undefined };
  });
}

export function patch(id: string, changes: Partial<ActivityEntry>): Promise<ActivityEntry | undefined> {
  return withActivity((list) => {
    let updated: ActivityEntry | undefined;
    const next = list.map((e) => {
      if (e.id !== id) return e;
      if (['finalized','failed'].includes(e.status) && changes.status && changes.status !== e.status) return e;
      updated = {...e,...changes,updatedAt:Date.now()};
      if (updated.optimistic) updated.optimistic = {...updated.optimistic,
        status:updated.status === 'finalized' || updated.status === 'failed' || updated.status === 'unknown' ? updated.status : 'pending',
        commentId:updated.params.kind === 'comment' ? updated.params.commentId ?? updated.optimistic.commentId : updated.optimistic.commentId,
        error:updated.error};
      return updated;
    });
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
      return {
        kind: 'like', url, count: params.count, referrerUrl, expectedGenesisHash: params.expectedGenesisHash, hostReferral: params.hostReferral,
        ...(params.economicTerms ? { economicTerms: params.economicTerms } : {}),
        ...(params.personalShareToken ? { personalShareToken: params.personalShareToken, personalQuoteExpiry: params.personalQuoteExpiry } : {}),
      };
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

export function buildExtrinsic(a: ApiPromise, params: TxParams): SubmittableExtrinsic<'promise'> {
  switch (params.kind) {
    case 'like': {
      if (params.hostReferral) {
        const { payload, publicKey, signature } = params.hostReferral;
        return a.tx.likes!.likeWithReferral!(referralPayloadForCall(payload), publicKey, signature);
      }
      if (params.personalShareToken) {
        const referral = decodePersonalShare(params.personalShareToken);
        return a.tx.likes!.likeWithPersonalReferral!(
          personalShareForCall(referral.share), referral.signature, params.count,
          params.personalQuoteExpiry, params.economicTerms!.hash,
        );
      }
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
    economicQuote ? BigInt(economicQuote.terms.cost) : actionCost(a, params),
    wikaQuery(a).system.account(account.address),
  ]);
  const fee = BigInt(info.partialFee.toString());
  const total = fee + cost;
  const free = BigInt(decodeBalance(balanceInfo).free);
  return { hostQuote: params.kind === 'like' && params.hostReferral && economicQuote ? { recipient: economicQuote.terms.recipient, reward: economicQuote.terms.referralAmount } : undefined, economicQuote:economicQuote?.economics,economicTerms:params.kind==='like'?params.economicTerms:undefined,personalQuoteExpiry:params.kind==='like'?params.personalQuoteExpiry:undefined,fee: fee.toString(), cost: cost.toString(), total: total.toString(), freeBalance: free.toString() };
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
  if(entry.params.kind==='generic')return;
  if ((entry.params.kind === 'billing' || entry.params.kind === 'comment' || entry.params.kind === 'pageTags' || entry.params.kind === 'purchase')) return;
  const title = entry.status === 'finalized' ? 'Transaction finalized' : entry.status==='unknown'?'Transaction outcome unknown':'Transaction failed';
  const message =
    entry.status === 'finalized' ? describe(entry.params, chain.info.decimals, chain.info.symbol) : (entry.error ?? 'Unknown error');
  browser.notifications
    ?.create(entry.id, { type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title, message })
    .catch(() => {});
}

export async function submit(accountId: AccountId, raw: TxParams, operationId?:string,authorization?:{maxFee:string;expectedCost:string}): Promise<ActivityEntry> {
  const account = await getAccount(accountId);
  const a = await api();
  const params = validateParams(raw, chain.info.ss58Prefix);
  const pair = await getPair(accountId);
  const economicQuote = await nativeEconomicQuote(a,account.address,params,true);
  const tx = buildExtrinsic(a, params);

  const [cost, balanceInfo, info] = await Promise.all([
    economicQuote ? BigInt(economicQuote.terms.cost) : actionCost(a, params),
    wikaQuery(a).system.account(account.address),
    tx.paymentInfo(account.address),
  ]);
  const fee = BigInt(info.partialFee.toString());
  if (BigInt(decodeBalance(balanceInfo).free) < cost + fee) {
    throw new WalletError('INSUFFICIENT_BALANCE', 'Your balance does not cover this transaction and its fee');
  }

  if(authorization&&(fee>BigInt(authorization.maxFee)||cost.toString()!==authorization.expectedCost))throw new WalletError('INVALID','Price or network fee increased. Review a new request before signing.');
  const now = Date.now();
  // Persist before submission: the worker can be killed at any time.
  const entry = await upsert({
    id: operationId ?? crypto.randomUUID(),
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
        if(operationId)void patch(entry.id,{status:'inBlock',blockHash,error:decodeDispatchError(dispatchError as unknown as DispatchErrorLike,a.registry)});
        else void finish('failed', { blockHash, error: decodeDispatchError(dispatchError as unknown as DispatchErrorLike, a.registry) });
      } else {
        void patch(entry.id, { status: 'inBlock', blockHash });
      }
    } else if (status.isFinalized) {
      const blockHash = status.asFinalized.toHex() as Hex;
      if (dispatchError) {
        void finish('failed', { blockHash, error: decodeDispatchError(dispatchError as unknown as DispatchErrorLike, a.registry) });
      } else {
        void finish('finalized', { blockHash,error:undefined });
      }
    } else if(operationId&&status.isRetracted){
      void patch(entry.id,{status:'sending',blockHash:undefined,error:undefined});
    } else if(operationId&&(status.isDropped||status.isUsurped||status.isFinalityTimeout)){
      void finish('unknown',{error:'Confirmation was interrupted. Check Wallet Activity before trying again.'});
    } else if (status.isInvalid || status.isDropped || status.isUsurped) {
      void finish('failed', { error: `Transaction ${status.type.toLowerCase()}` });
    }
  };

  let signed=false;
  try {
    if(operationId){await tx.signAsync(pair,{nonce:-1});signed=true;await patch(entry.id,{txHash:tx.hash.toHex() as Hex});unsub=await tx.send(onResult);}
    else unsub = await tx.signAndSend(pair, onResult);
    if (done) unsub();
  } catch (err) {
    await finish(operationId&&signed?'unknown':'failed', { error: operationId&&signed?'Submission was interrupted. Check Wallet Activity before trying again.':err instanceof Error ? err.message : String(err) });
  }
  return (await getEntry(entry.id).catch(() => entry)) as ActivityEntry;
}

/**
 * After a worker restart, settle transactions that were in flight. With a block
 * hash we can read the outcome from that block's events; without one we cannot
 * tell, so the entry is marked unknown with a pointer to the explorer.
 */
export async function reconcile(): Promise<void> {
  const websiteStore=await getLocal('websiteOperations');
  const websiteIds=new Set(websiteStore?.version===1?websiteStore.records.map(record=>record.id):[]);
  const pending = (await getActivity()).filter((e) => !e.autoLike && (['pending', 'sending', 'inBlock'].includes(e.status)||(websiteIds.has(e.id)&&e.status==='unknown'&&Boolean(e.blockHash&&e.txHash))));
  if (!pending.length) {void chain.ready(CHAIN_TIMEOUT_MS).then(a=>import('./generic-activity').then(m=>m.resumeGeneric(a))).catch(()=>{});return;}
  let a: ApiPromise;
  try {
    a = await chain.ready(CHAIN_TIMEOUT_MS);
  } catch {
    // Leave them for the next startup.
    return;
  }
  void import('./generic-activity').then(m=>m.resumeGeneric(a));
  for (const entry of pending) {
    if (!entry.blockHash || !entry.txHash || entry.networkId !== chain.info.networkId) {
      await patch(entry.id, {
        status: 'unknown',
        error: entry.params.kind === 'pageTags' ? 'The extension restarted before this tag update was confirmed. Refresh page tags before submitting again.' : 'The extension restarted before this transaction was confirmed. Check your balance or the explorer.',
      });
      continue;
    }
    try {
      const block = await a.rpc.chain.getBlock(entry.blockHash);
      if ((websiteIds.has(entry.id)||entry.params.kind === 'billing' || entry.params.kind === 'comment' || entry.params.kind === 'pageTags' || entry.params.kind === 'purchase')) {
        const finalized = await a.rpc.chain.getHeader(await a.rpc.chain.getFinalizedHead());
        const height = block.block.header.number.unwrap();
        if (finalized.number.unwrap().lt(height) || (await a.rpc.chain.getBlockHash(height)).toHex() !== entry.blockHash) {
          await patch(entry.id, { status: 'unknown', error: 'The extension restarted before finalization was confirmed.' });
          continue;
        }
      }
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
        const params = entry.params;
        if(params.kind==='billing'){const method=params.action==='authorize'?'MandateAuthorized':params.action==='cancel'?'MandateCancelled':'SubscriptionPaid';const receipt=mine.find(({event})=>event.section==='purchases'&&event.method===method&&(!params.mandateId||event.data[0]?.toString()===params.mandateId));await patch(entry.id,receipt?{status:'finalized'}:{status:'unknown',error:'No matching finalized subscription receipt.'});
        } else if (params.kind === 'purchase') {
          const receipt = mine.find(({event})=>event.section==='purchases' && event.method==='Purchased' && event.data[3]?.toString()===params.orderRef);
          await patch(entry.id, receipt ? {status:'finalized'} : {status:'unknown',error:'No matching finalized purchase receipt.'});
        } else if (params.kind === 'comment') {
          const method = params.action === 'edit' ? 'Edited' : params.action === 'delete' ? 'Deleted' : 'Published';
          const receipt = mine.find(({ event }) => event.section === 'comments' && event.method === method);
          const commentId = receipt?.event.data[0]?.toString();
          if (!commentId) {
            await patch(entry.id, { status: 'unknown', error: 'The finalized transaction has no comment receipt.' });
            continue;
          }
          await patch(entry.id, { status: 'finalized', params: { ...params, commentId } });
        } else if (params.kind === 'pageTags') {
          const receipt = mine.find(({ event }) => event.section === 'owners' && event.method === 'PageTagsUpdated');
          const data = receipt?.event.data;
          if (!data || u8aToString(a.registry.createType('Bytes', data[0]).toU8a(true)) !== params.url || data[2]?.toString() !== params.period) {
            await patch(entry.id, { status: 'unknown', error: 'The finalized transaction has no matching page tags receipt.' });
            continue;
          }
          await patch(entry.id, { status: 'finalized', params: { ...params, revision: data[3]!.toString() } });
        } else {
          await patch(entry.id, { status: 'finalized' });
        }
      }
    } catch {
      await patch(entry.id, { status: 'unknown', error: 'Could not read the transaction outcome' });
    }
  }
}

export async function nativeEconomicQuote(a:ApiPromise,payer:string,params:TxParams,requireCommitment:boolean){
 if (params.kind !== 'like') return;
 if (params.expectedGenesisHash && params.expectedGenesisHash !== a.genesisHash.toHex())
   throw new WalletError('INVALID', 'Switch to the Wika network used by this Discovery page, then try again.');
 if (params.hostReferral) {
   if (params.personalShareToken || params.referrerUrl || params.count !== 1 || params.url !== params.hostReferral.payload.targetPage)
     throw new WalletError('INVALID', 'The host referral does not match this like.');
   const { authorizationId, requestId } = params.hostReferral.payload;
   const scope = `${a.genesisHash.toHex()}:${u8aToHex(decodeAddress(payer))}`;
   const request = `${authorizationId}:${requestId}`;
   if ((await getLocal('autoLikeLedger'))?.some(row => row.scope === scope && row.request === request && row.spent !== '0'))
     throw new WalletError('DUPLICATE', 'This referral request was already submitted. Check Activity.');
   return validateReferral(a as unknown as Parameters<typeof validateReferral>[0], params.hostReferral, payer, params.url,
     (await a.rpc.chain.getHeader()).hash.toHex());
 }
 if (params.personalShareToken) {
   const referral = decodePersonalShare(params.personalShareToken);
   if (params.referrerUrl || referral.share.target !== params.url)
     throw new WalletError('INVALID', 'This referral belongs to a different page.');
   if (referral.share.genesisHash !== a.genesisHash.toHex())
     throw new WalletError('INVALID', 'This referral belongs to a different Wika network.');
   if (u8aEq(decodeAddress(referral.share.sharer), decodeAddress(payer)))
     throw new WalletError('INVALID', 'You cannot earn a referral from your own payment. Use a different paying wallet or choose Pay without personal referral.');
   if (requireCommitment && !params.personalQuoteExpiry)
     throw new WalletError('INVALID', 'Review the referral payment before signing.');
   const api = a as unknown as Parameters<typeof quotePersonalReferral>[0];
   const quote = await quotePersonalReferral(api, payer, referral, params.count, params.personalQuoteExpiry,
     (await a.rpc.chain.getHeader()).hash.toHex());
   if (requireCommitment && (params.economicTerms?.version !== 2 || params.economicTerms.hash !== quote.termsHash))
     throw new WalletError('INVALID', 'TermsChanged: review current payouts before signing.');
   params.personalQuoteExpiry = quote.quoteExpiry;
   params.economicTerms = { version: 2, hash: quote.termsHash };
   return quote;
 }
 if (!a.query.likes?.economicsActive || (await a.query.likes.economicsActive()).toString() !== 'true') return;
 if(params.referrerUrl)throw new WalletError('INVALID','Use a host-signed referral from its website.');
 const q=await quoteEconomics(a as unknown as Parameters<typeof quoteEconomics>[0],payer,params.url,'',params.count,'0',(await a.rpc.chain.getHeader()).hash.toHex());
 if(requireCommitment && (!params.economicTerms || params.economicTerms.version!==2 || params.economicTerms.hash!==q.termsHash))throw new WalletError('INVALID','TermsChanged: review current payouts before signing.');
 params.economicTerms={version:2,hash:q.termsHash};return q;
}

/** Merge verified billing receipts, including matching a locally pending signed hash. */
export function restoreBillingActivity(entries:ActivityEntry[]):Promise<void>{return withActivity(list=>{
 for(const recovered of entries){const index=list.findIndex(e=>e.accountId===recovered.accountId&&e.networkId===recovered.networkId&&e.txHash===recovered.txHash&&e.params.kind==='billing'&&recovered.params.kind==='billing'&&(e.params.eventIndex===undefined||e.params.eventIndex===recovered.params.eventIndex));if(index<0)list.push(recovered);else list[index]={...recovered,id:list[index]!.id,fee:list[index]!.fee};}
 return {list:list.sort((a,b)=>b.createdAt-a.createdAt),result:undefined};
});}
