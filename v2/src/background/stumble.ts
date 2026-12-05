import {openWalletPopup} from './wallet-display';
import {bookmarksInCollection} from '@wika/shared/bookmarks';
import {getBookmarks,cachedBookmarks,setBookmark} from './bookmarks';
import { normalizeExploreUrl, createExploreSelection, restoreExploreSelection, hasNextExplore, moveExplore, explorePreferences, changeExplorePreferences, type ExploreSelection, type ExploreLoad } from '@wika/shared/explore';
import { browser, type Browser } from 'wxt/browser';
import { WalletError } from '@/shared/errors';
import { commentPopupKey, stumbleActionSchema, stumbleKey, type OpenExplore, type StumbleSession, type StumbleStart, type StumbleState, type StumbleResponse } from '@/shared/stumble';
import { sharedLikeReviewKey,hasReferralTag } from '@/shared/share-link';
import { getSession, setSessionValue, removeSession, getPrefs, getActivity } from './storage';
import { discoveryFetch, discoveryOrigin } from './discovery';
import { getStatus, getAccount } from './accounts';
import { chain } from './chain';
import { discussionPageForTab } from '@/shared/discussion';
import { tryAutoLike } from './auto-like';
import {pageReferral} from './referral-cache';
import {validatePreferences} from '@/shared/feed-preferences';
import {persistDiscoveryPreferences} from './discovery-preferences';

const LIFE = 45 * 60 * 1000;
const locks = new Map<number, Promise<unknown>>();
const loadExplore: ExploreLoad = filters => discoveryFetch({route:'feed',...filters,cursor:filters.cursor??''}) as ReturnType<ExploreLoad>;
type Context = { origin?: string; tabId?: number; frameId?: number; url?: string; documentId?: string };
const pageUrl = normalizeExploreUrl;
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
  const source = await browser.tabs.get(ctx.tabId);
  if(!await currentDocument({url:ctx.url,documentId:ctx.documentId},source))throw new WalletError('FORBIDDEN','Return to Discovery to start exploring.');
  active(source,{...ctx,url:source.url});
  if (new URL(source.url!).origin !== origin) throw new WalletError('FORBIDDEN','Open Wika Discovery to start.');
  const config = await discoveryFetch({route:'config'}) as {genesisHash?:string};
  if (config.genesisHash !== input.genesisHash) throw new WalletError('INVALID','Discovery changed networks. Refresh it before exploring.');
  const selection = input.selection ? restoreExploreSelection(input.selection,pageUrl) : createExploreSelection({...input,cursor:input.cursor??null,topic:input.topic??null},pageUrl);
  return openExploreTab(selection,input.genesisHash,ctx,source,'discovery');
}

async function openExploreTab(selection: ExploreSelection, genesisHash: string, ctx: Context, source: Browser.tabs.Tab, sourceKind:'discovery'|'playlist'): Promise<{ok:true;count:number}> {
  const sourceAgain = await browser.tabs.get(ctx.tabId!);
  if(!await currentDocument({url:ctx.url,documentId:ctx.documentId},sourceAgain))throw new WalletError('FORBIDDEN','The source page changed while starting Explore.');
  active(sourceAgain,{...ctx,url:source.url});
  return createExploreTab(selection,genesisHash,ctx.tabId!,source.url!,source.windowId,sourceKind);
}
async function createExploreTab(selection:ExploreSelection,genesisHash:string,sourceTabId:number,sourceUrl:string,windowId:number,sourceKind:'discovery'|'playlist'):Promise<{ok:true;count:number}> {
  // Create blank first, save the session, then navigate: content scripts must see
  // the session on their first request. The source stays open for LAN API relay.
  const tab = await browser.tabs.create({windowId:windowId,active:false,url:'about:blank'});
  if (tab.id === undefined) throw new WalletError('INTERNAL','Could not open an exploration tab.');
  try {
    await setSessionValue(stumbleKey(tab.id), { id:crypto.randomUUID(), sourceTabId, sourceUrl,
      genesisHash, sourceKind, ...selection, collapsed:false, expiresAt:Date.now()+LIFE });
    await browser.tabs.update(tab.id,{url:selection.pages[selection.position],active:true});
  } catch(error) { await removeSession([stumbleKey(tab.id)]); await browser.tabs.remove(tab.id); throw error; }
  return {ok:true,count:selection.pages.length};
}

/** Trusted native Saved action: no website-supplied queue or automatic consent. */
export async function exploreSavedBookmarks(collectionId='all'){
  const saved=await getBookmarks();
  const items=bookmarksInCollection(saved.items,collectionId);
  if(!saved.enabled||!items.length)throw new WalletError('INVALID','Save a page before exploring your list.');
  const [origin,genesisHash]=JSON.parse(saved.scope) as [string,string];
  const selection=restoreExploreSelection({pages:items.slice(0,200).map(item=>item.url),position:0,cursor:null,sort:'new',period:'all',topic:null,untagged:'include',content:'all'},pageUrl);
  const [tab]=await browser.tabs.query({active:true,currentWindow:true});
  if(!tab)throw new WalletError('INVALID','Open a browser window to explore saved pages.');
  return createExploreTab(selection,genesisHash,-1,origin+'/?saved=1',tab.windowId,'playlist');
}

/** Optional developer playlist: browsing grants no wallet/site permissions. */
export async function openExplore(input: OpenExplore, ctx: Context): Promise<{ok:true;count:number}> {
  if(!ctx.origin||ctx.tabId===undefined||ctx.frameId!==0||!input.gesture)throw new WalletError('FORBIDDEN','Click Explore on the source page.');
  const origin=new URL(ctx.origin);
  const local=origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
  if(origin.protocol!=='https:'&&!local)throw new WalletError('FORBIDDEN','Explore requires HTTPS or localhost for development.');
  const source=await browser.tabs.get(ctx.tabId);
  if(!source.url||new URL(source.url).origin!==ctx.origin||!await currentDocument({url:ctx.url,documentId:ctx.documentId},source))throw new WalletError('FORBIDDEN','Return to the source page to start Explore.');
  active(source,{...ctx,url:source.url});
  let selection:ExploreSelection;
  try {
    const targets=input.pages.map(page=>pageUrl(page.url));
    const pages=[...new Set(targets)];
    selection=restoreExploreSelection({pages,position:pages.indexOf(targets[input.position??0]!),cursor:null,sort:'new',period:'all',topic:null,untagged:'include',content:'all'},pageUrl);
  }catch{throw new WalletError('BAD_REQUEST','Use valid HTTP or HTTPS page addresses and a valid starting position.');}
  return openExploreTab(selection,input.genesisHash,ctx,source,'playlist');
}

function navigationState(session: StumbleSession, url: string | null): StumbleState {
  return {queued:session.sourceKind!=='browsing',awayFromArticle:session.sourceKind!=='browsing'&&url!==session.pages[session.position],sourceLabel:session.sourceKind==='playlist'?'Back to '+new URL(session.sourceUrl).hostname:'Back to Discovery',configurable:session.sourceKind!=='playlist'&&session.sourceKind!=='browsing',offset:session.offset,collapsed:session.collapsed, position:session.position+1,total:session.pages.length,
    hasMore:hasNextExplore(session),wallet:'unavailable',liked:false,pending:false,unknown:false,review:false,supported:Boolean(url)};
}

async function stateFor(session: StumbleSession, url: string | null, tabId: number): Promise<StumbleState> {
  const base = navigationState(session,url);
  const bookmarks=await cachedBookmarks().catch(()=>null);
  base.saved=Boolean(bookmarks?.items.some(item=>item.url===url));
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
    if(session.sourceKind!=='browsing'&&api.genesisHash.toHex()!==session.genesisHash)return {...local,wallet:'network'};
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
    let session=await getSession(stumbleKey(tabId));
    const tab=await browser.tabs.get(tabId);
    // Ordinary browsing is strictly opt in. A closed toolbar stays dismissed
    // for this tab across navigation, rather than reappearing on the next poll.
    const prefs=await getPrefs();
    if(session?.sourceKind==='browsing'&&!prefs.browsingToolbar) {
      await removeSession([stumbleKey(tabId)]);return {state:null};
    }
    if(session&&session.sourceKind!=='browsing'&&session.expiresAt<Date.now()) {
      if(request.action!=='peek')await removeSession([stumbleKey(tabId)]);
      return {state:null};
    }
    if(!session) {
      if(!['peek','get'].includes(request.action)||!prefs.browsingToolbar||await getSession(`toolbarDismissed:${tabId}`)
          ||!tab.url||!/^https?:/.test(tab.url)||!await currentDocument(sender,tab))return {state:null};
      session={id:crypto.randomUUID(),sourceKind:'browsing',sourceTabId:tabId,sourceUrl:tab.url,genesisHash:'',
        pages:[],position:0,cursor:null,sort:'new',period:'all',topic:null,untagged:'include',content:'all',collapsed:false,expiresAt:Number.MAX_SAFE_INTEGER};
      await setSessionValue(stumbleKey(tabId),session);
    }
    // Read current browser URL, never a target supplied by a website. Redirects
    // and manual navigation keep the bar, but likes/comments belong to that URL.
    if(!tab.url||!await currentDocument(sender,tab))return {state:null};
    const url=discussionPageForTab(tab.url,import.meta.env.WXT_DISCOVERY_URL);
    if(request.action==='peek')return {state:{...navigationState(session,url),initializing:true}};
    if(request.action==='get')return {state:await stateFor(session,url,tabId)};
    active(tab,{frameId:sender.frameId,url:tab.url});
    if(!(await browser.windows.get(tab.windowId)).focused)throw new WalletError('FORBIDDEN','Return to this browser window.');
    if((request.action==='settings'||request.action==='saveSettings'||request.action==='previous'||request.action==='next'||request.action==='article'||request.action==='discovery')&&session.sourceKind==='browsing')throw new WalletError('FORBIDDEN','Ordinary browsing has no Explore queue.');
    if((request.action==='settings'||request.action==='saveSettings')&&session.sourceKind==='playlist')throw new WalletError('FORBIDDEN','This playlist is supplied by its developer and has no Discovery feed settings.');
    if(request.action==='settings') {
      const preferences=explorePreferences(session);
      return {preferences};
    }
    if(request.action==='saveSettings') {
      const preferences=validatePreferences(request.preferences);
      if(!preferences)throw new WalletError('BAD_REQUEST','Choose at least one valid topic.');
      const config=await discoveryFetch({route:'config'}) as {genesisHash?:string};
      if(config.genesisHash!==session.genesisHash)throw new WalletError('INVALID','Discovery changed networks. Return to Discovery to start a new selection.');
      const selection=await changeExplorePreferences(session,preferences,tab.url,loadExplore,pageUrl);
      const [latest,current]=await Promise.all([getSession(stumbleKey(tabId)),browser.tabs.get(tabId)]);
      if(latest?.id!==session.id||current.url!==tab.url||!current.active||!(await browser.windows.get(tab.windowId)).focused)
        throw new WalletError('FORBIDDEN','The page changed while saving. Open settings and try again.');
      const next:StumbleSession={...session,...selection,expiresAt:Date.now()+LIFE};
      await setSessionValue(stumbleKey(tabId),next);
      let sync;
      try{sync=await persistDiscoveryPreferences({...preferences,updatedAt:Date.now()});}
      catch(error){await setSessionValue(stumbleKey(tabId),session);throw error;}
      const empty=next.position+1===next.pages.length&&!next.cursor;
      return {state:await stateFor(next,url,tabId),message:empty?'Preferences saved. No pages match yet; change your selection to keep exploring.':
        sync.open&&!sync.synced?'Saved for Explore. Discovery could not save to site storage; allow storage there to sync.':'Preferences saved. Next will use your new selection.'};
    }
    if(request.action==='move') {
      if(!request.offset)throw new WalletError('BAD_REQUEST','Missing Explore position.');
      session.offset=request.offset;await setSessionValue(stumbleKey(tabId),session);return {};
    }
    if(request.action==='stop') {await setSessionValue(`toolbarDismissed:${tabId}`,true);await removeSession([stumbleKey(tabId),commentPopupKey(tabId)]);return {state:null};}
    if(request.action==='collapse'||request.action==='expand') {
      session.collapsed=request.action==='collapse';await setSessionValue(stumbleKey(tabId),session);return {state:await stateFor(session,url,tabId)};
    }
    if(request.action==='wallet') {
      await removeSession([commentPopupKey(tabId)]);
      const opened=await openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true).catch(()=>false);
      return {opened,message:opened?'':'Click the Wika icon in the browser toolbar to open your wallet.'};
    }
    if(request.action==='article') {
      await browser.tabs.update(tabId,{url:session.pages[session.position]});return {};
    }
    if(request.action==='discovery') {
      const source=await browser.tabs.get(session.sourceTabId).catch(()=>null);
      const expectedOrigin=new URL(session.sourceUrl).origin;
      if(source?.url&&new URL(source.url).origin===expectedOrigin)await browser.tabs.update(source.id!,{active:true});
      else await browser.tabs.create({url:session.sourceUrl,active:true});
      return {};
    }
    if(request.action==='previous'||request.action==='next') {
      const result=await moveExplore(session,request.action,loadExplore,pageUrl);
      const current=await browser.tabs.get(tabId);
      if(current.url!==tab.url||!current.active||!(await browser.windows.get(tab.windowId)).focused)throw new WalletError('FORBIDDEN','This page changed while loading. Try again.');
      const next:StumbleSession={...session,...result.selection};
      await setSessionValue(stumbleKey(tabId),next);
      if(!result.moved)return {state:await stateFor(next,url,tabId),...(request.action==='next'?{message:session.sourceKind==='playlist'?'You reached the end of this playlist. Return to its source for more pages.':'You reached the end of this selection. Return to Discovery for a fresh set.'}:{})};
      try {await browser.tabs.update(tabId,{url:next.pages[next.position]});}
      catch(error){await setSessionValue(stumbleKey(tabId),session);throw error;}
      return {};
    }
    if(!url)throw new WalletError('INVALID','This page address is not supported by Wika. You can still explore the next page.');
    if(request.action==='save') {
      const bookmarks=await getBookmarks();
      if(bookmarks.enabled&&!bookmarks.items.some(item=>item.url===url))await setBookmark({url,title:tab.title?.slice(0,300)??''},true);
      await setSessionValue(`bookmarkPopup:${tabId}`,{tabUrl:tab.url,expiresAt:Date.now()+120000});
      const opened=await openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true).catch(()=>false);
      return {opened,message:opened?'Choose a collection in Wika Wallet.':'Click the Wika icon to choose a collection.'};
    }
    if(request.action==='comments') {
      await setSessionValue(commentPopupKey(tabId),{tabUrl:tab.url,expiresAt:Date.now()+120000});
      const opened=await openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true).catch(()=>false);
      return {opened,message:opened?'':'Click the Wika icon in the browser toolbar to open comments.'};
    }
    // Explore may use Discovery consent only for the exact queued page. Manual
    // navigation, redirects to a different identity and personal referrals review.
    const state=await stateFor(session,url,tabId);
    let genesisHash=session.genesisHash;
    if(session.sourceKind==='browsing') {
      await chain.use(prefs.networkId);
      const api=await chain.ready(4000);
      genesisHash=api.genesisHash.toHex();
      const latest=await getPrefs();
      if(latest.networkId!==prefs.networkId||latest.selectedAccount!==prefs.selectedAccount)throw new WalletError('FORBIDDEN','The wallet or network changed. Click Like again.');
    }
    const visiblePersonal=hasReferralTag(tab.url);
    const personal=(await pageReferral(tabId,url,genesisHash)).token??undefined;
    if(state.pending)return {state,message:state.unknown?'Check Wallet Activity before trying again.':'Like pending.'};
    if(state.liked)return {state};
    const likePrefs=await getPrefs();const scope=JSON.stringify([likePrefs.selectedAccount,likePrefs.networkId]);
    if(request.scope!==undefined&&request.scope!==scope)throw new WalletError('FORBIDDEN','The selected wallet or network changed. Click Like again.');
    const current=await browser.tabs.get(tabId);
    if(current.url!==tab.url||!current.active)throw new WalletError('FORBIDDEN','This page changed. Click Like again.');
    let reason: string | undefined=visiblePersonal&&!personal?'This share link cannot be used here. Review a like without the personal referral.':undefined;
    const discovery=session.sourceKind==='playlist'||session.sourceKind==='browsing'?'':discoveryOrigin();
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
    if(session.sourceKind!=='playlist'&&session.sourceKind!=='browsing'&&!personal&&!visiblePersonal&&!state.review&&state.wallet==='ready'&&state.scope===scope&&request.scope===scope&&request.price!==undefined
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
      const search=new URLSearchParams({url,genesisHash,source:discovery||new URL(session.sourceKind==='browsing'?tab.url:session.sourceUrl).origin,reviewId:crypto.randomUUID(),...(personal?{personal}:{}),...(reason?{reason}:{})});
      await setSessionValue(sharedLikeReviewKey(tabId),{tabUrl:tab.url,scope,search:search.toString(),expiresAt:Date.now()+120000});
    }
    await removeSession([commentPopupKey(tabId)]);
    const opened=await openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true).catch(()=>false);
    return {opened,message:opened?'Review the like in Wika Wallet.':'Click the Wika icon in the browser toolbar to review this like.'};
  };
  // Read-only startup can paint the toolbar without waiting behind a previous
  // document's RPC lookup. Payment and navigation actions keep their serial lock.
  if(request.action==='peek')return run();
  const prior=locks.get(tabId)??Promise.resolve();
  const result=prior.catch(()=>{}).then(run);locks.set(tabId,result);
  try{return await result;}finally{if(locks.get(tabId)===result)locks.delete(tabId);}
}
