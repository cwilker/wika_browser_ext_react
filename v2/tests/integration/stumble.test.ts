import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {loadBackground,createWalletWithAccount} from './helpers';
import {STUMBLE_MESSAGE,stumbleKey,commentPopupKey} from '@/shared/stumble';
import {sharedLikeReviewKey} from '@/shared/share-link';
const origin='https://discovery.test', genesis='0x'+'ab'.repeat(32);
const pages=['https://example.org/a?x=1&y=2','https://example.net/b'];
beforeEach(()=>{
 vi.stubEnv('WXT_DISCOVERY_URL',origin);
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({genesisHash:genesis})));
 vi.spyOn(fakeBrowser.windows,'get').mockImplementation((async()=>({focused:true,alwaysOnTop:false,incognito:false})) as typeof fakeBrowser.windows.get);
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
async function setup(){
 const bg=await loadBackground();const source=await fakeBrowser.tabs.create({url:origin+'/?sort=new',active:true});
 await bg.page(origin,'dapp.startStumble',{genesisHash:genesis,pages:pages.map(url=>({url})),sort:'new',topic:null,content:'hide-adult',cursor:null,gesture:true},{tabId:source.id!,frameId:0,url:source.url!});
 const target=(await fakeBrowser.tabs.query({})).find(tab=>pages.includes(tab.url??''))!;
 const module=await import('@/background/stumble');
 const send=async(action:string,extra={})=>{const tab=await fakeBrowser.tabs.get(target.id!);return module.handleStumble({kind:STUMBLE_MESSAGE,action,...extra},{id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url});};
 return {bg,source,target,send,module};
}
it('starts only from top-level Discovery with a click and keeps the source open without requiring a wallet',async()=>{
 const {bg,source,target,send}=await setup();
 expect((await fakeBrowser.tabs.get(source.id!)).url).toBe(source.url);
 expect(pages).toContain((await fakeBrowser.tabs.get(target.id!)).url);
 expect((await send('get')).state?.wallet).toBe('setup');
 const input={genesisHash:genesis,pages:[{url:pages[0]}],sort:'new',content:'all',gesture:true};
 await expect(bg.page('https://evil.test','dapp.startStumble',input,{tabId:target.id!,frameId:0,url:target.url!})).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(bg.page(origin,'dapp.startStumble',{...input,gesture:false},{tabId:source.id!,frameId:0,url:source.url!})).rejects.toMatchObject({code:'BAD_REQUEST'});
});
it('next visits each page once in the same tab, collapse persists and stop leaves the article open',async()=>{
 const {bg,target,send}=await setup();const count=(await fakeBrowser.tabs.query({})).length;
 const first=(await fakeBrowser.tabs.get(target.id!)).url;
 await send('collapse');expect((await bg.storage.getSession(stumbleKey(target.id!)))?.collapsed).toBe(true);
 await send('next');const second=(await fakeBrowser.tabs.get(target.id!)).url;expect(second).not.toBe(first);
 expect((await send('next')).message).toMatch(/end of this selection/);
 expect((await fakeBrowser.tabs.query({})).length).toBe(count);
 await send('stop');expect(await bg.storage.getSession(stumbleKey(target.id!))).toBeUndefined();
 expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(second);
});
it('manual likes and comments use the actual landed URL and native popup without creating windows or approval tabs',async()=>{
 const {bg,target,send}=await setup();await createWalletWithAccount(bg);await bg.call('vault.lock');
 const current='https://redirected.example/article?view=full';await fakeBrowser.tabs.update(target.id!,{url:current,active:true});
 const createTab=vi.spyOn(fakeBrowser.tabs,'create'),createWindow=vi.spyOn(fakeBrowser.windows,'create'),popup=vi.spyOn(fakeBrowser.action,'openPopup');
 await send('comments');expect(await bg.storage.getSession(commentPopupKey(target.id!))).toMatchObject({tabUrl:current});
 await send('like');const saved=await bg.storage.getSession(sharedLikeReviewKey(target.id!));
 expect(new URLSearchParams(saved!.search).get('url')).toBe(current);
 expect(new URLSearchParams(saved!.search).get('genesisHash')).toBe(genesis);
 expect(popup).toHaveBeenCalledTimes(2);expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
});
it('rejects subframes and stale senders',async()=>{
 const {target,module}=await setup();const tab=await fakeBrowser.tabs.get(target.id!);
 await expect(module.handleStumble({kind:STUMBLE_MESSAGE,action:'like'},{id:fakeBrowser.runtime.id,tab,frameId:2,url:tab.url})).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(await module.handleStumble({kind:STUMBLE_MESSAGE,action:'get'},{id:fakeBrowser.runtime.id,tab,frameId:0,url:'https://other.test/'})).toEqual({state:null});
});
it('extends the selection using the same feed filters and excludes duplicate targets',async()=>{
 const {bg,target,send}=await setup();const session=await bg.storage.getSession(stumbleKey(target.id!));session!.position=1;session!.cursor='cursor';session!.topic='1,6';session!.untagged='exclude';await bg.storage.setSessionValue(stumbleKey(target.id!),session!);
 const fetch=vi.mocked(globalThis.fetch);fetch.mockResolvedValueOnce(Response.json({pages:[{url:pages[0]},{url:'https://new.example/'}],nextCursor:null}));
 await send('next');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe('https://new.example/');
 expect(String(fetch.mock.calls.at(-1)![0])).toContain('content=hide-adult');expect(String(fetch.mock.calls.at(-1)![0])).toContain('cursor=cursor');expect(String(fetch.mock.calls.at(-1)![0])).toContain('topic=1%2C6');expect(String(fetch.mock.calls.at(-1)![0])).toContain('untagged=exclude');
 expect((await bg.storage.getSession(stumbleKey(target.id!)))!.pages).toHaveLength(3);
});
it('opens shared settings and replaces upcoming pages without navigation, wallet approval or a new window',async()=>{
 const {bg,target,send}=await setup();
 const navigate=vi.spyOn(fakeBrowser.tabs,'update'),create=vi.spyOn(fakeBrowser.tabs,'create'),windows=vi.spyOn(fakeBrowser.windows,'create'),popup=vi.spyOn(fakeBrowser.action,'openPopup');
 const initial=await send('settings');expect(initial.preferences).toMatchObject({topics:[1,2,3,4,5,6],content:'hide-adult'});
 const preferences={version:1,topics:[2,6],includeUncategorized:false,content:'all'};
 const current=(await fakeBrowser.tabs.get(target.id!)).url!;
 const fetch=vi.mocked(globalThis.fetch);
 fetch.mockResolvedValueOnce(Response.json({genesisHash:genesis}));
 fetch.mockResolvedValueOnce(Response.json({pages:[{url:current},{url:'https://science.example/new'}],nextCursor:'new-filter-cursor'}));
 vi.spyOn(fakeBrowser.tabs,'sendMessage').mockResolvedValue({ok:true} as never);
 const result=await send('saveSettings',{preferences});
 expect(result.message).toMatch(/Preferences saved/);
 const session=await bg.storage.getSession(stumbleKey(target.id!));
 expect(session).toMatchObject({topic:'2,6',untagged:'exclude',content:'all',position:0,cursor:'new-filter-cursor'});
 expect(session!.pages).toEqual([current,'https://science.example/new']);
 expect((await bg.storage.getLocal('discoveryContentPreferences'))![origin]).toMatchObject(preferences);
 expect(String(fetch.mock.calls.at(-1)![0])).toContain('topic=2%2C6');
 expect(navigate).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(windows).not.toHaveBeenCalled();expect(popup).not.toHaveBeenCalled();
});
it('failed or invalid settings preserve the existing Explore selection',async()=>{
 const {bg,target,send}=await setup();
 const before=await bg.storage.getSession(stumbleKey(target.id!));
 await expect(send('saveSettings',{preferences:{version:1,topics:[],includeUncategorized:true,content:'all'}})).rejects.toBeDefined();
 vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({genesisHash:genesis}));
 vi.mocked(globalThis.fetch).mockResolvedValueOnce(new Response('Unavailable',{status:503}));
 await expect(send('saveSettings',{preferences:{version:1,topics:[1],includeUncategorized:true,content:'all'}})).rejects.toBeDefined();
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toEqual(before);
 expect(await bg.storage.getLocal('discoveryContentPreferences')).toBeUndefined();
});
async function setupReadyWallet(){
 const result=await setup();await createWalletWithAccount(result.bg);
 const {chain}=await import('@/background/chain');
 const view={query:{likes:{likes:async()=>({isEmpty:true}),likePrice:async()=>({toString:()=>'1000000000000'})}}};
 vi.spyOn(chain,'use').mockResolvedValue(undefined);
 vi.spyOn(chain,'ready').mockResolvedValue({genesisHash:{toHex:()=>genesis},rpc:{chain:{getFinalizedHead:async()=>genesis}},at:async()=>view} as never);
 const scope=JSON.stringify([(await result.bg.storage.getPrefs()).selectedAccount,(await result.bg.storage.getPrefs()).networkId]);
 return {...result,scope};
}
it('uses existing Discovery automatic signing for the displayed queued page without navigating or opening a popup',async()=>{
 const {bg,target,send,scope}=await setupReadyWallet();
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue(true);
 const popup=vi.spyOn(fakeBrowser.action,'openPopup'),navigate=vi.spyOn(fakeBrowser.tabs,'update');
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({submitted:true});
 expect(auto).toHaveBeenCalledWith(expect.objectContaining({discovery:true,source:origin+'/',displayedPrice:'1000000000000',params:expect.objectContaining({url:(await fakeBrowser.tabs.get(target.id!)).url,count:1,expectedGenesisHash:genesis})}));
 expect(popup).not.toHaveBeenCalled();expect(navigate).not.toHaveBeenCalled();
 const guard=auto.mock.calls[0]![0].stillActive;
 expect(await guard()).toBe(true);await bg.call('prefs.update',{networkId:'local'});expect(await guard()).toBe(false);
});
it('falls back to native review when automatic likes are not configured',async()=>{
 const {bg,target,send,scope}=await setupReadyWallet();
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue(false);
 const popup=vi.spyOn(fakeBrowser.action,'openPopup'),navigate=vi.spyOn(fakeBrowser.tabs,'update');
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});
 expect(auto).toHaveBeenCalledOnce();expect(popup).toHaveBeenCalledOnce();expect(navigate).not.toHaveBeenCalled();
 const review=await bg.storage.getSession(sharedLikeReviewKey(target.id!));expect(new URLSearchParams(review!.search).get('genesisHash')).toBe(genesis);
});
it('preserves automatic-like limit and price-change reasons in manual review',async()=>{
 const {bg,target,send,scope}=await setupReadyWallet();
 vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue('The like price changed. Review the new cost before approving.');
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});
 const review=await bg.storage.getSession(sharedLikeReviewKey(target.id!));expect(new URLSearchParams(review!.search).get('reason')).toContain('price changed');
});
it('does not auto-sign unqueued destinations, personal referral tags, or stale account scopes',async()=>{
 const {target,send,scope}=await setupReadyWallet();
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue(true);
 const original=(await fakeBrowser.tabs.get(target.id!)).url!;
 await fakeBrowser.tabs.update(target.id!,{url:'https://other.example/manual',active:true});
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});expect(auto).not.toHaveBeenCalled();
 await fakeBrowser.tabs.update(target.id!,{url:original+'#wika-ref=0xab',active:true});
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});expect(auto).not.toHaveBeenCalled();
 for(const malformed of ['c1.bad','c2.'+'A'.repeat(184),'c1.'+'A'.repeat(184)]) {
  await fakeBrowser.tabs.update(target.id!,{url:original+'#wika-ref='+malformed,active:true});
  expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});expect(auto).not.toHaveBeenCalled();
 }
 await expect(send('like',{price:'1000000000000',scope:'different-scope'})).rejects.toMatchObject({code:'FORBIDDEN'});
});
it('expires exploration sessions and does not allow web pages to invoke native content actions via dapp RPC',async()=>{
 const {bg,source,target,send}=await setup();
 const session=await bg.storage.getSession(stumbleKey(target.id!));session!.expiresAt=Date.now()-1;await bg.storage.setSessionValue(stumbleKey(target.id!),session!);
 expect(await send('get')).toEqual({state:null});
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toBeUndefined();
 await expect(bg.page(origin,'stumble.like',{}, {tabId:source.id!,frameId:0,url:source.url!})).rejects.toMatchObject({code:'BAD_REQUEST'});
});
it('keeps navigation available when a redirect lands on an unsupported long address',async()=>{
 const {target,send}=await setup();
 await fakeBrowser.tabs.update(target.id!,{url:'https://example.org/?q='+'x'.repeat(300),active:true});
 expect((await send('get')).state?.supported).toBe(false);
 await expect(send('like')).rejects.toMatchObject({code:'INVALID'});
 await send('next');expect(pages).toContain((await fakeBrowser.tabs.get(target.id!)).url);
});
it('preserves pending and unknown duplicate protection even while locked or offline',async()=>{
 const {bg,target,send}=await setup();const {account}=await createWalletWithAccount(bg);const prefs=await bg.storage.getPrefs();
 const tab=await fakeBrowser.tabs.get(target.id!);
 await bg.storage.setLocal({activity:[{id:'unknown-like',accountId:account.id,networkId:prefs.networkId,params:{kind:'like',url:tab.url,count:1},status:'unknown'} as never]});
 await bg.call('vault.lock');
 const popup=vi.spyOn(fakeBrowser.action,'openPopup');
 expect((await send('get')).state).toMatchObject({wallet:'locked',pending:true,unknown:true});
 expect(await send('like')).toMatchObject({message:'Check Wallet Activity before trying again.'});
 expect(popup).not.toHaveBeenCalled();
});

it('remembers a bounded drag position across navigation without opening wallet approval',async()=>{
 const {send,target}=await setup();const popup=vi.spyOn(fakeBrowser.action,'openPopup');
 await send('move',{offset:{x:.2,y:.1}});
 await send('next');expect((await send('get')).state?.offset).toEqual({x:.2,y:.1});
 await expect(send('move',{offset:{x:2,y:0}})).rejects.toThrow();
 await expect(send('move')).rejects.toMatchObject({code:'BAD_REQUEST'});
 expect(popup).not.toHaveBeenCalled();expect((await fakeBrowser.tabs.get(target.id!)).url).toBeTruthy();
});
it('restored personal referrals always open native review even when Discovery automatic likes are allowed',async()=>{
 const {bg,target,send,scope}=await setupReadyWallet();
 const current=(await fakeBrowser.tabs.get(target.id!)).url!;
 const {Keyring}=await import('@polkadot/keyring');
 const {personalShareMessage,encodePersonalShare}=await import('@wika/core');
 const {u8aToHex,u8aWrapBytes}=await import('@polkadot/util');
 const signer=new Keyring({type:'sr25519'}).addFromUri('//Bob');
 const share={genesisHash:genesis,target:current,sharer:signer.address,issuedAt:String(Date.now()-1000),expiresAt:String(Date.now()+86400000)};
 const token=encodePersonalShare({share,signature:u8aToHex(signer.sign(u8aWrapBytes(personalShareMessage(share))))});
 await (await import('@/background/referral-cache')).rememberReferral(current+'#wika-ref='+token);
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue(true);
 const popup=vi.spyOn(fakeBrowser.action,'openPopup');
 expect(await send('like',{price:'1000000000000',scope})).toMatchObject({opened:true});
 expect(auto).not.toHaveBeenCalled();expect(popup).toHaveBeenCalledOnce();
 const review=await bg.storage.getSession(sharedLikeReviewKey(target.id!));
 expect(new URLSearchParams(review!.search).get('personal')).toBe(token);
});

it('Previous stops at the first page and Next replays history without fetching or creating tabs',async()=>{
 const {send,target}=await setup();
 const first=(await fakeBrowser.tabs.get(target.id!)).url;
 expect((await send('previous')).state?.position).toBe(1);
 await send('next');const second=(await fakeBrowser.tabs.get(target.id!)).url;
 const fetch=vi.mocked(globalThis.fetch);fetch.mockClear();
 const create=vi.spyOn(fakeBrowser.tabs,'create'),windows=vi.spyOn(fakeBrowser.windows,'create');
 await send('previous');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(first);
 expect((await send('get')).state?.position).toBe(1);
 await send('next');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(second);
 expect((await send('get')).state?.position).toBe(2);
 expect(fetch).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();expect(windows).not.toHaveBeenCalled();
});
it('keeps the history cursor when Previous navigation fails',async()=>{
 const {send,target,bg}=await setup();await send('next');
 vi.spyOn(fakeBrowser.tabs,'update').mockRejectedValueOnce(Error('navigation failed'));
 await expect(send('previous')).rejects.toThrow('navigation failed');
 expect((await bg.storage.getSession(stumbleKey(target.id!)))?.position).toBe(1);
});
it('preserves visited pages when Explore preferences change',async()=>{
 const {send,target,bg}=await setup();
 const first=(await fakeBrowser.tabs.get(target.id!)).url;
 await send('next');const second=(await fakeBrowser.tabs.get(target.id!)).url;
 vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({genesisHash:genesis}));
 vi.mocked(globalThis.fetch).mockResolvedValueOnce(Response.json({pages:[{url:'https://science.example/new'}],nextCursor:null}));
 vi.spyOn(fakeBrowser.tabs,'sendMessage').mockResolvedValue({ok:true} as never);
 await send('saveSettings',{preferences:{version:1,topics:[2],includeUncategorized:true,content:'all'}});
 expect((await bg.storage.getSession(stumbleKey(target.id!)))?.position).toBe(1);
 await send('previous');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(first);
 await send('next');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(second);
 await send('next');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe('https://science.example/new');
});

it('keeps Explore after same-document hash/history changes and uses the current URL for comments and likes',async()=>{
 const {bg,target,module}=await setup();await createWalletWithAccount(bg);await bg.call('vault.lock');
 const original=(await fakeBrowser.tabs.get(target.id!)).url!+'#google_vignette';
 const current='https://example.org/a?view=updated';
 await fakeBrowser.tabs.update(target.id!,{url:current,active:true});
 const frame=vi.spyOn(fakeBrowser.webNavigation,'getFrame').mockResolvedValue({documentId:'same-document',url:current,documentLifecycle:'active'} as never);
 const send=(action:string)=>module.handleStumble({kind:STUMBLE_MESSAGE,action},{id:fakeBrowser.runtime.id,tab:target,frameId:0,url:original,documentId:'same-document'});
 expect((await send('get')).state).toBeTruthy();
 await send('comments');expect(await bg.storage.getSession(commentPopupKey(target.id!))).toMatchObject({tabUrl:current});
 await send('like');expect(new URLSearchParams((await bg.storage.getSession(sharedLikeReviewKey(target.id!)))!.search).get('url')).toBe(current);
 expect(frame).toHaveBeenCalledWith({tabId:target.id,frameId:0});
});
it('rejects replaced, inactive or unverifiable documents even when the URL is identical',async()=>{
 const {target,module}=await setup();const tab=await fakeBrowser.tabs.get(target.id!);
 const sender={id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url,documentId:'old-document'};
 const frame=vi.spyOn(fakeBrowser.webNavigation,'getFrame');
 for(const result of [
  {documentId:'new-document',url:tab.url,documentLifecycle:'active'},
  {documentId:'old-document',url:tab.url,documentLifecycle:'cached'},
  null,
 ]) {
  frame.mockResolvedValueOnce(result as never);
  expect(await module.handleStumble({kind:STUMBLE_MESSAGE,action:'get'},sender)).toEqual({state:null});
 }
 frame.mockRejectedValueOnce(Error('Frame is gone'));
 expect(await module.handleStumble({kind:STUMBLE_MESSAGE,action:'next'},sender)).toEqual({state:null});
});

it('paints a read-only startup state without waiting for an in-flight node lookup',async()=>{
 const {send}=await setupReadyWallet();
 const {chain}=await import('@/background/chain');
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;});
 vi.mocked(chain.ready).mockImplementationOnce(async()=>{await gate;throw Error('Offline for this check');});
 const pending=send('get');
 try {
  await vi.waitFor(()=>expect(chain.ready).toHaveBeenCalledOnce());
  expect((await send('peek')).state).toMatchObject({initializing:true,wallet:'unavailable',position:1});
  expect(chain.ready).toHaveBeenCalledOnce();
 }finally{release();await pending;}
});
it('startup does not mutate expired sessions or expose a replaced document',async()=>{
 const {send,bg,target,module}=await setup();
 const tab=await fakeBrowser.tabs.get(target.id!);
 vi.spyOn(fakeBrowser.webNavigation,'getFrame').mockResolvedValue({documentId:'new-document',url:tab.url,documentLifecycle:'active'} as never);
 expect(await module.handleStumble({kind:STUMBLE_MESSAGE,action:'peek'},{id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url,documentId:'old-document'})).toEqual({state:null});
 const session=(await bg.storage.getSession(stumbleKey(target.id!)))!;
 session.expiresAt=Date.now()-1;await bg.storage.setSessionValue(stumbleKey(target.id!),session);
 expect(await send('peek')).toEqual({state:null});
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toEqual(session);
 expect(await send('get')).toEqual({state:null});
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toBeUndefined();
});
it('hands Discovery history to the optional browser adapter without reshuffling, including after SPA navigation',async()=>{
 const {bg,source}=await setup();
 const current=origin+'/?explore=1';await fakeBrowser.tabs.update(source.id!,{url:current,active:true});
 const frame=vi.spyOn(fakeBrowser.webNavigation,'getFrame').mockResolvedValue({documentId:'source-document',url:current,documentLifecycle:'active'} as never);
 const selection={pages,position:1,cursor:'next-batch',sort:'new',period:'month',topic:'2,6',untagged:'exclude',content:'hide-adult'};
 const input={genesisHash:genesis,pages:pages.map(url=>({url})),sort:'new',content:'hide-adult',gesture:true,selection};
 const before=new Set((await fakeBrowser.tabs.query({})).map(tab=>tab.id));
 await bg.router.dispatch('dapp.startStumble',input,{trusted:false,origin,tabId:source.id!,frameId:0,url:source.url!,documentId:'source-document'});
 const target=(await fakeBrowser.tabs.query({})).find(tab=>!before.has(tab.id))!;
 expect(target.url).toBe(pages[1]);expect(await bg.storage.getSession(stumbleKey(target.id!))).toMatchObject(selection);
 frame.mockResolvedValueOnce({documentId:'replacement',url:current,documentLifecycle:'active'} as never);
 await expect(bg.router.dispatch('dapp.startStumble',input,{trusted:false,origin,tabId:source.id!,frameId:0,url:current,documentId:'source-document'})).rejects.toMatchObject({code:'FORBIDDEN'});
});
it('opens developer playlists in supplied order without Discovery access or wallet grants',async()=>{
 const bg=await loadBackground();const sourceOrigin='https://developer.test';
 const source=await fakeBrowser.tabs.create({url:sourceOrigin+'/links',active:true});
 const context={tabId:source.id!,frameId:0,url:source.url!};
 const fetch=vi.mocked(globalThis.fetch);fetch.mockClear();
 await bg.page(sourceOrigin,'dapp.openExplore',{genesisHash:genesis,pages:[{url:pages[0]},{url:pages[1]},{url:pages[0]}],position:1,gesture:true},context);
 const target=(await fakeBrowser.tabs.query({})).find(tab=>tab.url===pages[1])!;
 expect(target.url).toBe(pages[1]);
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toMatchObject({sourceKind:'playlist',pages,position:1,cursor:null});
 const {handleStumble}=await import('@/background/stumble');
 const send=async(action:string)=>{const tab=await fakeBrowser.tabs.get(target.id!);return handleStumble({kind:STUMBLE_MESSAGE,action},{id:fakeBrowser.runtime.id,tab,frameId:0,url:tab.url});};
 expect((await send('get')).state).toMatchObject({wallet:'setup',configurable:false,sourceLabel:'Back to developer.test'});
 await send('previous');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(pages[0]);
 await send('next');expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(pages[1]);
 await expect(send('settings')).rejects.toMatchObject({code:'FORBIDDEN'});
 await send('discovery');expect((await fakeBrowser.tabs.get(source.id!)).active).toBe(true);
 expect(fetch).not.toHaveBeenCalled();expect(await bg.storage.getLocal('sites')).toEqual(undefined);
});
it('developer playlists reject insecure origins, unsafe targets, subframes and missing gestures',async()=>{
 const bg=await loadBackground();const source=await fakeBrowser.tabs.create({url:'http://developer.test/',active:true});
 const input={genesisHash:genesis,pages:[{url:pages[0]}],gesture:true};
 const before=(await fakeBrowser.tabs.query({})).length;
 await expect(bg.page('http://developer.test','dapp.openExplore',input,{tabId:source.id!,frameId:0,url:source.url!})).rejects.toMatchObject({code:'FORBIDDEN'});
 await fakeBrowser.tabs.update(source.id!,{url:'https://developer.test/',active:true});
 for(const payload of [{...input,gesture:false},{...input,position:2},{...input,pages:[{url:'javascript:alert(1)'}]}])
  await expect(bg.page('https://developer.test','dapp.openExplore',payload,{tabId:source.id!,frameId:0,url:'https://developer.test/'})).rejects.toBeDefined();
 await expect(bg.page('https://developer.test','dapp.openExplore',input,{tabId:source.id!,frameId:1,url:'https://developer.test/'})).rejects.toMatchObject({code:'FORBIDDEN'});
 expect((await fakeBrowser.tabs.query({})).length).toBe(before);
 await fakeBrowser.tabs.update(source.id!,{url:'http://localhost:5175/',active:true});
 await expect(bg.page('http://localhost:5175','dapp.openExplore',input,{tabId:source.id!,frameId:0,url:'http://localhost:5175/'})).resolves.toMatchObject({ok:true});
});
it('generic playlists never inherit Discovery automatic-like consent, even on Discovery itself',async()=>{
 const {bg,source,scope}=await setupReadyWallet();await fakeBrowser.tabs.update(source.id!,{active:true});
 const input={genesisHash:genesis,pages:[{url:'https://playlist.example/article'}],gesture:true};
 await bg.page(origin,'dapp.openExplore',input,{tabId:source.id!,frameId:0,url:source.url!});
 const target=(await fakeBrowser.tabs.query({})).find(tab=>tab.url===input.pages[0]!.url)!;
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike').mockResolvedValue(true);
 const popup=vi.spyOn(fakeBrowser.action,'openPopup');
 const {handleStumble}=await import('@/background/stumble');
 await handleStumble({kind:STUMBLE_MESSAGE,action:'like',price:'1000000000000',scope},{id:fakeBrowser.runtime.id,tab:target,frameId:0,url:target.url});
 expect(auto).not.toHaveBeenCalled();expect(popup).toHaveBeenCalledOnce();
 const review=await bg.storage.getSession(sharedLikeReviewKey(target.id!));expect(new URLSearchParams(review!.search).get('source')).toBe(origin);
 expect(new URLSearchParams(review!.search).has('host')).toBe(false);
});

it('keeps the Explore queue while following links and returns to the selected article in place',async()=>{
 const {bg,target,send}=await setup();
 const original=(await fakeBrowser.tabs.get(target.id!)).url!;
 const before=await bg.storage.getSession(stumbleKey(target.id!));
 await fakeBrowser.tabs.update(target.id!,{url:'https://another-publisher.example/followed-link'});
 expect((await send('peek')).state).toMatchObject({queued:true,awayFromArticle:true});
 expect((await send('get')).state).toMatchObject({queued:true,awayFromArticle:true});
 const create=vi.spyOn(fakeBrowser.tabs,'create');
 await send('article');
 expect((await fakeBrowser.tabs.get(target.id!)).url).toBe(original);
 expect((await send('get')).state?.awayFromArticle).toBe(false);
 expect(await bg.storage.getSession(stumbleKey(target.id!))).toEqual(before);
 expect(create).not.toHaveBeenCalled();
});

it('ordinary browsing defaults off, requires opt in, has no queue and respects closing and disabling',async()=>{
 const bg=await loadBackground();const module=await import('@/background/stumble');
 const tab=await fakeBrowser.tabs.create({url:'https://ordinary.example/article',active:true});
 const send=async(action:string)=>{const current=await fakeBrowser.tabs.get(tab.id!);return module.handleStumble({kind:STUMBLE_MESSAGE,action},{id:fakeBrowser.runtime.id,tab:current,frameId:0,url:current.url});};
 expect((await bg.storage.getPrefs()).browsingToolbar).toBe(false);
 expect(await send('peek')).toEqual({state:null});
 await bg.call('prefs.update',{browsingToolbar:true});
 const fetch=vi.spyOn(globalThis,'fetch');fetch.mockClear();
 expect((await send('peek')).state).toMatchObject({queued:false,configurable:false,awayFromArticle:false});
 expect(fetch).not.toHaveBeenCalled();
 for(const action of ['previous','next','article','settings','saveSettings','discovery'])await expect(send(action)).rejects.toMatchObject({code:'FORBIDDEN'});
 await fakeBrowser.tabs.update(tab.id!,{url:'https://new-site.example/other'});
 expect((await send('get')).state?.queued).toBe(false);
 await send('comments');expect(await bg.storage.getSession(commentPopupKey(tab.id!))).toMatchObject({tabUrl:'https://new-site.example/other'});
 await send('stop');
 await fakeBrowser.tabs.update(tab.id!,{url:'https://new-site.example/again'});
 expect(await send('peek')).toEqual({state:null});
 await bg.call('prefs.update',{browsingToolbar:false});await bg.call('prefs.update',{browsingToolbar:true});
 expect((await send('peek')).state?.queued).toBe(false);
 await bg.call('prefs.update',{browsingToolbar:false});
 expect(await send('get')).toEqual({state:null});
 expect(await bg.storage.getSession(stumbleKey(tab.id!))).toBeUndefined();
});

it('ordinary browsing uses the selected node network and current URL for manual like review',async()=>{
 const {bg,target,send,scope}=await setupReadyWallet();
 await bg.storage.removeSession([stumbleKey(target.id!)]);
 await bg.call('prefs.update',{browsingToolbar:true});
 const current='https://ordinary.example/current';await fakeBrowser.tabs.update(target.id!,{url:current});
 await send('peek');
 const auto=vi.spyOn(await import('@/background/auto-like'),'tryAutoLike');
 await send('like',{price:'1000000000000',scope});
 const review=await bg.storage.getSession(sharedLikeReviewKey(target.id!));const params=new URLSearchParams(review!.search);
 expect(params.get('url')).toBe(current);expect(params.get('genesisHash')).toBe(genesis);expect(params.get('source')).toBe('https://ordinary.example');
 expect(auto).not.toHaveBeenCalled();
});
