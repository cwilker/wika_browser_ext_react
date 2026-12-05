import {openWalletPopup} from './wallet-display';
import {genericIntent,observeGeneric} from './generic-activity';
import {patch as patchActivity} from './tx';
import {recordSignedBilling} from './billing-activity';
import {quoteComment, submitNativeComment} from './discussion';
import { commentUploadMessage, COMMENT_UPLOAD_DOMAIN, COMMENT_UPLOAD_AUTH_MS } from "@wika/shared/protocol/comment-upload";
import { encodeCommentContent, type CommentType } from '@/shared/comment-content';
import {validatePurchaseOrder, canonicalPageUrl} from '@wika/core';
import {upsert,patch} from './tx';
import {economicApproval,paymentApproval} from "./economics";
import {getPageEconomics, decodePersonalShare, decodePersonalShareMessage, quotePersonalReferral, SHARE_LIFETIME_MS} from "@wika/core";
import { requireHostContext } from '@/shared/host-context';
import { decodeReferralPayload, validateReferral, type ReferralEnvelope, type ReferralQuote } from '@wika/core';
import { claimPrompt } from './claim-prompt';
import type { ApiPromise } from '@polkadot/api';
import { TypeRegistry } from '@polkadot/types';
import type { SignerPayloadJSON, SignerPayloadRaw } from '@polkadot/types/types';
import { hexToU8a, isUtf8, stringToU8a, stringToHex, u8aToHex, u8aToString, u8aUnwrapBytes, u8aWrapBytes, u8aEq } from '@polkadot/util';
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto';
import { browser } from 'wxt/browser';
import { WalletError } from '@/shared/errors';
import { formatAmount } from '@/shared/units';
import type { AccountMeta, DecodedCall, InjectedAccountJson, PendingApproval } from '@/shared/types';
import { bus } from './bus';
import { chain } from './chain';
import { getPair } from './keyring';
import { watchCommentTransaction } from './comment-activity';
import type { ParsedPayload, ResponseMap } from '@/shared/messages';
import { getAccounts, getPrefs, getSites, getActivity, removeSession, setLocal, setSessionValue } from './storage';
import { toolbarApprovalKey } from '@/shared/toolbar-approval';
import { sharedLikeReviewKey } from '@/shared/share-link';

/**
 * Per-origin connection grants and the approval window. Origins always come
 * from the router (the sender tab), never from a request payload.
 */

type Decision = { approved: boolean; accounts?: string[] };
type ToolbarTarget = { tabId: number; windowId: number; url: string };
type SiteContext = { tabId?: number; frameId?: number; operationId?:string; publicWebsite?:boolean; documentId?:string; url?:string };
type Pending = { approval: PendingApproval; resolve: (d: Decision) => void;
  toolbar: ToolbarTarget; expiry?: ReturnType<typeof setTimeout> };

const pending = new Map<string, Pending>();
let signId = 0;

export function listApprovals(): PendingApproval[] {
  return [...pending.values()].map(entry => entry.approval);
}

async function toolbarTarget(origin: string, context: SiteContext): Promise<ToolbarTarget> {
  if (context.frameId !== 0 || context.tabId === undefined) {
    throw new WalletError('FORBIDDEN', 'Open this site in its own tab to use Wika Wallet.');
  }
  const tab = await browser.tabs.get(context.tabId);
  if (!tab.active || !tab.url || new URL(tab.url).origin !== origin) {
    throw new WalletError('FORBIDDEN', 'Return to the requesting tab to use Wika Wallet.');
  }
  if(context.operationId||context.publicWebsite){
    const frame=await browser.webNavigation.getFrame({tabId:context.tabId,frameId:0});
    if(!context.documentId||tab.url!==context.url||frame?.documentId!==context.documentId)throw new WalletError('FORBIDDEN','Return to the requesting document and review this action again.');
  }
  return { tabId: context.tabId, windowId: tab.windowId, url: tab.url };
}

async function openToolbarApproval(toolbar: ToolbarTarget): Promise<boolean> {
  const tab = await browser.tabs.get(toolbar.tabId).catch(() => undefined);
  if (!tab?.active || tab.url !== toolbar.url) return false;
  return openWalletPopup({ windowId: toolbar.windowId,tabId:toolbar.tabId }).then(() => true, () => false);
}

export async function reopenToolbarApproval(origin: string, context: SiteContext): Promise<{ pending: boolean; opened: boolean }> {
  const toolbar = await toolbarTarget(origin, context);
  const entry = toolbar && [...pending.values()].find(item =>
    item.toolbar?.tabId === toolbar.tabId && item.toolbar.url === toolbar.url);
  return { pending: Boolean(entry), opened: entry && toolbar ? await openToolbarApproval(toolbar) : false };
}

export function cancelToolbarApproval(tabId: number): void {
  for (const [id, entry] of pending) if (entry.toolbar?.tabId === tabId) resolveApproval(id, false);
}

function requestApproval(approval: PendingApproval, toolbar: ToolbarTarget): Promise<Decision> {
  if ([...pending.values()].some(entry => entry.toolbar?.tabId === toolbar.tabId)) {
    throw new WalletError('BAD_REQUEST', 'Review the request already waiting in Wika Wallet.');
  }
  return new Promise((resolve) => {
    const entry: Pending = { approval, resolve, toolbar };
    pending.set(approval.id, entry);
    bus.emit('approvals');
    const key = toolbarApprovalKey(toolbar.tabId);
    const expiresAt = Date.now() + 120_000;
    entry.expiry = setTimeout(() => {
      if (pending.has(approval.id)) resolveApproval(approval.id, false);
    }, 120_000);
    void setSessionValue(key, { id: approval.id, tabUrl: toolbar.url, expiresAt })
      .then(async () => {
        if (!pending.has(approval.id)) return;
        await removeSession([sharedLikeReviewKey(toolbar.tabId)]).catch(() => {});
        if (pending.has(approval.id)) await openToolbarApproval(toolbar);
      })
      .catch(() => { if (pending.has(approval.id)) resolveApproval(approval.id, false); });
  });
}

export function resolveApproval(id: string, approved: boolean, accounts?: string[]): void {
  const entry = pending.get(id);
  if (!entry) throw new WalletError('NOT_FOUND', 'This request is no longer pending');
  pending.delete(id);
  clearTimeout(entry.expiry);
  void removeSession([toolbarApprovalKey(entry.toolbar.tabId)]).catch(() => {});
  bus.emit('approvals');
  entry.resolve({ approved, accounts });

}

// ---- Grants ----------------------------------------------------------------

export async function revokeSite(origin: string): Promise<void> {
  const sites = await getSites();
  delete sites[origin];
  await setLocal({ sites });
}

async function grantedAccounts(origin: string): Promise<AccountMeta[]> {
  const grant = (await getSites())[origin];
  if (!grant) throw new WalletError('FORBIDDEN', `${origin} is not connected to Wika Wallet`);
  const accounts = await getAccounts();
  return accounts.filter((a) => grant.accounts.includes(a.id));
}

async function grantedAccountFor(origin: string, address: string): Promise<AccountMeta> {
  let key: Uint8Array;
  try {
    key = decodeAddress(address);
  } catch {
    throw new WalletError('INVALID', 'Invalid address');
  }
  const account = (await grantedAccounts(origin)).find((a) => u8aEq(hexToU8a(a.publicKey), key));
  if (!account) throw new WalletError('FORBIDDEN', 'That account is not shared with this site');
  return account;
}

export async function dappEnable(origin: string, appName: string, context: SiteContext = {}, personalLikes=false): Promise<{ ok: true }> {
  if ((await getSites())[origin] && (!personalLikes || (await getSites())[origin]?.personalLikes)) return { ok: true };
  if ((await getAccounts()).length === 0) throw new WalletError('REJECTED', 'Wika Wallet has no accounts yet');
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'enable',
    personalLikes,
    origin,
    appName,
    createdAt: Date.now(),
  }, await toolbarTarget(origin, context));
  if (!decision.approved || !decision.accounts?.length) throw new WalletError('REJECTED', 'Connection rejected');
  const sites = await getSites();
  await setLocal({ sites: { ...sites, [origin]: { accounts: decision.accounts, grantedAt: Date.now(),personalLikes } } });
  return { ok: true };
}

export async function dappAccounts(origin: string): Promise<InjectedAccountJson[]> {
  return (await grantedAccounts(origin)).map((a) => ({ address: a.address, name: a.name, type: a.type }));
}

function decodeCall(api: ApiPromise | null, payload: SignerPayloadJSON): { call: DecodedCall | null; genesisMatches: boolean } {
  if (!api || chain.info.state !== 'connected') return { call: null, genesisMatches: false };
  const genesisMatches = api.genesisHash.toHex() === payload.genesisHash;
  if (!genesisMatches) return { call: null, genesisMatches };
  try {
    const call = api.registry.createType('Call', payload.method);
    const args: Record<string, string> = {};
    call.meta.args.forEach((arg, i) => {
      const value = call.args[i];
      // Balances in WIKA, not planck, so the amount reads the way the user typed it on the site.
      if (/Balance/.test(arg.typeName.toString() || arg.type.toString()) && value) {
        args[arg.name.toString()] = formatAmount(BigInt(value.toString()), chain.info.decimals, chain.info.symbol, 6);
        return;
      }
      const human = value?.toHuman();
      // MultiAddress::Id is just an account; show the address itself.
      const id = human && typeof human === 'object' && 'Id' in human ? (human as { Id: unknown }).Id : human;
      args[arg.name.toString()] = typeof id === 'string' ? id : JSON.stringify(id);
    });
    return { call: { section: call.section, method: call.method, args }, genesisMatches };
  } catch {
    return { call: null, genesisMatches };
  }
}

/** Best effort: a slow or failing estimate must not hold up the approval window. */
async function estimateFee(api: ApiPromise, payload: SignerPayloadJSON): Promise<string | null> {
  try {
    const info = await Promise.race([
      api.tx(api.registry.createType('Call', payload.method)).paymentInfo(payload.address),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    return info.partialFee.toString();
  } catch {
    return null;
  }
}

/** The live api if connected; signing must not wait on a dead endpoint. */
async function currentApi(): Promise<ApiPromise | null> {
  if (chain.info.state !== 'connected') return null;
  return chain.ready(3000).catch(() => null);
}

async function referralApproval(api: ApiPromise | null, payload: SignerPayloadJSON, context: { tabId?: number; frameId?: number }): Promise<{ envelope: ReferralEnvelope; quote: ReferralQuote } | undefined> {
  if (!api) throw new WalletError('INVALID', 'Connect the wallet to decode and verify the payment before signing.');
  if (api.genesisHash.toHex() !== payload.genesisHash) throw new WalletError('INVALID', 'Connect the wallet to the requested chain before signing.');
  if (api.runtimeVersion && BigInt(payload.specVersion) !== BigInt(api.runtimeVersion.specVersion.toString())) throw new WalletError('INVALID', 'Runtime version changed. Refresh the payment before approval.');
  const decoded = api.registry.createType('Call', payload.method);
  if (decoded.toHex() !== payload.method.toLowerCase()) throw new WalletError('INVALID', 'Malformed call encoding or trailing bytes.');
  if (decoded.section !== 'likes' || decoded.method !== 'likeWithReferral') return;
  if (context.frameId !== 0 || context.tabId === undefined) throw new WalletError('FORBIDDEN', 'Signed referrals require a top-level host page.');
  if (payload.genesisHash !== api.genesisHash.toHex()) throw new WalletError('INVALID', 'Referral payment belongs to another chain.');
  const p = decodeReferralPayload(decoded.args[0]!);
  const tab = await browser.tabs.get(context.tabId);
  requireHostContext(p.sourcePage,context,tab.url);
  const envelope = { payload: p, publicKey: decoded.args[1]!.toHex(), signature: decoded.args[2]!.toHex() };
  const quote = await validateReferral(api as unknown as Parameters<typeof validateReferral>[0],envelope,payload.address,undefined,(await api.rpc.chain.getHeader()).hash.toHex());
  return { envelope, quote };
}

async function personalApproval(api: ApiPromise, payload: SignerPayloadJSON) {
  const call = api.registry.createType('Call', payload.method);
  if (call.section !== 'likes' || call.method !== 'likeWithPersonalReferral') return;
  const [share, signature, count, expiry, hash] = call.args;
  const authorization = decodePersonalShare(u8aToHex(new Uint8Array([...share!.toU8a(), ...signature!.toU8a()])));
  const at = (await api.rpc.chain.getHeader()).hash.toHex();
  const quote = await quotePersonalReferral(api as unknown as Parameters<typeof quotePersonalReferral>[0],
    payload.address, authorization, Number(count!.toString()), expiry!.toString(), at);
  if (quote.termsHash !== hash!.toHex()) throw new WalletError('INVALID', 'Personal referral terms changed. Review a new quote.');
  return quote;
}

function commentApproval(api: ApiPromise, payload: SignerPayloadJSON) {
  const call = api.registry.createType('Call', payload.method);
  if (call.section !== 'comments') return;
  if (call.toHex() !== payload.method.toLowerCase()) throw new WalletError('INVALID', 'Malformed comment call encoding.');
  const [target, reference, hash, terms] = call.args;
  if (call.method === 'delete') {
    return { action: 'delete' as const, id: target!.toString(), revision: reference!.toString() };
  }
  if (call.method !== 'edit' && call.method !== 'publish') return;
  const [charge, recipient] = terms!.toJSON() as [string | number, string];
  const payment = { bodyHash: hash!.toHex(), charge: BigInt(charge).toString(), recipient };
  if (call.method === 'edit') {
    return { action: 'edit' as const, id: target!.toString(), revision: reference!.toString(), ...payment };
  }
  const parentId = reference!.toJSON();
  return {
    action: 'publish' as const,
    page: u8aToString(target!.toU8a(true)),
    parent: parentId === null ? null : String(parentId),
    ...payment,
  };
}

export function dappSignPayload(origin: string, payload: SignerPayloadJSON, context: SiteContext = {}) {
  return reviewPayload(origin, payload, context, false);
}

/** One explicit approval covers staging the exact body and its publishing transaction. */
export async function dappPublishComment(origin:string, request:ParsedPayload<'dapp.publishComment'>, context:SiteContext) {
  const configured = import.meta.env.WXT_DISCOVERY_URL;
  if (!context.publicWebsite && (!configured || origin !== new URL(configured).origin)) throw new WalletError('FORBIDDEN','Comment publishing is only available on Wika Discovery.');
  const toolbar = await toolbarTarget(origin,context);
  const account = await grantedAccountFor(origin,request.action.address);
  const {address: _address,...content} = request.action;
  const input = {...content,accountId:account.id};
  const quote = await quoteComment(input);
  if (quote.genesisHash !== request.genesisHash) throw new WalletError('INVALID','Switch to the Discovery comment network and try again.');
  const networkId = chain.info.networkId;
  await toolbarTarget(origin,context);
  const comment = input.action === 'delete' ? {action:'delete' as const,id:input.id,revision:input.revision} : {
    ...(input.action === 'publish' ? {action:'publish' as const,page:input.page,parent:input.parent} : {action:'edit' as const,id:input.id,revision:input.revision}),
    bodyHash:blake2AsHex(new TextEncoder().encode(encodeCommentContent(input.text,input.type,input.quote)),256),charge:quote.charge,recipient:quote.recipient ?? '',
  };
  const decision = await requestApproval({id:crypto.randomUUID(),kind:'signPayload',origin,address:account.address,accountName:account.name,
    networkName:chain.info.networkName,networkId,fee:quote.fee,genesisMatches:true,
    call:{section:'comments',method:input.action,args:{}},raw:{method:quote.method,genesisHash:quote.genesisHash,specVersion:quote.specVersion,nonce:'0',tip:'0'},
    comment,nativeComment:input,createdAt:Date.now()},toolbar);
  if (!decision.approved) throw new WalletError('REJECTED','Comment approval rejected');
  await grantedAccountFor(origin,account.address);
  await toolbarTarget(origin,context);
  if ((await getPrefs()).networkId !== networkId) throw new WalletError('INVALID','Network changed. Review the comment again.');
  return submitNativeComment(input,quote,context.operationId);
}

export async function dappSubmitComment(origin: string, payload: SignerPayloadJSON, context: SiteContext, preview?: import('@/shared/messages').ParsedPayload<'dapp.submitComment'>['preview']): Promise<ResponseMap['dapp.submitComment']> {
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  if (!discovery || origin !== new URL(discovery).origin) {
    throw new WalletError('FORBIDDEN', 'Comment submission is only available on Wika Discovery.');
  }
  const { id, signature, receipt } = await reviewPayload(origin, payload, context, 'comment', preview);
  return { id, signature, receipt: receipt! };
}

export async function dappSubmitPageTags(origin: string, payload: SignerPayloadJSON, context: SiteContext) {
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  if (!discovery || origin !== new URL(discovery).origin) throw new WalletError('FORBIDDEN', 'Page tagging is only available on Wika Discovery.');
  const { id, signature, receipt } = await reviewPayload(origin, payload, context, 'pageTags');
  return { id, signature, receipt: receipt! };
}

async function pageTagsApproval(api: ApiPromise, payload: SignerPayloadJSON) {
  if (api.genesisHash.toHex() !== payload.genesisHash || BigInt(api.runtimeVersion.specVersion.toString()) !== BigInt(payload.specVersion)) throw new WalletError('INVALID', 'Refresh the page on the connected network.');
  const call = api.registry.createType('Call', payload.method);
  if (call.section !== 'owners' || call.method !== 'setPageTags' || call.toHex() !== payload.method.toLowerCase()) throw new WalletError('INVALID', 'Expected a page tags transaction.');
  const [url, period, revision, topics, label] = call.args;
  const page = u8aToString(url!.toU8a(true));
  const view = await api.at(await api.rpc.chain.getFinalizedHead());
  const [current, owner, record] = await Promise.all([view.query.owners!.currentPeriod!(page), view.query.owners!.owners!(page), view.query.owners!.pageTags!(page)]);
  const currentPeriod = current.toJSON();
  const tags = record.toJSON() as { period: string | number; revision: string | number } | null;
  const expectedRevision = tags && BigInt(tags.period).toString() === period!.toString() ? BigInt(tags.revision).toString() : '0';
  if ((currentPeriod === null ? null : BigInt(currentPeriod as string | number).toString()) !== period!.toString() || expectedRevision !== revision!.toString() || !u8aEq(decodeAddress(String(owner.toJSON())), decodeAddress(payload.address))) throw new WalletError('INVALID', 'Ownership or tags changed. Refresh the page before approval.');
  const selected = Array.from(topics!.toU8a(true));
  const contentLabel = Number(label!.toString());
  if (selected.length > 3 || new Set(selected).size !== selected.length || selected.some(id => !Number.isInteger(id) || id < 1 || id > 6) || contentLabel < 0 || contentLabel > 2) throw new WalletError('INVALID', 'Invalid page tags.');
  return { url: page, period: period!.toString(), revision: revision!.toString(), topics: selected, contentLabel };
}

async function reviewPayload(origin: string, payload: SignerPayloadJSON, context: SiteContext, submission: 'comment' | 'pageTags' | false, preview?: import('@/shared/messages').ParsedPayload<'dapp.submitComment'>['preview']) {
  const account = await grantedAccountFor(origin, payload.address);
  const api = await currentApi();
  const { call, genesisMatches } = decodeCall(api, payload);
  const referral = await referralApproval(api, payload, context);
  const personal = api ? await personalApproval(api, payload) : undefined;
  let economics=api?await economicApproval(api,payload):undefined;
  if (personal) economics = paymentApproval(personal.terms.target,
    await getPageEconomics(api! as unknown as Parameters<typeof getPageEconomics>[0], personal.terms.target, personal.blockHash), personal.economics);
  if(referral?.quote.economics) economics=paymentApproval(referral.envelope.payload.targetPage,await getPageEconomics(api! as unknown as Parameters<typeof getPageEconomics>[0],referral.envelope.payload.targetPage),referral.quote.economics);
  if (!call) throw new WalletError('INVALID', 'Unable to decode this transaction on the connected chain.');
  if(call.section==='communities') {
    if(!api||!genesisMatches||String(api.runtimeVersion.specVersion)!==String(BigInt(payload.specVersion)))throw new WalletError('INVALID','Refresh the community network before approving.');
    const decoded=api.registry.createType('Call',payload.method);
    call.args={...call.args,Privacy:'Community roles and review decisions are public on Wika. Article bodies stay on the content host.'};
    if(decoded.method==='register')call.args={...call.args,'Reserved deposit':formatAmount(BigInt(api.consts.communities!.registrationDeposit!.toString()),chain.info.decimals,chain.info.symbol),'Role':'You become lead administrator. Resigning requires a replacement administrator.'};
    if(['review','publish','revise','requestReview','withdraw'].includes(decoded.method)) {
      const view=await api.at(await api.rpc.chain.getFinalizedHead());
      const article=(await view.query.communities!.articles!(decoded.args[0]!.toString())).toJSON() as {digest:string;author:string;revision:number;round:number;state:number}|null;
      if(!article||String(article.revision)!==decoded.args[1]!.toString())throw new WalletError('INVALID','The article revision changed. Refresh before approval.');
      if(['review','publish','requestReview'].includes(decoded.method)&&String(article.round)!==decoded.args[2]!.toString())throw new WalletError('INVALID','The review round changed. Refresh before approval.');
      call.args={...call.args,'Article fingerprint':article.digest,'Article author':article.author};
    }
    if(decoded.method==='review')call.args={...call.args,Effect:decoded.args[3]!.toString()==='true'?'Approve only this exact article revision and review round.':'Request changes and invalidate this review round.'};
    if(decoded.method==='publish')call.args={...call.args,Audience:decoded.args[3]!.toString()==='0'?'Community members and configured paid readers':'Everyone'};
    if(decoded.method==='resignAdmin')call.args={...call.args,Effect:'Transfer lead administrator control to the named existing administrator and resign.'};
  }
  if(call.section==='follows') {
    if(!genesisMatches||!['follow','unfollow'].includes(call.method))throw new WalletError('INVALID','Unsupported follow operation.');
    const decoded=api!.registry.createType('Call',payload.method);
    call.args={Wallet:decoded.args[0]!.toString(),Action:call.method==='follow'?'Follow wallet':'Unfollow wallet',Privacy:'This relationship and its history are public. Notifications stay separate.'};
  }
  if(call.section==='purchases') {
    if(!api||!genesisMatches||String(api.runtimeVersion.specVersion)!==String(BigInt(payload.specVersion)))throw new WalletError('INVALID','Refresh the billing network before approving.');
    const decoded=api.registry.createType('Call',payload.method);
    if(decoded.method==='authorizeSubscription') {
      const [merchant,amount,terms,first,interval,retry,max]=decoded.args;
      const price=BigInt(amount!.toString()),seconds=Number(interval!.toString()),count=Number(max!.toString());
      call.args={Merchant:merchant!.toString(),'Each payment':formatAmount(price,chain.info.decimals,chain.info.symbol),'Maximum total':formatAmount(price*BigInt(count),chain.info.decimals,chain.info.symbol),'Payment limit':String(count),'Every':`${seconds} seconds`,'First payment':new Date(Number(first!.toString())*1000).toLocaleString(),'Last cycle ends':new Date((Number(first!.toString())+seconds*count)*1000).toLocaleString(),'Retry window':`${retry!.toString()} seconds`,'Terms fingerprint':terms!.toString(),'Permission':'Allows merchant charges while this wallet is locked. Cancel in Settings → Subscriptions. Merchant pays renewal fees.'};
    }else if(decoded.method==='cancelSubscription')call.args={Subscription:decoded.args[0]!.toString(),Effect:'Stop future payments after confirmation. Keep already-paid access.'};
    else throw new WalletError('INVALID','Use the Wika checkout API to review complete purchase terms.');
  }
  const comment = api && genesisMatches ? commentApproval(api, payload) : undefined;
  const pageTags = submission === 'pageTags' && api ? await pageTagsApproval(api, payload) : undefined;
  if (submission === 'comment' && !comment) throw new WalletError('INVALID', 'Expected a comment transaction on this network.');
  const toolbar = await toolbarTarget(origin, context);
  const fee = api ? await estimateFee(api, payload) : null;
  const networkId = chain.info.networkId;
  const endpoint = chain.info.endpoint;
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signPayload',
    origin,
    address: account.address,
    accountName: account.name,
    call,
    networkName: chain.info.networkName,
    networkId,
    fee,
    raw: {
      method: payload.method,
      genesisHash: payload.genesisHash,
      specVersion: String(payload.specVersion),
      nonce: String(payload.nonce),
      tip: String(payload.tip),
    },
    genesisMatches,
    economics,
    comment,
    pageTags,
    referral: referral ? { target: referral.envelope.payload.targetPage, source: referral.envelope.payload.sourcePage,
      owner: String((await api!.query.owners!.owners!(referral.envelope.payload.sourcePage)).toJSON()), recipient: referral.quote.terms.recipient, amount: referral.quote.terms.referralAmount,
      cost: referral.quote.terms.cost, count: referral.quote.terms.count } : undefined,
    createdAt: Date.now(),
  }, toolbar);
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');
  if (referral) {
    const freshApi = await currentApi();
    await referralApproval(freshApi, payload, context);
  }

  if (pageTags) await pageTagsApproval(api!, payload);
  if(call.section==='purchases') {
    if(!api||api!==await currentApi()||BigInt(api.runtimeVersion.specVersion.toString())!==BigInt(payload.specVersion))throw new WalletError('INVALID','Billing network changed. Review again.');
    if(call.method==='authorizeSubscription') {
      const original=api.registry.createType('Call',payload.method),firstDue=Number(original.args[3]!.toString());
      const now=Math.floor(Number((await api.query.timestamp!.now!()).toString())/1000);
      if(now+12>=firstDue)throw new WalletError('INVALID','This billing review expired. Return to the merchant and review a new start time.');
    }
  }
  const pair = await getPair(account.id);
  if(economics) {
    const current=await currentApi();
    if(!current || current.genesisHash.toHex()!==payload.genesisHash || BigInt(current.runtimeVersion.specVersion.toString())!==BigInt(payload.specVersion))throw new WalletError('INVALID','Network or runtime changed before signing.');
    await economicApproval(current,payload);
    if (personal) await personalApproval(current, payload);
    if(referral)await referralApproval(current,payload,context);
  }
  // Use the live registry for this chain; otherwise a bare registry with the payload's extensions.
  let registry = api?.registry;
  if (!registry || !genesisMatches) {
    const bare = new TypeRegistry();
    bare.setSignedExtensions(payload.signedExtensions);
    registry = bare;
  }
  if (referral) {
    const tab = await browser.tabs.get(context.tabId!);
    requireHostContext(referral.envelope.payload.sourcePage,context,tab.url);
    if (api?.genesisHash.toHex() !== payload.genesisHash) throw new WalletError('FORBIDDEN', 'Chain changed before signing.');
  }
  let genericId:string|undefined;
  if(!submission){
    if(!api||!genesisMatches||api!==await currentApi()||chain.info.networkId!==networkId||chain.info.endpoint!==endpoint||BigInt(api.runtimeVersion.specVersion.toString())!==BigInt(payload.specVersion))throw new WalletError('INVALID','Network changed. Review this transaction again.');
    genericId=await genericIntent(api,account,origin,payload.method,`${call.section}.${call.method}`,String(payload.nonce),fee);
  }
  let signature:import('@/shared/types').Hex;
  try{signature=registry.createType('ExtrinsicPayload', payload, { version: payload.version }).sign(pair).signature as import('@/shared/types').Hex;}
  catch(error){if(genericId)await patchActivity(genericId,{status:'failed',error:'Signing failed before a signature was returned.'});throw error;}
  if(genericId&&api&&call.section!=='purchases'){const tx=api.tx(api.registry.createType('Call',payload.method));tx.addSignature(payload.address,signature,payload);await patchActivity(genericId,{txHash:tx.hash.toHex() as import('@/shared/types').Hex});void observeGeneric(api,genericId);}
  const id = ++signId;
  if(api&&call.section==='purchases'){
    const tx=api.tx(api.registry.createType('Call',payload.method));tx.addSignature(payload.address,signature,payload);
    const args=api.registry.createType('Call',payload.method).args;
    await recordSignedBilling(api,account,tx.hash.toHex() as import('@/shared/types').Hex,{kind:'billing',action:call.method==='authorizeSubscription'?'authorize':'cancel',genesisHash:api.genesisHash.toHex(),...(call.method==='cancelSubscription'?{mandateId:args[0]!.toString()}:{merchant:args[0]!.toString(),amount:args[1]!.toString()})},fee,true,genericId);
  }
  if (!submission || (!comment && !pageTags) || !api) return { id, signature };
  if (api !== await currentApi() || chain.info.networkId !== networkId ||
      BigInt(api.runtimeVersion.specVersion.toString()) !== BigInt(payload.specVersion)) {
    throw new WalletError('INVALID', 'Network or runtime changed before submission.');
  }
  const tx = api.tx(api.registry.createType('Call', payload.method));
  tx.addSignature(payload.address, signature, payload);
  let optimistic: Omit<import('@wika/shared/optimistic').OptimisticAction,'id'|'status'|'createdAt'> | undefined;
  if (comment && preview) {
    const page = comment.action === 'publish' ? comment.page : u8aToString((await api.query.comments!.comments!(comment.id) as unknown as {unwrap():{page:{toU8a(bare:boolean):Uint8Array}}}).unwrap().page.toU8a(true));
    if (canonicalPageUrl(preview.page) !== page || (comment.action !== 'delete' && blake2AsHex(new TextEncoder().encode(encodeCommentContent(preview.text ?? '',preview.type ?? null,preview.quote)),256) !== comment.bodyHash))
      throw new WalletError('INVALID','The comment preview does not match the signed transaction.');
    optimistic = {author:account.address,network:payload.genesisHash,page,kind:comment.action,
      ...(comment.action === 'delete' ? {} : {text:preview.text,type:preview.type,quote:preview.quote}),
      ...(comment.action === 'publish' ? {parentId:comment.parent} : {commentId:comment.id,revision:(BigInt(comment.revision)+(comment.action === 'edit'?1n:0n)).toString()})};
  }
  if (api !== await currentApi() || chain.info.networkId !== networkId) throw new WalletError('INVALID','Network changed before submission.');
  const receipt = await watchCommentTransaction({ api, tx, account, networkId, endpoint, fee, optimistic, comment: pageTags ? { action: 'pageTags', ...pageTags } : comment! });
  return { id, signature, receipt };
}


export async function dappAuthorizeCommentUpload(
  origin: string, payload: ParsedPayload<'dapp.authorizeCommentUpload'>, context: SiteContext,
) {
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  if (!discovery || origin !== new URL(discovery).origin) {
    throw new WalletError('FORBIDDEN', 'Comment uploads are only available on Wika Discovery.');
  }
  const { address, text, bodyHash, genesisHash, expiresAt } = payload;
  const content = payload.type === undefined && !payload.quote ? text : encodeCommentContent(text, payload.type ?? null, payload.quote);
  const bytes = new TextEncoder().encode(content);
  if (!text.isWellFormed() || !text.trim() || new TextEncoder().encode(text).length > 4096 ||
      blake2AsHex(bytes, 256) !== bodyHash || !/^0x[0-9a-f]{64}$/.test(genesisHash) ||
      expiresAt <= Date.now() || expiresAt > Date.now() + COMMENT_UPLOAD_AUTH_MS) {
    throw new WalletError('INVALID', 'The comment text or upload authorization is invalid.');
  }
  // Matches Discovery's comment-upload-message.js wire format.
  const data = stringToHex(commentUploadMessage({origin,genesisHash,hash:bodyHash,expiresAt}));
  return reviewRawMessage(origin, { address, data, type: 'bytes' }, context, { text, type: payload.type, quote: payload.quote, expiresAt, genesisHash });
}

export function dappSignRaw(origin: string, payload: SignerPayloadRaw, context: SiteContext = {}) {
  return reviewRawMessage(origin, payload, context);
}

async function reviewRawMessage(
  origin: string, payload: SignerPayloadRaw, context: SiteContext,
  commentUpload?: { quote?: import('@/shared/comment-quote').PassageQuote; text: string; type?: CommentType | null; expiresAt: number; genesisHash: string },
): Promise<{ id: number; signature: string }> {
  const account = await grantedAccountFor(origin, payload.address);
  const bytes = hexToU8a(payload.data);
  const text = isUtf8(bytes) ? u8aToString(bytes) : null;
  if (!commentUpload && u8aToString(u8aUnwrapBytes(bytes)).startsWith(COMMENT_UPLOAD_DOMAIN)) {
    throw new WalletError('INVALID', 'Use the comment upload review to sign this message.');
  }
  const personalShare = decodePersonalShareMessage(bytes);
  if (personalShare && (!u8aEq(decodeAddress(personalShare.sharer), decodeAddress(account.address))
    || BigInt(personalShare.expiresAt) <= BigInt(personalShare.issuedAt)
    || BigInt(personalShare.expiresAt) - BigInt(personalShare.issuedAt) > SHARE_LIFETIME_MS))
    throw new WalletError('INVALID', 'Personal share authorization is invalid.');
  const publishingProof = personalShare ? undefined : claimPrompt(payload.data, account.address);
  const messageGenesis = commentUpload?.genesisHash ?? personalShare?.genesisHash ?? publishingProof?.genesisHash;
  const proofNetworkId = messageGenesis ? (await getPrefs()).networkId : null;
  if (messageGenesis) {
    await chain.use(proofNetworkId!);
    const api = await chain.ready(10000);
    if (api.genesisHash.toHex() !== messageGenesis) throw new WalletError('INVALID', 'This message belongs to a different network.');
  }
  const decision = await requestApproval({
    id: crypto.randomUUID(),
    kind: 'signRaw',
    origin,
    address: account.address,
    accountName: account.name,
    data: payload.data,
    text,
    commentUpload,
    publishingProof: publishingProof ?? undefined,
    personalShare,
    createdAt: Date.now(),
  }, await toolbarTarget(origin, context));
  if (!decision.approved) throw new WalletError('REJECTED', 'Signing rejected');
  const pair = await getPair(account.id);
  if (messageGenesis && ((await getPrefs()).networkId !== proofNetworkId || (await chain.ready(10000)).genesisHash.toHex() !== messageGenesis)) throw new WalletError('INVALID', 'Network changed before signing.');
  if (commentUpload && commentUpload.expiresAt <= Date.now()) {
    throw new WalletError('INVALID', 'The comment upload authorization expired. Try again.');
  }
  // <Bytes>…</Bytes> wrapping, so a signed message can never be a valid extrinsic.
  return { id: ++signId, signature: u8aToHex(pair.sign(u8aWrapBytes(bytes))) };
}

/** Explicit purchases never use automatic-like consent. Signing and monitoring stay in the worker. */
const purchaseReviews=new Set<string>();
export async function dappPurchase(origin:string,order:import('@wika/core').PurchaseOrder,context:SiteContext) {
 const scope=order.genesisHash+':'+order.payer;
 if(purchaseReviews.has(scope))throw new WalletError('INVALID','A purchase for this wallet is already being reviewed or submitted.');
 purchaseReviews.add(scope);
 try{return await performPurchase(origin,order,context);}finally{purchaseReviews.delete(scope);}
}
async function performPurchase(origin:string,order:import('@wika/core').PurchaseOrder,context:SiteContext) {
 validatePurchaseOrder(order,origin);
 if(!origin.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) throw new WalletError('FORBIDDEN','Checkout requires HTTPS or localhost.');
 const account=await grantedAccountFor(origin,order.payer);
 const toolbar=await toolbarTarget(origin,context);
 const api=await currentApi();
 if(!api||api.genesisHash.toHex()!==order.genesisHash||!api.tx.purchases?.purchase) throw new WalletError('INVALID','Connect to a network with Wika purchases enabled.');
 const duplicate=(await getActivity()).find(e=>e.params.kind==='purchase'&&e.params.orderRef===order.orderRef&&e.params.genesisHash===order.genesisHash&&e.status!=='failed');
 if(duplicate) throw new WalletError('INVALID','This order is already paid or pending. Restore its status on the website before trying again.');
 const tx=api.tx.purchases.purchase(order.merchant,order.amount,order.expiresAt,order.salt,order.termsHash);
 const header=await api.rpc.chain.getHeader();
 if(header.number.toNumber()>order.expiresAt || order.expiresAt-header.number.toNumber()>Number(api.consts.purchases!.maxOrderLifetime!.toString())) throw new WalletError('INVALID','Order expired or has an unsupported lifetime.');
 const quote=await tx.paymentInfo(account.address);
 const fee=quote.partialFee.toString();
 const networkId=chain.info.networkId,endpoint=chain.info.endpoint;
 const version=api.runtimeVersion.specVersion.toString();
 await toolbarTarget(origin,context);
 const decision=await requestApproval({id:crypto.randomUUID(),kind:'signPayload',origin,address:account.address,accountName:account.name,
  call:{section:'purchases',method:'purchase',args:{merchant:order.merchant,amount:formatAmount(BigInt(order.amount),chain.info.decimals,chain.info.symbol),order:order.orderRef}},
  networkName:chain.info.networkName,networkId,fee,raw:{method:tx.method.toHex(),genesisHash:order.genesisHash,specVersion:version,nonce:'automatic',tip:'0'},genesisMatches:true,purchase:order,createdAt:Date.now()},toolbar);
 if(!decision.approved) throw new WalletError('REJECTED','Purchase rejected');
 const tab=await browser.tabs.get(toolbar.tabId);
 if(!tab.active||tab.url!==toolbar.url || api!==await currentApi()||networkId!==chain.info.networkId||version!==api.runtimeVersion.specVersion.toString() || (await getPrefs()).selectedAccount!==account.id) throw new WalletError('INVALID','Account, network or requesting page changed. Review again.');
 await toolbarTarget(origin,context);
 if((await api.rpc.chain.getHeader()).number.toNumber()>order.expiresAt) throw new WalletError('INVALID','Order expired. Request a new order.');
 if(BigInt((await tx.paymentInfo(account.address)).partialFee.toString())>BigInt(fee)) throw new WalletError('INVALID','Network fee increased. Review again.');
 const pair=await getPair(account.id);
 // Persist intent before signing/broadcast. Unknown outcomes must never silently resubmit.
 const now=Date.now(),entry=await upsert({id:context.operationId??crypto.randomUUID(),accountId:account.id,address:account.address,networkId,endpoint,
  params:{kind:'purchase',orderRef:order.orderRef,title:order.terms.title,merchant:order.merchant,amount:order.amount,origin,genesisHash:order.genesisHash},status:'pending',fee,createdAt:now,updatedAt:now});
 try {await tx.signAsync(pair,{nonce:-1});await patch(entry.id,{txHash:tx.hash.toHex()});} catch(error){await patch(entry.id,{status:'failed',error:'Purchase could not be signed.'});throw error;}
 return new Promise<{orderRef:string;blockHash:string;txHash:string;eventIndex:number}>((resolve,reject)=>{
  let finished=false,stop:(()=>void)|undefined;
  const finish=async(error?:string,blockHash?:string,eventIndex?:number)=>{if(finished)return;finished=true;clearTimeout(timer);stop?.();await patch(entry.id,{status:error?(blockHash?'failed':'unknown'):'finalized',blockHash:blockHash as `0x${string}`|undefined,error});if(error)reject(new WalletError('INVALID',error));else resolve({orderRef:order.orderRef,blockHash:blockHash!,txHash:tx.hash.toHex(),eventIndex:eventIndex!});};
  const timer=setTimeout(()=>void finish('Purchase status is unknown. Recover this order on the website before paying again.'),90000);
  tx.send(({status,dispatchError,events})=>{
   if(finished)return;
   if(status.isInBlock)void patch(entry.id,{status:'inBlock',blockHash:status.asInBlock.toHex()});
   if(status.isRetracted)void patch(entry.id,{status:'sending',blockHash:undefined});
   if(status.isFinalized){
    const blockHash=status.asFinalized.toHex();
    if(dispatchError){void finish(dispatchError.toString(),blockHash);return;}
    const receipt=events.find(({event})=>event.section==='purchases'&&event.method==='Purchased'&&event.data[3]?.toString()===order.orderRef);
    if(!receipt){void finish('No matching finalized purchase receipt. Recover the order before retrying.');return;}
    // Merchant independently resolves the event's global block index using the transaction hash.
    void api.at(blockHash).then(async state=>{
      const all=await state.query.system!.events!();
      const index=Array.from(all as unknown as {event:{section:string;method:string;data:{toString():string}[]}}[]).findIndex(({event})=>event.section==='purchases'&&event.method==='Purchased'&&event.data[3]?.toString()===order.orderRef);
      if(index<0)throw Error('Missing purchase event');
      await finish(undefined,blockHash,index);
    }).catch(()=>void finish('Could not read the finalized purchase receipt. Recover this order on the website.'));
   } else if(status.isInvalid||status.isDropped||status.isUsurped||status.isFinalityTimeout)void finish('Purchase status is unknown. Recover this order before trying again.');
  }).then(unsubscribe=>{if(finished)unsubscribe();else stop=unsubscribe;},()=>void finish('Could not confirm purchase. Recover this order before trying again.'));
 });
}

/** Bookmark-only login uses the normal toolbar approval, never a new window. */
export async function approveBookmarkAccess(origin:string,accountId:string,message:string,context:SiteContext):Promise<string> {
  const account=(await grantedAccounts(origin)).find(a=>a.id===accountId);
  if(!account)throw new WalletError('FORBIDDEN','Connect this wallet to Discovery first.');
  const toolbar=await toolbarTarget(origin,context);
  const decision=await requestApproval({id:crypto.randomUUID(),kind:'signRaw',origin,address:account.address,accountName:account.name,
    data:stringToHex(message),text:message,bookmarkSync:true,createdAt:Date.now()},toolbar);
  if(!decision.approved)throw new WalletError('REJECTED','Saved-page sync was not approved.');
  if((await getPrefs()).selectedAccount!==accountId)throw new WalletError('FORBIDDEN','The selected wallet changed. Enable sync again.');
  await toolbarTarget(origin,context);
  return u8aToHex((await getPair(accountId)).sign(u8aWrapBytes(stringToU8a(message))));
}

export async function approveNotificationAccess(origin:string,accountId:string,message:string,context:SiteContext):Promise<string> {
  const account=(await grantedAccounts(origin)).find(a=>a.id===accountId);
  if(!account)throw new WalletError('FORBIDDEN','Connect this wallet to Discovery first.');
  const toolbar=await toolbarTarget(origin,context);
  const decision=await requestApproval({id:crypto.randomUUID(),kind:'signRaw',origin,address:account.address,accountName:account.name,
    data:stringToHex(message),text:message,createdAt:Date.now()},toolbar);
  if(!decision.approved)throw new WalletError('REJECTED','Notification sync was not approved.');
  if((await getPrefs()).selectedAccount!==accountId)throw new WalletError('FORBIDDEN','The selected wallet changed. Enable sync again.');
  await toolbarTarget(origin,context);
  return u8aToHex((await getPair(accountId)).sign(u8aWrapBytes(stringToU8a(message))));
}
