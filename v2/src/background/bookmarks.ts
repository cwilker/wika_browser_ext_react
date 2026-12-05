import {createBookmarkClient,type BookmarkView,type BookmarkClient,type BookmarkInput,type BookmarkCollection} from '@wika/shared/bookmarks';
import {stringToU8a,u8aWrapBytes,u8aToHex} from '@polkadot/util';
import {browser} from 'wxt/browser';
import {getAccount} from './accounts';
import {getPrefs,getLocal,setLocal,getSites} from './storage';
import {discoveryFetch,discoveryOrigin} from './discovery';
import {getPair} from './keyring';
import {approveBookmarkAccess} from './sites';
import {WalletError} from '@/shared/errors';
export type BookmarkResult=BookmarkView&{address?:string;scope:string;connected?:boolean};
const clients=new Map<string,BookmarkClient>();
// Cache updates for separate wallets must not overwrite another wallet's record.
let storageTail:Promise<unknown>=Promise.resolve();
async function context(){
 const prefs=await getPrefs();
 if(!prefs.selectedAccount)throw new WalletError('INVALID','Create or select a wallet to save pages.');
 const account=await getAccount(prefs.selectedAccount),origin=discoveryOrigin();
 let genesisHash=(await getLocal('bookmarkService'))?.[origin];
 if(!genesisHash){const config=await discoveryFetch({route:'config'}) as {genesisHash:string};genesisHash=config.genesisHash;
  if(!/^0x[0-9a-f]{64}$/.test(genesisHash))throw new WalletError('INVALID','Discovery saved-page network is unavailable.');
  await setLocal({bookmarkService:{...(await getLocal('bookmarkService')),[origin]:genesisHash}});
 }
 const scope=JSON.stringify([origin,genesisHash,account.publicKey]);
 let client=clients.get(scope);
 if(!client){client=createBookmarkClient({origin,genesisHash,address:account.address,owner:account.publicKey.slice(2),device:'Wika browser extension',randomId:()=>crypto.randomUUID(),
  get:async()=>(await getLocal('bookmarkCaches'))?.[scope]??null,
  set:value=>{const next=storageTail.catch(()=>{}).then(async()=>{await setLocal({bookmarkCaches:{...(await getLocal('bookmarkCaches')),[scope]:value}});});storageTail=next;return next;},
 });clients.set(scope,client);}
 return {prefs,account,origin,scope,client};
}
async function result(ctx:Awaited<ReturnType<typeof context>>):Promise<BookmarkResult>{return {...await ctx.client.view(),address:ctx.account.address,scope:ctx.scope};}
export async function getBookmarks(sync=false){const ctx=await context();if(sync)await ctx.client.sync().catch(()=>{});return result(ctx);}
export async function enableBookmarks(){const ctx=await context();await ctx.client.connect(async message=>{
 if((await getPrefs()).selectedAccount!==ctx.account.id)throw new WalletError('FORBIDDEN','Wallet changed. Review sync again.');
 return u8aToHex((await getPair(ctx.account.id)).sign(u8aWrapBytes(stringToU8a(message))));});return result(ctx);}
export async function setBookmark(item:BookmarkInput,save:boolean){const ctx=await context();await ctx.client.set(item,save);return result(ctx);}
export async function setBookmarkCollection(collection:BookmarkCollection,remove=false){const ctx=await context();await ctx.client.collection(collection,remove);return result(ctx);}
export async function revokeBookmarks(all=false){const ctx=await context();await ctx.client.revoke(all);return result(ctx);}
export async function dappBookmarks(origin:string,input:{action:'list'|'enable'|'set'|'revoke'|'collection';collection?:BookmarkCollection;remove?:boolean;item?:BookmarkInput;save?:boolean;all?:boolean;sync?:boolean},site:{tabId?:number;frameId?:number}){
 if(origin!==discoveryOrigin()||site.frameId!==0||site.tabId===undefined)throw new WalletError('FORBIDDEN','Private saved pages are available only to Discovery.');
 const tab=await browser.tabs.get(site.tabId);
 if(!tab.url||new URL(tab.url).origin!==origin)throw new WalletError('FORBIDDEN','Return to Discovery to use saved pages.');
 const ctx=await context();const grant=(await getSites())[origin];
 if(!grant?.accounts.includes(ctx.account.id))return {enabled:false,items:[],collections:[],pending:0,scope:ctx.scope,connected:false} satisfies BookmarkResult;
 if(input.action==='enable')await ctx.client.connect(message=>approveBookmarkAccess(origin,ctx.account.id,message,site));
 if(input.action==='list'&&input.sync)await ctx.client.sync().catch(()=>{});
 if(input.action==='set'){
  if(!input.item||input.save===undefined)throw new WalletError('BAD_REQUEST','Choose a page to save.');
  await ctx.client.set(input.item,input.save);
 }
 if(input.action==='collection'){if(!input.collection)throw new WalletError('BAD_REQUEST','Choose a collection.');await ctx.client.collection(input.collection,input.remove);}
 if(input.action==='revoke')await ctx.client.revoke(input.all);
 return {...await result(ctx),connected:true};
}
/** Painting a browsing toolbar must not contact Discovery to check a bookmark. */
export async function cachedBookmarks(){
 const origin=discoveryOrigin();if(!(await getLocal('bookmarkService'))?.[origin])return null;
 return getBookmarks();
}
