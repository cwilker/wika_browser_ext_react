import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {u8aToHex} from '@polkadot/util';
import {decodeAddress} from '@polkadot/util-crypto';
import {loadBackground,createWalletWithAccount} from './helpers';
import {BOOKMARK_PERMISSION_MS} from '@wika/shared/bookmarks';
const origin='https://discovery.test',genesisHash='0x'+'ab'.repeat(32);
beforeEach(()=>{vi.stubEnv('WXT_DISCOVERY_URL',origin);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllEnvs();vi.unstubAllGlobals();});
async function setup(){
 const bg=await loadBackground();const {account}=await createWalletWithAccount(bg);
 let expiresAt=Date.now()+BOOKMARK_PERMISSION_MS-1000;let items:{url:string;collectionIds?:string[]}[]=[],collections:{id:string;name:string}[]=[];
 const fetch=vi.fn(async(_url:unknown,init?:RequestInit)=>{
  if(!init?.body)return Response.json({genesisHash});const raw=JSON.parse(String(init.body));
  if(raw.action==='challenge'){expiresAt=Date.now()+BOOKMARK_PERMISSION_MS-1000;return Response.json({origin,genesisHash,nonce:'0x'+'cd'.repeat(32),owner:u8aToHex(decodeAddress(account.address)).slice(2),device:'Wika browser extension',expiresAt});}
  if(raw.action==='authorize')return Response.json({token:'a'.repeat(43),expiresAt});
  if(raw.action==='list')return Response.json({items,collections});
  if(raw.action==='collection'){collections=collections.filter(c=>c.id!==raw.collection.id);if(!raw.remove)collections.push(raw.collection);else items=items.map(p=>({...p,collectionIds:p.collectionIds?.filter(id=>id!==raw.collection.id)}));return Response.json({ok:true});}
  if(raw.action==='set'){items=raw.save?[raw.item]:[];return Response.json({ok:true});}
  return Response.json({ok:true});
 });vi.stubGlobal('fetch',fetch);
 return {bg,account,fetch};
}
it('saves without transaction signing, keeps cached pages while locked and isolates another wallet',async()=>{
 const {bg,account}=await setup();
 expect(await bg.call('bookmarks.get')).toMatchObject({enabled:false,items:[]});
 await bg.call('bookmarks.enable');
 await bg.call('bookmarks.set',{item:{url:'https://example.org/a#quote',title:'An article'},save:true});
 expect(await bg.call('bookmarks.get')).toMatchObject({enabled:true,address:account.address,items:[{url:'https://example.org/a'}]});
 const window=await fakeBrowser.windows.create({focused:true});
 if(window?.id===undefined)throw Error('Missing test browser window');
 const source=await fakeBrowser.tabs.create({windowId:window.id,url:'https://source.example/',active:true});
 expect(await bg.call('bookmarks.explore')).toMatchObject({ok:true,count:1});
 const article=(await fakeBrowser.tabs.query({})).find(tab=>tab.url==='https://example.org/a')!;
 expect(article).toBeDefined();if(article.id===undefined)throw Error('Missing saved article tab');
 expect(await bg.storage.getSession(`stumble:${article.id}`)).toMatchObject({sourceKind:'playlist',sourceUrl:origin+'/?saved=1',cursor:null});
 expect((await fakeBrowser.tabs.get(source.id!)).url).toBe('https://source.example/');
 await bg.call('vault.lock');expect(await bg.call('bookmarks.get')).toMatchObject({enabled:true,items:[{url:'https://example.org/a'}]});
 expect(await bg.storage.getActivity()).toEqual([]);
});
it('only connected Discovery top frames can read or change a selected wallet list, never returning tokens',async()=>{
 const {bg,account}=await setup();await bg.call('bookmarks.enable');
 const source=await fakeBrowser.tabs.create({url:origin+'/',active:true});const ctx={tabId:source.id!,frameId:0,url:source.url!};
 await expect(bg.page('https://evil.test','dapp.bookmarks',{action:'list'},ctx)).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(bg.page(origin,'dapp.bookmarks',{action:'list'},{...ctx,frameId:1})).rejects.toMatchObject({code:'FORBIDDEN'});
 expect(await bg.page(origin,'dapp.bookmarks',{action:'list'},ctx)).toMatchObject({connected:false,items:[]});
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:Date.now()}}});
 const response=await bg.page(origin,'dapp.bookmarks',{action:'list'},ctx);
 expect(response).toMatchObject({enabled:true,connected:true});expect(JSON.stringify(response)).not.toContain('a'.repeat(43));
 const other=await bg.call<{id:string}>('account.add',{source:'generated',name:'Second',mnemonic:(await bg.call<{mnemonic:string}>('account.generateMnemonic')).mnemonic});
 await bg.call('prefs.update',{selectedAccount:other.id});
 expect(await bg.call('bookmarks.get')).toMatchObject({enabled:false,items:[]});
});
it('web sync authorization opens the native toolbar approval, rejects a declined request and creates no approval windows',async()=>{
 const {bg,account}=await setup();const source=await fakeBrowser.tabs.create({url:origin+'/',active:true});
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:Date.now()}}});
 const popup=vi.spyOn(fakeBrowser.action,'openPopup'),windows=vi.spyOn(fakeBrowser.windows,'create');
 const pending=bg.page(origin,'dapp.bookmarks',{action:'enable'},{tabId:source.id!,frameId:0,url:source.url!});
 const checked=pending.catch(e=>e);
 await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));
 const approval=bg.sites.listApprovals()[0]!;expect(approval).toMatchObject({kind:'signRaw',bookmarkSync:true});
 expect((approval as {text?:string}).text).toContain('No payments or blockchain transactions');
 bg.sites.resolveApproval(approval.id,false);expect(await checked).toMatchObject({code:'REJECTED'});
 expect(popup).toHaveBeenCalled();expect(windows).not.toHaveBeenCalled();
});

it('collections sync with the same authorization, filter native Explore and keep saved pages on deletion',async()=>{
 const {bg}=await setup();await bg.call('bookmarks.enable');
 const collection={id:crypto.randomUUID(),name:'Science'};
 await bg.call('bookmarks.collection',{collection});
 await bg.call('bookmarks.set',{item:{url:'https://example.org/science',collectionIds:[collection.id]},save:true});
 await bg.call('bookmarks.get',{sync:true});
 expect(await bg.call('bookmarks.get')).toMatchObject({collections:[collection],items:[{collectionIds:[collection.id]}]});
 await expect(bg.call('bookmarks.explore',{collectionId:crypto.randomUUID()})).rejects.toMatchObject({code:'INVALID'});
 await bg.call('bookmarks.collection',{collection,remove:true});
 expect(await bg.call('bookmarks.get')).toMatchObject({collections:[],items:[{collectionIds:[]}]});
 expect(await bg.storage.getActivity()).toEqual([]);
});
