import {applyWalletDisplay,openWalletPopup,restoreWalletPopupOverrides} from './wallet-display';
import {followsGet,followsList,followsFeed,followsQuote,followsSend} from './follows';
import {profilesSearch,profilesGet,profilesQuote,profilesPublish} from './profiles';
import {notificationRequest} from './notifications';
import {walletActivity} from './activity-history';
import {restoreBillingHistory} from './billing-activity';
import {billingGet,billingQuote,billingCancel} from './billing';
import {subscriptionsGet,subscriptionsEnable,subscriptionsRevoke} from './subscriptions';
import {cancelWebsiteReviews,websiteLikes,websiteCapabilities,websiteRequest,websiteOperation,websiteConnect,nativeWebsiteRequest,quoteWebsiteLike,executeWebsiteLike,finishWebsiteRequest} from './website';
import {readPersistentWorkspace,savePersistentWorkspace} from './workspaces';
import {getCompatibility} from './compatibility';
import {getBookmarks,enableBookmarks,setBookmark,setBookmarkCollection,revokeBookmarks,dappBookmarks} from './bookmarks';
import {normalizeUrl} from '@/shared/url';
import {cachedReferral,pageReferral,forgetReferral} from './referral-cache';
import {PREFERENCE_SYNC} from '@/shared/feed-preferences';
import {mergeDiscoveryPreferences} from './discovery-preferences';
import { jumpToQuote } from './quote-navigation';
import { readDiscussion, quoteComment, submitNativeComment } from './discussion';
import { handleStumble, startStumble, openExplore, exploreSavedBookmarks } from './stumble';
import { STUMBLE_MESSAGE, stumbleKey, commentPopupKey } from '@/shared/stumble';
import { nativePageTags, readPageTags } from './page-tags';
import { autoLikeStatus, invalidateAutoLikeRequests, tryAutoLike, updateAutoLike } from './auto-like';
import { directShareUrl, sharedLikeReviewKey } from '@/shared/share-link';
import { canonicalPageUrl, decodePersonalShare, personalShareMessage, encodePersonalShare, encodeCompactPersonalShare, SHARE_LIFETIME_MS } from '@wika/core';
import { u8aToHex, u8aWrapBytes } from '@polkadot/util';
import { getNetwork } from '@/shared/networks';
import { restoreCommentHistory } from './comment-history';
import { claimActivity } from './claim-activity';
import { claimVerification, nativeClaims } from './claims';
import { mnemonicGenerate } from '@polkadot/util-crypto';
import { browser, type Browser } from 'wxt/browser';
import { serializeError, WalletError } from '@/shared/errors';
import {
  clientMessageSchema,
  DAPP_REQUESTS,
  isRequestType,
  isTopic,
  requestSchemas,
  SECRET_REQUESTS,
  subscriptionSchemas,
  type DebugSnapshot,
  type ParsedPayload,
  type RequestType,
  type ResponseMap,
  type ServerMessage,
  type Topic,
} from '@/shared/messages';
import {
  addAccount,
  getAccount,
  getStatus,
  forgetAccount,
  previewAccount,
  renameAccount,
  resetWallet,
  selectAccount,
  updatePrefs,
} from './accounts';
import { cancelAutoLock, touch } from './autolock';
import { bus } from './bus';
import { chain } from './chain';
import { ensureCrypto, exportJson, getMnemonic, getPair } from './keyring';
import { dismissLegacy, listLegacy, migrateLegacy } from './migration';
import {
  cancelToolbarApproval,
  reopenToolbarApproval,
  dappAccounts,
  dappAuthorizeCommentUpload,
  dappEnable,
  dappPurchase,
  dappSignPayload,
  dappPublishComment,
  dappSubmitComment, dappSubmitPageTags,
  dappSignRaw,
  listApprovals,
  resolveApproval,
  revokeSite,
} from './sites';
import { clearToolbarDismissals, getActivity, getSession, getPrefs, getRawLocal, getSites, removeSession, setSessionValue } from './storage';
import { estimate, getEntry, submit } from './tx';
import { changePassword, createVault, lock, unlock, verifyPassword } from './vault';

type Context = { origin?: string; tabId?: number; frameId?: number; url?: string; documentId?: string; websiteLikeClick?:boolean };
type Handler<T extends RequestType> = (payload: ParsedPayload<T>, ctx: Context) => Promise<ResponseMap[T]>;

function requireOrigin(ctx: Context): string {
  if (!ctx.origin) throw new WalletError('FORBIDDEN', 'Missing origin');
  return ctx.origin;
}

let lastSharedReview = -Infinity;
const tabNavigation = new Map<number, number>();

async function reviewSharedLike(request: ParsedPayload<'dapp.reviewSharedLike'>, ctx: Context): Promise<ResponseMap['dapp.reviewSharedLike']> {
  const origin = requireOrigin(ctx);
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  const isConfiguredSite = Boolean(discovery && origin === new URL(discovery).origin);
  const isLocalDemo = origin === 'https://localhost' && getNetwork((await getPrefs()).networkId).kind === 'local';
  const host = 'url' in request ? request.hostReferral : undefined;
  if ((!isConfiguredSite && !isLocalDemo && !host) || ctx.frameId !== 0 || ctx.tabId === undefined) {
    throw new WalletError('FORBIDDEN', 'Open this like on Wika Discovery or the referring page.');
  }
  const tabId = ctx.tabId;
  const navigation = tabNavigation.get(tabId);
  const tab = await browser.tabs.get(tabId);
  if (!tab.active || !tab.url || new URL(tab.url).origin !== origin || (host && tab.url !== ctx.url)) {
    throw new WalletError('BAD_REQUEST', 'Return to the referring tab and click Like again.');
  }

  const review = new URLSearchParams({ source: origin });
  let source: string;
  let url: string;
  try {
    // The full tab URL is a referral source only for signed host referrals.
    // Discovery's own query string can be longer than a chain page identifier.
    source = host ? canonicalPageUrl(tab.url.split('#', 1)[0]!) : origin + '/';
    if ('token' in request) {
      const { share } = decodePersonalShare(request.token);
      url = share.target;
      review.set('personal', request.token);
      review.set('genesisHash', share.genesisHash);
    } else {
      url = canonicalPageUrl(request.url);
      if (host) {
        if (host.payload.sourcePage !== source || host.payload.targetPage !== url || host.payload.genesisHash !== request.genesisHash)
          throw new Error('Referral does not match this tab or target.');
        review.set('host', JSON.stringify(host));
      }
      review.set('genesisHash', request.genesisHash);
    }
    review.set('url', url);
  } catch {
    throw new WalletError('BAD_REQUEST', 'This Wika payment link is invalid.');
  }
  if('url' in request) {
    const saved=await cachedReferral(url,request.genesisHash);
    if(saved.token){review.set('personal',saved.token);review.delete('host');}
  }
  const stillActive = async () => {
    const current = await browser.tabs.get(tabId);
    return current.active && current.url === tab.url && current.windowId === tab.windowId
      && (await browser.windows.get(tab.windowId)).focused && tabNavigation.get(tabId) === navigation;
  };
  const prefs = await getPrefs();
  const scope = JSON.stringify([prefs.selectedAccount, prefs.networkId]);
  const prior = await getSession(sharedLikeReviewKey(tabId));
  const outstanding = (await getActivity()).some(entry => entry.accountId === prefs.selectedAccount && entry.networkId === prefs.networkId
    && entry.params.kind === 'like' && entry.params.url === url && ['pending','sending','inBlock','unknown'].includes(entry.status));
  if (outstanding) throw new WalletError('DUPLICATE', 'This like is already being tracked. Open Wallet Activity before trying again.');
  if (prior?.tabUrl === tab.url && prior.expiresAt > Date.now() && prior.scope === scope && new URLSearchParams(prior.search).get('url') === url) {
    if (!await stillActive()) throw new WalletError('BAD_REQUEST', 'Return to the referring tab.');
    const opened = await openWalletPopup({ windowId: tab.windowId,tabId:tab.id }).then(() => true).catch(() => false);
    return { ok: true, opened };
  }
  if (!review.has('personal') && 'url' in request && request.likeClick && !request.reviewOnly && (host || isConfiguredSite)) {
    const submitted = await tryAutoLike({
      params: { kind: 'like', url, count: 1, expectedGenesisHash: request.genesisHash, hostReferral: host },
      tabId, source, discovery: isConfiguredSite, stillActive, displayedPrice: request.displayedPrice,
    });
    if (typeof submitted === 'string') review.set('reason', submitted);
    if (submitted === true) {
      await removeSession([sharedLikeReviewKey(tabId)]).catch(() => {});
      return { ok: true, opened: false, submitted: true };
    }
  }
  if (!await stillActive()) throw new WalletError('BAD_REQUEST', 'Return to the referring tab and click Like again.');
  if (Date.now() - lastSharedReview < 1500) {
    throw new WalletError('BAD_REQUEST', 'A wallet request was just made. Try again in a moment.');
  }
  lastSharedReview = Date.now();

  review.set('reviewId', crypto.randomUUID());
  await setSessionValue(sharedLikeReviewKey(tabId), {
    tabUrl: tab.url, scope,
    search: review.toString(),
    expiresAt: Date.now() + 120_000,
  });

  try {
    await openWalletPopup({ windowId: tab.windowId,tabId:tab.id });
    return { ok: true, opened: true };
  } catch {
    return { ok: true, opened: false };
  }
}

/** Connect lazily: the worker wakes for many reasons that do not need the chain. */
export async function ensureChain(): Promise<void> {
  await chain.use((await getPrefs()).networkId);
}

const handlers: { [T in RequestType]: Handler<T> } = {
  'dapp.websiteLikes': (input,ctx)=>websiteLikes(input,ctx),
  'dapp.getWebsiteCapabilities': (_,ctx)=>websiteCapabilities(ctx),
  'dapp.websiteRequest': (input,ctx)=>websiteRequest(input,ctx),
  'dapp.websiteOperation': ({id},ctx)=>websiteOperation(id,ctx),
  'dapp.websiteConnect': (input,ctx)=>websiteConnect(input,ctx),
  'website.current': ()=>nativeWebsiteRequest(),
  'website.quote': ({id,accountId})=>quoteWebsiteLike(id,accountId),
  'website.execute': ({id,accountId,reviewToken})=>executeWebsiteLike(id,accountId,reviewToken),
  'website.finish': ({id,rejected})=>finishWebsiteRequest(id,rejected),
  'dapp.getCompatibility': async (input,ctx) => getCompatibility(input,`${requireOrigin(ctx)}:${ctx.tabId}:${ctx.documentId ?? ctx.frameId}`),
  'workspace.read': ({scope})=>readPersistentWorkspace(scope),
  'workspace.save': workspace=>savePersistentWorkspace(workspace),
  'vault.status': () => getStatus(),
  'vault.create': async ({ password }) => {
    await createVault(password);
    await touch(true);
    return getStatus();
  },
  'vault.unlock': async ({ password }) => {
    await unlock(password);
    await touch(true);
    return getStatus();
  },
  'vault.lock': async () => {
    invalidateAutoLikeRequests();
    await lock();
    await cancelAutoLock();
    return getStatus();
  },
  'vault.changePassword': async ({ oldPassword, newPassword }) => {
    await changePassword(oldPassword, newPassword);
    return null;
  },
  'vault.reset': async () => {
    invalidateAutoLikeRequests();
    await resetWallet();
    await cancelAutoLock();
    return getStatus();
  },

  'account.generateMnemonic': async () => {
    await ensureCrypto();
    return { mnemonic: mnemonicGenerate(12) };
  },
  'account.preview': (payload) => previewAccount(payload),
  'account.add': (payload) => addAccount(payload),
  'account.rename': ({ id, name }) => renameAccount(id, name),
  'account.forget': async ({ id }) => {
    await forgetAccount(id);
    return null;
  },
  'account.select': async ({ id }) => {
    invalidateAutoLikeRequests();
    await selectAccount(id);
    return null;
  },
  'account.exportJson': async ({ id, password }) => {
    await verifyPassword(password);
    const account = await getAccount(id);
    return { json: await exportJson(id, password, account.name) };
  },
  'account.revealSeed': async ({ id, password }) => {
    await verifyPassword(password);
    return { mnemonic: await getMnemonic(id) };
  },

  'bookmarks.explore': ({collectionId})=>exploreSavedBookmarks(collectionId),
  'billing.get':()=>billingGet(),
  'follows.get':({address})=>followsGet(address),
  'follows.list':({address,kind,cursor})=>followsList(address,kind,cursor),
  'follows.feed':({cursor})=>followsFeed(cursor),
  'follows.quote':({target,following})=>followsQuote(target,following),
  'follows.send':expected=>followsSend(expected),
  'profiles.search':({q})=>profilesSearch(q),
  'profiles.get':({account})=>profilesGet(account),
  'profiles.quote':input=>profilesQuote(input),
  'profiles.publish':({input,expected})=>profilesPublish(input,expected),
  'billing.quote':({id})=>billingQuote(id),
  'billing.cancel':payload=>billingCancel(payload),
  'subscriptions.get': ()=>subscriptionsGet(),
  'subscriptions.enable': ()=>subscriptionsEnable(),
  'subscriptions.revoke': ()=>subscriptionsRevoke(),
  'notifications.request':input=>notificationRequest(input),
  'dapp.notifications':(input,ctx)=>notificationRequest(input,{origin:requireOrigin(ctx),tabId:ctx.tabId,frameId:ctx.frameId}),
  'bookmarks.get': ({sync})=>getBookmarks(sync),
  'bookmarks.enable': ()=>enableBookmarks(),
  'bookmarks.collection': ({collection,remove})=>setBookmarkCollection(collection,remove),
  'bookmarks.set': ({item,save})=>setBookmark(item,save),
  'bookmarks.revoke': ({all})=>revokeBookmarks(all),
  'dapp.bookmarks': (input,ctx)=>dappBookmarks(requireOrigin(ctx),input,ctx),
  'prefs.update': async (patch) => {
    if (patch.networkId || patch.selectedAccount) invalidateAutoLikeRequests();
    const previous=await getPrefs();
    if(patch.showSidebar!==undefined){try{await applyWalletDisplay(patch.showSidebar);}catch(error){await applyWalletDisplay(previous.showSidebar).catch(()=>{});throw error;}}
    let prefs;
    try{prefs=await updatePrefs(patch);}catch(error){if(patch.showSidebar!==undefined)await applyWalletDisplay(previous.showSidebar);throw error;}
    if (patch.browsingToolbar === true) {
      await clearToolbarDismissals();
    }
    if (patch.browsingToolbar !== undefined) {
      const tabs=await browser.tabs.query({url:['http://*/*','https://*/*']});
      await Promise.allSettled(tabs.filter(tab=>tab.id!==undefined).map(tab=>browser.tabs.sendMessage(tab.id!,{kind:'wika-wallet:toolbar-preferences'})));
    }
    if (patch.networkId) await chain.use(prefs.networkId);
    if (patch.autoLockMinutes !== undefined) await touch(true);
    return prefs;
  },
  'autoLike.status': async () => {
    await ensureChain();
    return autoLikeStatus();
  },
  'autoLike.update': ({ accountId, genesisHash, policy }) => updateAutoLike(accountId, genesisHash, policy),
  'chain.retry': async () => {
    await ensureChain();
    chain.retry();
    return null;
  },

  'referral.resolve': async ({tabId,url})=>{
    const tab=await browser.tabs.get(tabId);
    if(!tab.active||normalizeUrl(tab.url??'')!==url)return {token:null};
    const prefs=await getPrefs();await chain.use(prefs.networkId);const api=await chain.ready(4000);
    if((await getPrefs()).networkId!==prefs.networkId)throw new WalletError('INVALID','The wallet network changed.');
    return pageReferral(tabId,url,api.genesisHash.toHex());
  },
  'referral.forget': async ({token})=>{await forgetReferral(token);},
  'share.create': async ({ accountId, url }) => {
    const target = canonicalPageUrl(url.split('#', 1)[0]!);
    const settings = await getPrefs();
    await chain.use(settings.networkId);
    const api = await chain.ready(10000);
    if (!api.tx.likes?.likeWithPersonalReferral) throw new WalletError('INVALID', 'This network does not support personal referrals.');
    const pair = await getPair(accountId);
    if (pair.type !== 'sr25519') throw new WalletError('INVALID', 'Personal referrals currently require an sr25519 wallet.');
    const view = await api.at(await api.rpc.chain.getFinalizedHead());
    const clock = view.query.timestamp?.now;
    if (!clock) throw new WalletError('INVALID', 'The chain clock is unavailable.');
    const issuedAt = BigInt((await clock()).toString());
    if ((await getPrefs()).networkId !== settings.networkId) throw new WalletError('INVALID', 'Network changed. Try sharing again.');
    const share = { genesisHash: api.genesisHash.toHex(), target, sharer: pair.address,
      issuedAt: issuedAt.toString(), expiresAt: (issuedAt + SHARE_LIFETIME_MS).toString() };
    const signature = u8aToHex(pair.sign(u8aWrapBytes(personalShareMessage(share))));
    await touch();
    const token = encodePersonalShare({ share, signature });
    const direct = directShareUrl(url, token);
    if (direct) return direct;

    const configuredNode = import.meta.env.WXT_DISCOVERY_NODE_URL;
    const configuredDiscovery = !configuredNode || getNetwork(settings.networkId).endpoints.includes(configuredNode)
      ? import.meta.env.WXT_DISCOVERY_URL : undefined;
    const deployment = configuredDiscovery ??
      (getNetwork(settings.networkId).kind === 'local' ? 'https://localhost/' : undefined);
    if (!deployment) throw new WalletError('INVALID', 'Discovery is not configured for this wallet build.');
    const link = new URL('/give', deployment);
    if (link.protocol !== 'https:') throw new WalletError('INVALID', 'Discovery must use HTTPS.');
    link.hash = new URLSearchParams({ target, personal: encodeCompactPersonalShare({share,signature}), visit: url }).toString();
    return link.href;
  },
  'tx.estimate': async ({ accountId, params }) => {
    await ensureChain();
    return estimate(accountId, params);
  },
  'activity.history':async(input)=>{if(!input.offline)await ensureChain();return walletActivity(input);},
  'tx.restoreBilling':async()=>{await ensureChain();await restoreBillingHistory();return null;},
  'tx.restoreComments': async () => {
    await ensureChain();
    await restoreCommentHistory();
    return null;
  },
  'tx.submit': async ({ accountId, params }) => {
    await ensureChain();
    return submit(accountId, params);
  },
  'tx.status': ({ id }) => getEntry(id),
  'quote.jump': ({quote}) => jumpToQuote(quote),
  'dapp.jumpToQuote': ({quote},ctx) => {
    if (!import.meta.env.WXT_DISCOVERY_URL || requireOrigin(ctx) !== new URL(import.meta.env.WXT_DISCOVERY_URL).origin || ctx.frameId !== 0) throw new WalletError('FORBIDDEN','Open this action on Wika Discovery.');
    return jumpToQuote(quote);
  },
  'discussion.get': ({ page, after, sort, period,target }) => readDiscussion(page, after, sort, period,target),
  'discussion.quote': ({ action }) => quoteComment(action),
  'discussion.submit': ({ action, quote }) => submitNativeComment(action, quote),
  'tags.get': ({ url }) => readPageTags(url),
  'tags.quote': input => nativePageTags(input),
  'tags.submit': input => nativePageTags(input, input.maxFee),
  'claims.activity': () => claimActivity(),
  'claims.verification': ({ id }) => claimVerification(id),
  'claims.network': () => nativeClaims('network', {}),
  'claims.recover':payload=>nativeClaims('recover',payload),
  'claims.page': (payload) => nativeClaims('page', payload),
  'claims.period': (payload) => nativeClaims('period', payload),
  'claims.proof': (payload) => nativeClaims('proof', payload),
  'claims.quote': (payload) => nativeClaims('quote', payload),
  'claims.submit': (payload) => nativeClaims('submit', payload),

  'site.list': () => getSites(),
  'site.revoke': async ({ origin }) => {
    await revokeSite(origin);
    return null;
  },

  'legacy.list': () => listLegacy(),
  'legacy.migrate': ({ oldPassword, newPassword }) => migrateLegacy(oldPassword, newPassword),
  'legacy.dismiss': async ({ key }) => {
    await dismissLegacy(key);
    return null;
  },

  'approval.resolve': async ({ id, approved, accounts }) => {
    resolveApproval(id, approved, accounts);
    return null;
  },

  'dapp.enable': ({ appName }, ctx) => dappEnable(requireOrigin(ctx), appName, ctx),
  'dapp.startStumble': (input, ctx) => startStumble(input, ctx),
  'dapp.openExplore': (input, ctx) => openExplore(input,ctx),
  'dapp.reopenApproval': (_, ctx) => reopenToolbarApproval(requireOrigin(ctx), ctx),
  'dapp.accounts': (_, ctx) => dappAccounts(requireOrigin(ctx)),
  'dapp.discoveryLikes': async ({ genesisHash, urls }, ctx) => {
    const origin = requireOrigin(ctx);
    const discovery = import.meta.env.WXT_DISCOVERY_URL;
    if (!discovery || origin !== new URL(discovery).origin || ctx.frameId !== 0) {
      throw new WalletError('FORBIDDEN', 'Like status is only available on Wika Discovery.');
    }
    const [prefs, sites] = await Promise.all([getPrefs(), getSites()]);
    const grant = sites[origin];
    if (!grant) return { status: 'connect', liked: [] };
    if (!prefs.selectedAccount || !grant.accounts.includes(prefs.selectedAccount)) {
      return { status: 'account', liked: [] };
    }
    const account = await getAccount(prefs.selectedAccount);
    if (!account) return { status: 'account', liked: [] };
    await ensureChain();
    const api = await chain.ready(4_000);
    if (api.genesisHash.toHex() !== genesisHash) return { status: 'network', liked: [] };
    const view = await api.at(await api.rpc.chain.getFinalizedHead());
    const [values, price, activity, saved] = await Promise.all([
      urls.length ? view.queryMulti(urls.map(url => [view.query.likes!.likes!, [account.address, canonicalPageUrl(url)]])) : [],
      view.query.likes!.likePrice!().then(value => value.toString()).catch(() => undefined),
      getActivity(), ctx.tabId === undefined ? undefined : getSession(sharedLikeReviewKey(ctx.tabId)),
    ]);
    const [latest, grants] = await Promise.all([getPrefs(), getSites()]);
    if (latest.networkId !== prefs.networkId || latest.selectedAccount !== prefs.selectedAccount
      || !grants[origin]?.accounts.includes(account.id)) {
      return { status: 'account', liked: [] };
    }
    const requests: NonNullable<ResponseMap['dapp.discoveryLikes']['requests']> = activity.flatMap(entry =>
      entry.accountId === account.id && entry.networkId === prefs.networkId && entry.params.kind === 'like'
        && ['pending', 'sending', 'inBlock', 'unknown', 'finalized', 'failed'].includes(entry.status)
        ? [{ url: entry.params.url, state: entry.status === 'unknown' || entry.status === 'finalized' || entry.status === 'failed' ? entry.status : 'pending' as const, error:entry.error }] : []);
    if (saved && saved.expiresAt > Date.now() && saved.tabUrl === ctx.url && (!saved.scope || saved.scope === JSON.stringify([account.id, prefs.networkId]))) {
      const target = new URLSearchParams(saved.search).get('url');
      if (target && !requests.some(item => item.url === target)) requests.push({ url: target, state: 'review' });
    }
    return { status: 'ready', scope: JSON.stringify([account.id, prefs.networkId]), accountName: account.name, address: account.address,
      price, decimals: chain.info.decimals, symbol: chain.info.symbol, requests,
      actions:activity.flatMap(entry => entry.accountId === account.id && entry.networkId === prefs.networkId && entry.optimistic && urls.includes(entry.optimistic.page) ? [entry.optimistic] : []),
      liked: urls.filter((_, index) => !values[index]?.isEmpty) };
  },
  'dapp.reviewSharedLike': (request, ctx) => reviewSharedLike(request, ctx),
  'dapp.purchase': ({order},ctx)=>dappPurchase(requireOrigin(ctx),order,ctx),
  'dapp.signPayload': ({ payload }, ctx) => dappSignPayload(requireOrigin(ctx), payload as never, ctx),
  'dapp.submitPageTags': ({ payload }, ctx) => dappSubmitPageTags(requireOrigin(ctx), payload as never, ctx),
  'dapp.publishComment': (request,ctx) => dappPublishComment(requireOrigin(ctx),request,ctx),
  'dapp.submitComment': ({ payload, preview }, ctx) => dappSubmitComment(requireOrigin(ctx), payload as never, ctx, preview),
  'dapp.authorizeCommentUpload': (payload, ctx) => dappAuthorizeCommentUpload(requireOrigin(ctx), payload, ctx),
  'dapp.signRaw': ({ payload }, ctx) => dappSignRaw(requireOrigin(ctx), payload, ctx),

  'debug.snapshot': async () => {
    if (!import.meta.env.DEV) throw new WalletError('FORBIDDEN', 'Debug is only available in development builds');
    const storage = await getRawLocal(null);
    if (storage.vault) storage.vault = '[redacted]';
    if(storage.notificationCaches)storage.notificationCaches='[redacted]';
    if(storage.bookmarkCaches)storage.bookmarkCaches='[redacted]';
    return { connection: chain.info, messages: [...debugLog], storage } satisfies DebugSnapshot;
  },
};

// ---- Debug log (dev builds only) -------------------------------------------

const debugLog: DebugSnapshot['messages'] = [];

function record(source: string, type: string, payload: unknown, ok?: boolean): void {
  if (!import.meta.env.DEV) return;
  // Never log payloads that may carry passwords or seeds.
  const safe = isRequestType(type) && SECRET_REQUESTS.has(type) ? '[redacted]' : payload;
  debugLog.push({ at: Date.now(), source, type, payload: safe, ok });
  if (debugLog.length > 50) debugLog.shift();
}

// ---- Dispatch --------------------------------------------------------------

let startup: Promise<unknown> = Promise.resolve();

export function gateOnStartup(promise: Promise<unknown>): void {
  startup = promise.catch((err: unknown) => console.error('[startup]', err));
}

export async function dispatch(type: string, rawPayload: unknown, ctx: Context & { trusted: boolean }): Promise<unknown> {
  if (!isRequestType(type)) throw new WalletError('BAD_REQUEST', `Unknown request ${type}`);
  await startup;
  const isDapp = DAPP_REQUESTS.has(type);
  // Pages may only use dapp.*; extension pages may use everything else.
  if (ctx.trusted === isDapp) throw new WalletError('FORBIDDEN', `${type} is not allowed from this context`);
  const parsed = requestSchemas[type].safeParse(rawPayload ?? {});
  if (!parsed.success) {
    throw new WalletError('BAD_REQUEST', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  }
  if (ctx.trusted && !passiveWalletRequest(type,parsed.data)) void touch();
  const handler = handlers[type] as Handler<RequestType>;
  return handler(parsed.data as never, ctx);
}

type Unsub = () => void;

async function startTopic(topic: Topic, params: unknown, emit: (data: unknown) => void): Promise<Unsub> {
  await startup;
  switch (topic) {
    case 'status': {
      const push = () => void getStatus().then(emit);
      push();
      return bus.on('status', push);
    }
    case 'claimActivity': {
      const push = () => void claimActivity().then(emit);
      push();
      return bus.on('claimActivity', push);
    }
    case 'activity': {
      const push = () => void getActivity().then(emit);
      push();
      return bus.on('activity', push);
    }
    case 'approvals': {
      const push = () => emit(listApprovals());
      push();
      return bus.on('approvals', push);
    }
    case 'connection':
      await ensureChain();
      return chain.onConnection(emit);
    case 'balance': {
      const { address } = subscriptionSchemas.balance.parse(params);
      await ensureChain();
      return chain.subscribeBalance(address, emit);
    }
    case 'likePrice':
      await ensureChain();
      return chain.subscribeLikePrice(emit);
    case 'likeTerms':
      await ensureChain();
      return chain.subscribeLikeTerms(emit);
    case 'requestPrice':
      await ensureChain();
      return chain.subscribeRequestPrice(emit);
    case 'urlInfo': {
      const { url, address } = subscriptionSchemas.urlInfo.parse(params);
      await ensureChain();
      return chain.subscribeUrlInfo(url, address, emit);
    }
  }
}

function isTrustedSender(sender: Browser.runtime.MessageSender | undefined): boolean {
  if (!sender || sender.id !== browser.runtime.id) return false;
  return !!sender.url?.startsWith(browser.runtime.getURL('/'));
}

/** The page origin of a content-script sender, taken from the browser, never from the payload. */
export function senderOrigin(sender: Browser.runtime.MessageSender): string | undefined {
  const raw = (sender as { origin?: string }).origin ?? sender.tab?.url ?? sender.url;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function handlePort(port: Browser.runtime.Port): void {
  const subs = new Map<string, Unsub>();
  let closed = false;
  const post = (message: ServerMessage) => {
    if (!closed) port.postMessage(message);
  };

  port.onMessage.addListener((raw: unknown) => {
    const parsed = clientMessageSchema.safeParse(raw);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.kind === 'req') {
      record('port', msg.type, msg.payload);
      dispatch(msg.type, msg.payload, { trusted: true })
        .then((data) => {
          record('port', msg.type, undefined, true);
          post({ kind: 'res', id: msg.id, ok: true, data: data ?? null });
        })
        .catch((err: unknown) => {
          record('port', msg.type, undefined, false);
          post({ kind: 'res', id: msg.id, ok: false, error: serializeError(err) });
        });
    } else if (msg.kind === 'sub') {
      if (!isTopic(msg.topic)) {
        post({ kind: 'eventError', id: msg.id, error: { code: 'BAD_REQUEST', message: `Unknown topic ${msg.topic}` } });
        return;
      }
      // Placeholder so an unsub that arrives before the topic starts is honored.
      subs.set(msg.id, () => {});
      startTopic(msg.topic, msg.params ?? {}, (data) => post({ kind: 'event', id: msg.id, data }))
        .then((unsub) => {
          if (closed || !subs.has(msg.id)) unsub();
          else subs.set(msg.id, unsub);
        })
        .catch((err: unknown) => post({ kind: 'eventError', id: msg.id, error: serializeError(err) }));
    } else {
      subs.get(msg.id)?.();
      subs.delete(msg.id);
    }
  });

  port.onDisconnect.addListener(() => {
    closed = true;
    subs.forEach((unsub) => unsub());
    subs.clear();
  });
}

export function registerRouter(): void {
  browser.tabs.onUpdated.addListener((id, change) => {
    if (change.status === 'loading' || change.url) tabNavigation.set(id, (tabNavigation.get(id) ?? 0) + 1);
    if (change.status === 'loading' || change.url) {cancelToolbarApproval(id);void cancelWebsiteReviews(id).catch(()=>{});}
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    tabNavigation.delete(tabId);
    cancelToolbarApproval(tabId);
    void cancelWebsiteReviews(tabId).catch(()=>{});
    void removeSession([sharedLikeReviewKey(tabId),stumbleKey(tabId),commentPopupKey(tabId),`toolbarDismissed:${tabId}`,`bookmarkPopup:${tabId}`]).catch(() => {});
  });
  let openPopups = 0;
  browser.runtime.onConnect.addListener((port) => {
    if (!isTrustedSender(port.sender)) {
      port.disconnect();
      return;
    }
    if (port.name === 'popup-lifetime' && port.sender?.url === browser.runtime.getURL('/popup.html')) {
      openPopups++;
      port.onMessage.addListener(() => {}); // Receive the popup heartbeat.
      port.onDisconnect.addListener(() => {
        if (--openPopups === 0) {void setSessionValue('popupClosedAt', Date.now()).catch(() => {});void restoreWalletPopupOverrides().catch(()=>{});}
      });
      return;
    }
    handlePort(port);
  });

  // Content scripts relay dapp.* requests with one-shot messages.
  browser.runtime.onMessage.addListener((raw: unknown, sender, sendResponse: (r: unknown) => void) => {
    if(raw&&typeof raw==='object'&&'kind' in raw&&raw.kind===PREFERENCE_SYNC&&'value' in raw) {
      mergeDiscoveryPreferences(raw.value,sender).then(value=>sendResponse({ok:true,value})).catch(error=>sendResponse({ok:false,error:serializeError(error)}));
      return true;
    }
    if(raw&&typeof raw==='object'&&'kind' in raw&&raw.kind===STUMBLE_MESSAGE) {
      handleStumble(raw,sender).then(data=>sendResponse({ok:true,data})).catch(error=>sendResponse({ok:false,error:serializeError(error)}));
      return true;
    }
    const parsed = clientMessageSchema.safeParse(raw);
    if (!parsed.success || parsed.data.kind !== 'req') return undefined;
    const msg = parsed.data;
    const trusted = isTrustedSender(sender);
    const origin = trusted ? undefined : senderOrigin(sender);
    record(origin ?? 'extension', msg.type, msg.payload);
    dispatch(msg.type, msg.payload, { trusted, origin, tabId: sender.tab?.id, frameId: sender.frameId, url: sender.url, documentId:sender.documentId,websiteLikeClick:msg.type==='dapp.websiteRequest'&&typeof raw==='object'&&raw!==null&&'websiteLikeClick' in raw&&raw.websiteLikeClick===true })
      .then((data) => sendResponse({ kind: 'res', id: msg.id, ok: true, data: data ?? null } satisfies ServerMessage))
      .catch((err: unknown) => sendResponse({ kind: 'res', id: msg.id, ok: false, error: serializeError(err) } satisfies ServerMessage));
    return true;
  });
}

/** Background presentation refreshes must not extend an idle wallet session. */
export function passiveWalletRequest(type:string,payload:unknown):boolean{
 return type==='vault.status'||type==='claims.verification'||type==='claims.activity'||type==='tx.status'||type==='autoLike.status'||type==='follows.feed'||/\.(get|list|read|history)$/.test(type)||(type==='notifications.request'&&!!payload&&typeof payload==='object'&&'action' in payload&&payload.action==='get');
}
