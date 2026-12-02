import { browser, type Browser } from 'wxt/browser';
import { canonicalPageUrl } from '@wika/core';
import { WalletError } from '@/shared/errors';
import { commentPopupKey, shufflePages, stumbleActionSchema, stumbleKey, type StumbleSession, type StumbleStart, type StumbleState, type StumbleResponse } from '@/shared/stumble';
import { sharedLikeReviewKey,hasReferralTag } from '@/shared/share-link';
import { getSession, setSessionValue, removeSession, getPrefs, getActivity } from './storage';
import { discoveryFetch, discoveryOrigin } from './discovery';
import { getStatus, getAccount } from './accounts';
import { chain } from './chain';
import { discussionPageForTab } from '@/shared/discussion';
import { tryAutoLike } from './auto-like';
import {pageReferral} from './referral-cache';
import {validatePreferences,preferenceFilters,type FeedPreferences} from '@/shared/feed-preferences';
import {persistDiscoveryPreferences} from './discovery-preferences';

const LIFE = 45 * 60 * 1000;
const locks = new Map<number, Promise<unknown>>();
type Context = { origin?: string; tabId?: number; frameId?: number; url?: string };
function pageUrl(raw: string) { return canonicalPageUrl(raw.split('#',1)[0]!); }
function active(tab: Browser.tabs.Tab, context: Context) {
  if (!tab.active || !tab.url || context.frameId !== 0 || context.url !== tab.url) throw new WalletError('FORBIDDEN','Return to this page to use Wika Explore.');
}

// Chromium can retain the content script's original sender.url after a
// same-document history/hash change. Bind to the live document instead; a
// different document must not inherit that authority, even at the same URL.
async function currentDocument(sender: Browser.runtime.MessageSender, tab: Browser.tabs.Tab): Promise<boolean> {
  if (!tab.url || tab.id === undefined) return false;
  if (!sender.documentId) return sender.url === tab.url;
  try {
    const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
    return Boolean(frame && frame.documentId === sender.documentId
      && (!frame.documentLifecycle || frame.documentLifecycle === 'active'));
  } catch { return false; }
}

export async function startStumble(input: StumbleStart, ctx: Context): Promise<{ ok: true; count: number }> {
  const origin = discoveryOrigin();
  if (ctx.origin !== origin || ctx.tabId === undefined || ctx.frameId !== 0 || !input.gesture) throw new WalletError('FORBIDDEN','Start exploring from Wika Discovery.');
  const source = await browser.tabs.get(ctx.tabId); active(source,ctx);
  if (new URL(source.url!).origin !== origin) throw new WalletError('FORBIDDEN','Open Wika Discovery to start.');
  const config = await discoveryFetch({route:'config'}) as {genesisHash?:string};
  if (config.genesisHash !== input.genesisHash) throw new WalletError('INVALID','Discovery changed networks. Refresh it before exploring.');
  const pages = shufflePages([...new Set(input.pages.map(item=>pageUrl(item.url)))]);
  const sourceAgain = await browser.tabs.get(ctx.tabId); active(sourceAgain,ctx);
  // Create blank first, save the session, then navigate: content scripts must see
  // the session on their first request. The source stays open for LAN API relay.
  const tab = await browser.tabs.create({windowId:source.windowId,active:false,url:'about:blank'});
  if (tab.id === undefined) throw new WalletError('INTERNAL','Could not open an exploration tab.');
  try {
    await setSessionValue(stumbleKey(tab.id), { id:crypto.randomUUID(), sourceTabId:ctx.tabId, sourceUrl:source.url!,
      genesisHash:input.genesisHash, pages, position:0, cursor:input.cursor??null,
      sort:input.sort, period:input.period, topic:input.topic??null, untagged:input.untagged, content:input.content, collapsed:false, expiresAt:Date.now()+LIFE });
    await browser.tabs.update(tab.id,{url:pages[0],active:true});
  } catch(error) { await removeSession([stumbleKey(tab.id)]); await browser.tabs.remove(tab.id); throw error; }
  return {ok:true,count:pages.length};
}

function navigationState(session: StumbleSession, url: string | null): StumbleState {
  return {offset:session.offset,collapsed:session.collapsed, position:session.position+1,total:session.pages.length,
    hasMore:session.position+1<session.pages.length||Boolean(session.cursor&&session.pages.length<500),wallet:'unavailable',liked:false,pending:false,unknown:false,review:false,supported:Boolean(url)};
}

async function stateFor(session: StumbleSession, url: string | null, tabId: number): Promise<StumbleState> {
  const base = navigationState(session,url);
  if(!url)return base;
  const status=await getStatus();
  if(status.state==='none'||!status.prefs.selectedAccount)return {...base,wallet:'setup'};
  const prefs=status.prefs;
  const scope=JSON.stringify([prefs.selectedAccount,prefs.networkId]);
  const [activity,review]=await Promise.all([getActivity(),getSession(sharedLikeReviewKey(tabId))]);
  const pending=activity.find(row=>row.accountId===prefs.selectedAccount&&row.networkId===prefs.networkId&&row.params.kind==='like'&&row.params.url===url&&['sending','pending','inBlock','unknown'].includes(row.status));
  const latestLike = activity.find(row=>row.accountId===prefs.selectedAccount&&row.networkId===prefs.networkId&&row.params.kind==='like'&&row.params.url===url);
  const local: StumbleState={...base,scope,actionStatus:latestLike ? latestLike.status === 'finalized' || latestLike.status === 'failed' || latestLike.status === 'unknown' ? latestLike.status : 'pending' : undefined,liked:Boolean(pending || latestLike?.status === 'finalized'),pending:Boolean(pending),unknown:pending?.status==='unknown',
    review:Boolean(review&&review.scope===scope&&review.expiresAt>Date.now()&&discussionPageForTab(review.tabUrl,import.meta.env.WXT_DISCOVERY_URL)===url&&new URLSearchParams(review.search).get('url')===url)};
  if(status.state==='locked')return {...local,wallet:'locked'};
  try {
    const account=await getAccount(prefs.selectedAccount!);
    await chain.use(prefs.networkId); const api=await chain.ready(4000);
    if(api.genesisHash.toHex()!==session.genesisHash)return {...local,wallet:'network'};
    const view=await api.at(await api.rpc.chain.getFinalizedHead());
    const [mine,price]=await Promise.all([
      view.query.likes!.likes!(account.address,url), view.query.likes!.likePrice!(),
    ]);
    const latest=await getPrefs();
    if(latest.networkId!==prefs.networkId||latest.selectedAccount!==prefs.selectedAccount)return base;
    return {...local,wallet:'ready',liked:!mine.isEmpty || local.liked,
      price:price.toString(),decimals:chain.info.decimals,symbol:chain.info.symbol};
  }catch{return local;}
}

export async function handleStumble(raw: unknown, sender: Browser.runtime.MessageSender): Promise<StumbleResponse> {
  const request=stumbleActionSchema.parse(raw);
  if(sender.id!==browser.runtime.id||sender.tab?.id===undefined||sender.frameId!==0||!sender.url)throw new WalletError('FORBIDDEN','Invalid exploration context.');
  const tabId=sender.tab.id;
  const run=async():Promise<StumbleResponse>=>{
    const session=await getSession(stumbleKey(tabId));
    if(!session||session.expiresAt<Date.now()) {if(session&&request.action!=='peek')await removeSession([stumbleKey(tabId)]);return {state:null};}
    const tab=await browser.tabs.get(tabId);
    // Read current browser URL, never a target supplied by a website. Redirects
    // and manual navigation keep the bar, but likes/comments belong to that URL.
    if(!tab.url||!await currentDocument(sender,tab))return {state:null};
    const url=discussionPageForTab(tab.url,import.meta.env.WXT_DISCOVERY_URL);
    if(request.action==='peek')return {state:{...navigationState(session,url),initializing:true}};
    if(request.action==='get')return {state:await stateFor(session,url,tabId)};
    active(tab,{frameId:sender.frameId,url:tab.url});
    if(!(await browser.windows.get(tab.windowId)).focused)throw new WalletError('FORBIDDEN','Return to this browser window.');
    if(request.action==='settings') {
      const preferences:FeedPreferences={version:1,topics:session.topic?session.topic.split(',').map(Number):[1,2,3,4,5,6],
        includeUncategorized:session.untagged?session.untagged==='include':!session.topic,content:session.content};
      return {preferences};
    }
    if(request.action==='saveSettings') {
      const preferences=validatePreferences(request.preferences);
      if(!preferences)throw new WalletError('BAD_REQUEST','Choose at least one valid topic.');
      const config=await discoveryFetch({route:'config'}) as {genesisHash?:string};
      if(config.genesisHash!==session.genesisHash)throw new WalletError('INVALID','Discovery changed networks. Return to Discovery to start a new selection.');
      const filters=preferenceFilters(preferences);
      const feed=await discoveryFetch({route:'feed',sort:session.sort,period:session.period,topic:filters.topic||null,
        untagged:filters.untagged,content:filters.content,cursor:''}) as {pages:{url:string}[];nextCursor:string|null};
      const [latest,current]=await Promise.all([getSession(stumbleKey(tabId)),browser.tabs.get(tabId)]);
      if(latest?.id!==session.id||current.url!==tab.url||!current.active||!(await browser.windows.get(tab.windowId)).focused)
        throw new WalletError('FORBIDDEN','The page changed while saving. Open settings and try again.');
      let anchor=session.pages[session.position]!;
      try{anchor=pageUrl(tab.url);}catch{/* Keep an anchor even on an unsupported landed URL. */}
      const unique=new Set<string>([anchor]);
      const pages=feed.pages.flatMap(page=>{try{const url=pageUrl(page.url);if(unique.has(url))return [];unique.add(url);return [url];}catch{return [];}});
      const history=session.pages.slice(0,session.position);
      const next:StumbleSession={...session,pages:[...history,anchor,...shufflePages(pages.filter(page=>!history.includes(page)))].slice(0,500),position:history.length,cursor:feed.nextCursor,
        topic:filters.topic||null,untagged:filters.untagged,content:filters.content,expiresAt:Date.now()+LIFE};
      await setSessionValue(stumbleKey(tabId),next);
      let sync;
      try{sync=await persistDiscoveryPreferences({...preferences,updatedAt:Date.now()});}
      catch(error){await setSessionValue(stumbleKey(tabId),session);throw error;}
      const empty=pages.length===0&&!feed.nextCursor;
      return {state:await stateFor(next,url,tabId),message:empty?'Preferences saved. No pages match yet; change your selection to keep exploring.':
        sync.open&&!sync.synced?'Saved for Explore. Discovery could not save to site storage; allow storage there to sync.':'Preferences saved. Next will use your new selection.'};
    }
    if(request.action==='move') {
      if(!request.offset)throw new WalletError('BAD_REQUEST','Missing Explore position.');
      session.offset=request.offset;await setSessionValue(stumbleKey(tabId),session);return {};
    }
    if(request.action==='stop') {await removeSession([stumbleKey(tabId),commentPopupKey(tabId)]);return {state:null};}
    if(request.action==='collapse'||request.action==='expand') {
      session.collapsed=request.action==='collapse';await setSessionValue(stumbleKey(tabId),session);return {state:await stateFor(session,url,tabId)};
    }
    if(request.action==='discovery') {
      const source=await browser.tabs.get(session.sourceTabId).catch(()=>null);
      if(source?.url&&new URL(source.url).origin===discoveryOrigin())await browser.tabs.update(source.id!,{active:true});
      else await browser.tabs.create({url:session.sourceUrl,active:true});
      return {};
    }
    if(request.action==='previous') {
      if(session.position===0)return {state:await stateFor(session,url,tabId)};
      session.position--;await setSessionValue(stumbleKey(tabId),session);
      try {await browser.tabs.update(tabId,{url:session.pages[session.position]});}
      catch(error){session.position++;await setSessionValue(stumbleKey(tabId),session);throw error;}
      return {};
    }
    if(request.action==='next') {
      if(session.position+1===session.pages.length&&session.cursor&&session.pages.length<500) {
        const feed=await discoveryFetch({route:'feed',sort:session.sort,period:session.period,topic:session.topic,untagged:session.untagged,content:session.content,cursor:session.cursor}) as {pages:{url:string}[];nextCursor:string|null};
        const seen=new Set(session.pages);
        const more=feed.pages.flatMap(page=>{try{const target=pageUrl(page.url);if(seen.has(target))return [];seen.add(target);return [target];}catch{return [];}});
        session.pages.push(...shufflePages(more).slice(0,500-session.pages.length));session.cursor=feed.nextCursor;
      }
      const current=await browser.tabs.get(tabId);
      if(current.url!==tab.url||!current.active||!(await browser.windows.get(tab.windowId)).focused)throw new WalletError('FORBIDDEN','This page changed while loading. Click Next again.');
      if(session.position+1>=session.pages.length) {await setSessionValue(stumbleKey(tabId),session);return {state:await stateFor(session,url,tabId),message:'You reached the end of this selection. Return to Discovery for a fresh set.'};}
      session.position++;await setSessionValue(stumbleKey(tabId),session);
      try {await browser.tabs.update(tabId,{url:session.pages[session.position]});}
      catch(error){session.position--;await setSessionValue(stumbleKey(tabId),session);throw error;}
      return {};
    }
    if(!url)throw new WalletError('INVALID','This page address is not supported by Wika. You can still explore the next page.');
    if(request.action==='comments') {
      await setSessionValue(commentPopupKey(tabId),{tabUrl:tab.url,expiresAt:Date.now()+120000});
      const opened=await browser.action.openPopup({windowId:tab.windowId}).then(()=>true).catch(()=>false);
      return {opened,message:opened?'':'Click the Wika icon in the browser toolbar to open comments.'};
    }
    // Explore may use Discovery consent only for the exact queued page. Manual
    // navigation, redirects to a different identity and personal referrals review.
    const state=await stateFor(session,url,tabId);
    const visiblePersonal=hasReferralTag(tab.url);
    const personal=(await pageReferral(tabId,url,session.genesisHash)).token??undefined;
    if(state.pending)return {state,message:state.unknown?'Check Wallet Activity before trying again.':'Like pending.'};
    if(state.liked)return {state};
    const prefs=await getPrefs();const scope=JSON.stringify([prefs.selectedAccount,prefs.networkId]);
    if(request.scope!==undefined&&request.scope!==scope)throw new WalletError('FORBIDDEN','The selected wallet or network changed. Click Like again.');
    const current=await browser.tabs.get(tabId);
    if(current.url!==tab.url||!current.active)throw new WalletError('FORBIDDEN','This page changed. Click Like again.');
    let reason: string | undefined=visiblePersonal&&!personal?'This share link cannot be used here. Review a like without the personal referral.':undefined;
    const discovery=discoveryOrigin();
    const stillActiveForReview=async()=>{
      const [latestTab,latestSession]=await Promise.all([browser.tabs.get(tabId),getSession(stumbleKey(tabId))]);
      return latestTab.active&&latestTab.url===tab.url&&(await browser.windows.get(tab.windowId)).focused
        &&latestSession?.id===session.id&&latestSession.expiresAt>Date.now();
    };
    const stillActive=async()=>{
      const [activeTab,activeSession,activePrefs]=await Promise.all([browser.tabs.get(tabId),getSession(stumbleKey(tabId)),getPrefs()]);
      return activeTab.active&&activeTab.url===tab.url&&(await browser.windows.get(tab.windowId)).focused
        &&activeSession?.id===session.id&&activeSession.expiresAt>Date.now()
        &&activeSession.pages[activeSession.position]===url
        &&JSON.stringify([activePrefs.selectedAccount,activePrefs.networkId])===scope;
    };
    if(!personal&&!visiblePersonal&&!state.review&&state.wallet==='ready'&&state.scope===scope&&request.scope===scope&&request.price!==undefined
        &&session.pages[session.position]===url&&new URL(session.sourceUrl).origin===discovery) {
      const automatic=await tryAutoLike({params:{kind:'like',url,count:1,expectedGenesisHash:session.genesisHash},
        tabId,source:discovery+'/',discovery:true,displayedPrice:request.price,stillActive});
      if(automatic===true){await removeSession([sharedLikeReviewKey(tabId),commentPopupKey(tabId)]);return {submitted:true,message:'Like sent. Waiting for confirmation…'};}
      if(typeof automatic==='string')reason=automatic;
    }
    const latest=await getPrefs();
    if(JSON.stringify([latest.selectedAccount,latest.networkId])!==scope||!await stillActiveForReview())throw new WalletError('FORBIDDEN','The page or wallet changed. Click Like again.');
    const saved=await getSession(sharedLikeReviewKey(tabId));
    if(!saved||saved.scope!==scope||saved.tabUrl!==tab.url||saved.expiresAt<Date.now()||new URLSearchParams(saved.search).get('url')!==url) {
      const search=new URLSearchParams({url,genesisHash:session.genesisHash,source:discovery,reviewId:crypto.randomUUID(),...(personal?{personal}:{}),...(reason?{reason}:{})});
      await setSessionValue(sharedLikeReviewKey(tabId),{tabUrl:tab.url,scope,search:search.toString(),expiresAt:Date.now()+120000});
    }
    await removeSession([commentPopupKey(tabId)]);
    const opened=await browser.action.openPopup({windowId:tab.windowId}).then(()=>true).catch(()=>false);
    return {opened,message:opened?'Review the like in Wika Wallet.':'Click the Wika icon in the browser toolbar to review this like.'};
  };
  // Read-only startup can paint the toolbar without waiting behind a previous
  // document's RPC lookup. Payment and navigation actions keep their serial lock.
  if(request.action==='peek')return run();
  const prior=locks.get(tabId)??Promise.resolve();
  const result=prior.catch(()=>{}).then(run);locks.set(tabId,result);
  try{return await result;}finally{if(locks.get(tabId)===result)locks.delete(tabId);}
}
