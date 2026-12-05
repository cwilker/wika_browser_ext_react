import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {u8aToHex} from '@polkadot/util';
import {decodeAddress} from '@polkadot/util-crypto';
import {emptyNotifications} from '@wika/shared/notifications';
import {loadBackground,createWalletWithAccount} from './helpers';
const origin='https://discovery.test',genesisHash='0x'+'ab'.repeat(32);
beforeEach(()=>{vi.stubEnv('WXT_DISCOVERY_URL',origin);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
async function setup(){const bg=await loadBackground(),{account}=await createWalletWithAccount(bg);const prefs=await bg.storage.getPrefs();await bg.storage.setLocal({activityNetworkGenesis:{[prefs.networkId]:genesisHash},bookmarkService:{[origin]:genesisHash}});const expiresAt=Date.now()+90*86400000;
 const fetch=vi.fn(async(_url:unknown,init?:RequestInit)=>{const raw=JSON.parse(String(init?.body??'{}'));if(raw.action==='challenge')return Response.json({origin,genesisHash,nonce:'0x'+'cd'.repeat(32),owner:u8aToHex(decodeAddress(account.address)).slice(2),device:'Wika browser extension',expiresAt});if(raw.action==='authorize')return Response.json({token:'a'.repeat(43),expiresAt});if(raw.action==='list')return Response.json({items:[],unreadCount:0,snapshotSequence:0,preferences:emptyNotifications().preferences,following:[],muted:[],devices:[],nextCursor:null,coverage:'Ready'});return Response.json({ok:true});});vi.stubGlobal('fetch',fetch);return {bg,account,fetch};}
it('private notification grants never leak through the bridge, lock hides the cache, network/account changes isolate it',async()=>{
 const {bg,account}=await setup();expect(await bg.call('notifications.request',{action:'get'})).toMatchObject({enabled:false,items:[]});await bg.call('notifications.request',{action:'enable'});
 expect(await bg.call('notifications.request',{action:'get'})).toMatchObject({enabled:true,address:account.address});
 const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true}),ctx={tabId:tab.id!,frameId:0,url:tab.url!};
 await expect(bg.page('https://evil.test','dapp.notifications',{action:'get'},ctx)).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(bg.page(origin,'dapp.notifications',{action:'get'},ctx)).rejects.toMatchObject({code:'FORBIDDEN'});
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:Date.now()}}});
 const result=await bg.page(origin,'dapp.notifications',{action:'get'},ctx);expect(JSON.stringify(result)).not.toContain('a'.repeat(43));
 await expect(bg.page(origin,'dapp.notifications',{action:'get'},{...ctx,frameId:1})).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(bg.page(origin,'notifications.request',{action:'get'},ctx)).rejects.toMatchObject({code:'FORBIDDEN'});
 await bg.call('vault.lock');await expect(bg.call('notifications.request',{action:'get'})).rejects.toMatchObject({code:'LOCKED'});
 expect(await bg.storage.getActivity()).toEqual([]);
});
it('web permission triggers native extension approval and creates no new window',async()=>{
 const {bg,account}=await setup();const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true});await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:Date.now()}}});
 const popup=vi.spyOn(fakeBrowser.action,'openPopup'),windows=vi.spyOn(fakeBrowser.windows,'create');const pending=bg.page(origin,'dapp.notifications',{action:'enable'},{tabId:tab.id!,frameId:0,url:tab.url!}).catch(e=>e);
 await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));const approval=bg.sites.listApprovals()[0]!;expect((approval as {text?:string}).text).toContain('WIKA_NOTIFICATIONS_V1');bg.sites.resolveApproval(approval.id,false);expect(await pending).toMatchObject({code:'REJECTED'});expect(popup).toHaveBeenCalled();expect(windows).not.toHaveBeenCalled();
});
