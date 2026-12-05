import {openWalletPopup} from './wallet-display';
import {browser} from 'wxt/browser';
import {cachedReferral} from './referral-cache';
import {canonicalPageUrl,decodePersonalShare} from '@wika/core';
import {websiteIntentSchema,canonicalIntent,OPERATION_LIMITS,terminalWebsiteState,WEBSITE_FEATURES,type WebsiteIntent,type WebsiteOperation,type WebsiteState} from '@wika/shared/website';
import {getLocal,setLocal,getSession,setSessionValue,getActivity,getPrefs,getSites,getAccounts,removeSession} from './storage';
import {requireUnlocked,updateVault} from './vault';
import {WalletError} from '@/shared/errors';
import {chain} from './chain';
import {estimate,submit,setWebsiteActivityRecorder} from './tx';
import type {ActivityEntry,TxEstimate,TxParams} from '@/shared/types';
import {dappEnable,dappAccounts,dappPurchase,dappPublishComment} from './sites';
import {purchaseOrderSchema} from '@/shared/messages';
import {hostReferralSchema} from '@/shared/messages';
import {requireHostContext} from '@/shared/host-context';
import {tryAutoLike} from './auto-like';
import {websiteCommentSchema} from '@/shared/discussion';
import {z} from 'zod';
const publicCommentSchema=z.discriminatedUnion('action',[websiteCommentSchema.options[0].strict(),websiteCommentSchema.options[1].strict(),websiteCommentSchema.options[2].strict()]);
const publicOrderSchema=purchaseOrderSchema.strict().extend({terms:purchaseOrderSchema.shape.terms.strict()});
const publicHostSchema=hostReferralSchema.strict().extend({payload:hostReferralSchema.shape.payload.strict()});
import {openExplore} from './stumble';
export type WebsiteContext={origin?:string;tabId?:number;frameId?:number;url?:string;documentId?:string;websiteLikeClick?:boolean};
export type WebsiteRecord={id:string;intentId:string;origin:string;digest:string;actionDigest?:string;result?:WebsiteOperation['result'];createdAt:number;updatedAt:number;state:WebsiteState;revision:number;tabId:number;documentId?:string;tabUrl:string;message?:string;resolvedAt?:number;compacted?:boolean;recoveryRequired?:boolean;recovery?:Omit<ActivityEntry,'optimistic'>;recoveryRevision?:string};
let tail:Promise<unknown>=Promise.resolve();
const live=new Set<string>();
const pinnedLikes=new Map<string,WebsiteIntent>();
const readLimits=new Map<string,{at:number;count:number}>();
function limitRead(ctx:WebsiteContext){const key=`${ctx.origin}:${ctx.documentId}`,now=Date.now(),old=readLimits.get(key),bucket=old&&now-old.at<10000?old:{at:now,count:0};if(++bucket.count>120)throw error('RATE_LIMITED','Wait before refreshing Wika status again.');if(!readLimits.has(key)&&readLimits.size>=256)readLimits.delete(readLimits.keys().next().value!);readLimits.set(key,bucket);}
const quotes=new Map<string,{token:string;accountId:string;params:TxParams;estimate:TxEstimate;networkId:string}>();
const error=(code:string,message:string,submission='not-accepted')=>new WalletError('INVALID',message,{websiteCode:code,submission});
function serialized<T>(fn:()=>Promise<T>):Promise<T>{const task=tail.catch(()=>{}).then(fn);tail=task;return task;}
async function records(){const value=await getLocal('websiteOperations');if(value&&value.version!==1)throw error('STORAGE_FAILURE','Website operations use a newer format. Update Wika Wallet.');return value?.records??[];}
async function write(values:WebsiteRecord[]){await setLocal({websiteOperations:{version:1,records:values}});}
export async function websiteContext(ctx:WebsiteContext,active=true,requireFocus=true){
 if(!ctx.origin||ctx.frameId!==0||ctx.tabId===undefined||!ctx.documentId)throw error('PERMISSION_REQUIRED','Use Wika from a top-level website tab.');
 const origin=new URL(ctx.origin);
 if(origin.protocol!=='https:'&&!(origin.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(origin.hostname)))throw error('PERMISSION_REQUIRED','Wika website actions require HTTPS or localhost.');
 const tab=await browser.tabs.get(ctx.tabId);
 if(!tab.url||new URL(tab.url).origin!==ctx.origin||tab.url!==ctx.url)throw error('PERMISSION_REQUIRED','Return to the requesting page.');
 if(active){
  const frame=await browser.webNavigation.getFrame({tabId:ctx.tabId,frameId:0});
  if(!tab.active||(requireFocus&&!(await browser.windows.get(tab.windowId)).focused)||!frame||frame.documentId!==ctx.documentId)throw error('GESTURE_REQUIRED','Return to the requesting document and click again.');
 }
 return tab;
}
export async function websiteCapabilities(ctx:WebsiteContext){limitRead(ctx);await websiteContext(ctx,false);return {apiMajor:1 as const,features:[...WEBSITE_FEATURES]};}
export async function websiteConnect(input:{appName:string;genesisHash:string;permissions:('accounts'|'personalLikes')[]},ctx:WebsiteContext){
 await websiteContext(ctx);if((await records()).some(v=>v.origin===ctx.origin&&['review-required','awaiting-approval','submitting','approved'].includes(v.state)))throw error('RATE_LIMITED','Review the website request already waiting in Wika Wallet.');await chain.use((await getPrefs()).networkId);if((await chain.ready(5000)).genesisHash.toHex()!==input.genesisHash)throw error('WRONG_NETWORK','Switch Wika Wallet to this website’s network.');
 await dappEnable(ctx.origin!,input.appName,ctx,input.permissions.includes('personalLikes'));return {accounts:await dappAccounts(ctx.origin!)};
}
const view=(record:WebsiteRecord,opened?:boolean):WebsiteOperation=>({id:record.id,intentId:record.intentId,state:record.state,revision:record.revision,...(opened===undefined?{}:{opened}),...(record.message?{message:record.message}:{})});
async function change(id:string,state:WebsiteState,message?:string){return serialized(async()=>{const values=await records(),record=values.find(v=>v.id===id);if(!record)throw error('NOT_FOUND','Unknown operation.');if(terminalWebsiteState(record.state))return record;
 if(record.state!==state||record.message!==message){record.state=state;record.message=message;record.updatedAt=Date.now();record.revision++;if(terminalWebsiteState(state))record.resolvedAt=Date.now();await write(values);
 if(terminalWebsiteState(state)){
  pinnedLikes.delete(id);
  await removeSession([`websitePayload:${id}`]).catch(()=>{});
  await updateVault(v=>{const {[id]:_payload,...remaining}=v.websitePayloads??{};return {...v,websitePayloads:remaining};}).catch(()=>{});
 }}return record;});}
async function getRecord(id:string,origin?:string){const record=(await records()).find(v=>v.id===id&&(!origin||v.origin===origin));if(!record)throw error('NOT_FOUND','This website operation was not found.');return record;}
async function reconcileRecord(record:WebsiteRecord):Promise<WebsiteOperation>{
 const entry:ActivityEntry|undefined=(await getActivity()).find(e=>e.id===record.id)??record.recovery;
 if(entry){const state:WebsiteState=entry.status==='finalized'?'finalized':entry.status==='failed'?'failed':entry.status==='inBlock'?'included':entry.status==='unknown'?'unknown':'pending';
  const current=await change(record.id,state,entry.status==='failed'?'The transaction failed. See Wallet Activity.':entry.status==='unknown'?'Check Wallet Activity before attempting another payment.':undefined);
  const result=view(current),grant=(await getSites())[record.origin];
  if(grant?.accounts.includes(entry.accountId)&&state==='finalized'){
   if(entry.params.kind==='comment'&&entry.params.commentId)result.result=current.result?.comment?{comment:current.result.comment}:{comment:{id:entry.params.commentId,...((entry.optimistic?.revision??record.recoveryRevision)?{revision:entry.optimistic?.revision??record.recoveryRevision}:{})}};
   else if(current.result)result.result=current.result;
  }
  return result;
 }
 if(!live.has(record.id)&&record.recoveryRequired&&!record.recovery&&['submitting','awaiting-approval','approved'].includes(record.state))return view(await change(record.id,'failed','The wallet restarted before sending this request. Nothing was broadcast; you may make a fresh request.'));
 if(!live.has(record.id)&&['submitting','awaiting-approval','approved'].includes(record.state))return view(await change(record.id,'unknown','The wallet restarted before the outcome was recorded. Check Wallet Activity; this request will not be sent again.'));
 return view(record);
}
export async function websiteOperation(id:string,ctx:WebsiteContext):Promise<WebsiteOperation>{
 limitRead(ctx);await websiteContext(ctx,false);const record=(await records()).find(v=>v.origin===ctx.origin&&(v.id===id||v.intentId===id));
 if(!record)throw error('NOT_FOUND','This website operation was not found.');if(record.compacted||(record.resolvedAt&&Date.now()-record.resolvedAt>=OPERATION_LIMITS.detailMs))return view({...record,message:undefined});return reconcileRecord(record);
}
async function savePayload(id:string,intent:WebsiteIntent){
 await setSessionValue(`websitePayload:${id}`,intent);
 try{await requireUnlocked();}catch{return;}
 const keep=new Set((await records()).filter(v=>!terminalWebsiteState(v.state)).map(v=>v.id));
 await updateVault(v=>({...v,websitePayloads:{...Object.fromEntries(Object.entries(v.websitePayloads??{}).filter(([key])=>keep.has(key))),[id]:intent}}));
}
async function payload(id:string){
 const session=await getSession(`websitePayload:${id}`);
 const value=session??(await requireUnlocked()).websitePayloads?.[id];if(!value)throw error('NOT_FOUND','Request details are unavailable. Return to the website and reconnect the original intent; do not submit a new payment.');const checked=websiteIntentSchema.safeParse(value);if(!checked.success)throw error('UNSUPPORTED_API','This saved request needs a newer wallet. Its details have been kept.');return checked.data;
}
async function open(record:WebsiteRecord){
 const tab=await browser.tabs.get(record.tabId).catch(()=>undefined);
 if(!tab?.active||tab.url!==record.tabUrl)return false;
 await setSessionValue(`websitePopup:${record.tabId}`,{id:record.id,tabUrl:record.tabUrl});
 return openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true,()=>false);
}
export async function websiteRequest(raw:WebsiteIntent,ctx:WebsiteContext):Promise<WebsiteOperation>{
 const intent=websiteIntentSchema.parse(raw);await websiteContext(ctx);
 if(intent.action.kind==='like'&&intent.action.personalReferral){try{const {share}=decodePersonalShare(intent.action.personalReferral);if(share.target!==canonicalPageUrl(intent.action.url)||share.genesisHash!==intent.genesisHash)throw Error('Mismatch');}catch{throw error('INVALID_REFERRAL','The signed referral does not match this target and network.');}}
 // Validate opaque legacy bodies before accepting or retaining the intent.
 if(intent.action.kind==='like'&&intent.action.hostReferral){
  if(intent.action.personalReferral)throw error('INVALID_REFERRAL','Choose one signed referral.');
  const parsedHost=publicHostSchema.safeParse(intent.action.hostReferral);if(!parsedHost.success)throw error('INVALID_REFERRAL','The signed host referral is invalid.');const host=parsedHost.data;requireHostContext(host.payload.sourcePage,ctx,ctx.url);
  if(host.payload.targetPage!==canonicalPageUrl(intent.action.url)||host.payload.genesisHash!==intent.genesisHash)throw error('INVALID_REFERRAL','This host referral does not match this page and network.');
 }
 if(intent.action.kind==='openComments'&&intent.action.draft?.quote&&canonicalPageUrl(intent.action.draft.quote.source)!==canonicalPageUrl(intent.action.url))throw error('INVALID_TARGET','The quote belongs to a different page.');
 if(intent.action.kind==='purchase'){const checked=publicOrderSchema.safeParse(intent.action.order);if(!checked.success)throw error('INVALID_REQUEST','The purchase order is invalid.');const order=checked.data;if(order.genesisHash!==intent.genesisHash)throw error('WRONG_NETWORK','Purchase network does not match this request.');}
 if(intent.action.kind==='publishComment'&&!publicCommentSchema.safeParse(intent.action.action).success)throw error('INVALID_REQUEST','The comment request is invalid.');
 const actionDigest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalIntent({genesisHash:intent.genesisHash,action:intent.action}))))).map(b=>b.toString(16).padStart(2,'0')).join('');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalIntent(intent))))).map(b=>b.toString(16).padStart(2,'0')).join('');
 let fresh=false;
 const record=await serialized(async()=>{
  const all=await records(),now=Date.now();
  // A known ID must be checked before expiry, since accepted operations remain queryable.
  const old=all.find(v=>v.origin===ctx.origin&&v.intentId===intent.id);
  if(old){if(old.digest!==digest)throw error('INTENT_CONFLICT','This intent ID has already been used with different terms.');return old;}
  if(intent.createdAt>now+30000||intent.acceptBefore<now)throw error('INVALID_REQUEST','This new request has expired.');
  const retained=all.filter(v=>!v.resolvedAt||now-v.resolvedAt<OPERATION_LIMITS.tombstoneMs);
  let details=0;const perOrigin=new Map<string,number>();
  for(const row of [...retained].sort((a,b)=>b.updatedAt-a.updatedAt)){
   if(!row.resolvedAt)continue;
   const count=perOrigin.get(row.origin)??0;
   if(row.compacted||now-row.resolvedAt>=OPERATION_LIMITS.detailMs||details>=OPERATION_LIMITS.detailsTotal||count>=OPERATION_LIMITS.detailsPerOrigin){
    row.compacted=true;row.tabUrl='';row.tabId=-1;delete row.documentId;delete row.actionDigest;delete row.message;delete row.result;delete row.recovery;delete row.recoveryRevision;
   }else{details++;perOrigin.set(row.origin,count+1);}
  }
  // A fresh click in a new document may replace an untouched, unsent review (including a cold browser restore).
  for(const row of retained)if(row.origin===ctx.origin&&row.state==='review-required'&&!row.recovery&&!live.has(row.id)&&(row.documentId!==ctx.documentId||row.tabId!==ctx.tabId)){
   row.state='rejected';row.resolvedAt=now;row.updatedAt=now;row.revision++;pinnedLikes.delete(row.id);
  }
  const origin=retained.filter(v=>v.origin===ctx.origin),unresolved=retained.filter(v=>!terminalWebsiteState(v.state));
  if(unresolved.length>=OPERATION_LIMITS.unresolvedTotal||unresolved.filter(v=>v.origin===ctx.origin).length>=OPERATION_LIMITS.unresolvedPerOrigin||retained.length>=OPERATION_LIMITS.tombstonesTotal||origin.length>=OPERATION_LIMITS.tombstonesPerOrigin)throw error('RATE_LIMITED','Website recovery storage is full. Resolve earlier operations in Wallet Activity.');
  if(origin.some(v=>['review-required','awaiting-approval','approved','submitting'].includes(v.state)))throw error('RATE_LIMITED','Review the website request already waiting in Wika Wallet.');
  if(unresolved.some(v=>v.origin===ctx.origin&&v.actionDigest===actionDigest))throw error('OUTCOME_UNKNOWN','This action is already pending. Check Wallet Activity before requesting it again.','may-have-occurred');
  const next:WebsiteRecord={id:crypto.randomUUID(),intentId:intent.id,origin:ctx.origin!,digest,actionDigest,recoveryRequired:['like','purchase','publishComment'].includes(intent.action.kind),createdAt:now,updatedAt:now,state:'review-required',revision:1,tabId:ctx.tabId!,documentId:ctx.documentId,tabUrl:ctx.url!};
  await write([...retained,next]);fresh=true;return next;
 });
 if(!fresh){
  // Reattachment only restores missing review data. It never starts an approval or transaction.
  if(record.state==='review-required'){
   await savePayload(record.id,intent);
   await serialized(async()=>{const values=await records(),current=values.find(v=>v.id===record.id)!;if(current.state==='review-required'){current.tabId=ctx.tabId!;current.tabUrl=ctx.url!;current.documentId=ctx.documentId;await write(values);}});
   await setSessionValue(`websitePopup:${ctx.tabId!}`,{id:record.id,tabUrl:ctx.url!});
  }
  return reconcileRecord(await getRecord(record.id));
 }
 await savePayload(record.id,intent);
 if(intent.action.kind==='like'&&ctx.websiteLikeClick&&!intent.action.personalReferral){
  const discovery=import.meta.env.WXT_DISCOVERY_URL;
  const configured=Boolean(discovery&&new URL(discovery).origin===record.origin);
  if(!(await cachedReferral(canonicalPageUrl(intent.action.url),intent.genesisHash)).token&&(configured||intent.action.hostReferral)){
   live.add(record.id);await change(record.id,'awaiting-approval');
   try{
    const automatic=await tryAutoLike({operationId:record.id,params:likeParams(intent) as Extract<TxParams,{kind:'like'}>,tabId:record.tabId,source:intent.action.hostReferral?canonicalPageUrl(ctx.url!.split('#')[0]!):record.origin+'/',discovery:configured,displayedPrice:intent.action.expectedPrincipal,stillActive:()=>websiteContext(ctx).then(()=>true,()=>false)});
    if(automatic===true||(await getActivity()).some(e=>e.id===record.id))return reconcileRecord(await getRecord(record.id));
    await change(record.id,'review-required',typeof automatic==='string'?automatic:undefined);
   }finally{live.delete(record.id);}
  }
 }
 if(['purchase','publishComment','openExplore'].includes(intent.action.kind)){
  live.add(record.id);await change(record.id,'awaiting-approval');
  void runConnected(record,intent,ctx).catch(async()=>{}).finally(()=>live.delete(record.id));
  return view(await getRecord(record.id));
 }
 return view(await getRecord(record.id),await open(record));
}
async function runConnected(record:WebsiteRecord,intent:WebsiteIntent,ctx:WebsiteContext){
 try{
  // The genuine site click was checked before acceptance. A wallet popup may now own focus.
  await websiteContext(ctx,true,false);await chain.use((await getPrefs()).networkId);
  if((await chain.ready(5000)).genesisHash.toHex()!==intent.genesisHash)throw error('WRONG_NETWORK','Switch to the requesting website’s Wika network.');
  if(intent.action.kind==='purchase'){const receipt=await dappPurchase(record.origin,publicOrderSchema.parse(intent.action.order),{...ctx,operationId:record.id});await serialized(async()=>{const values=await records(),current=values.find(v=>v.id===record.id)!;current.result={purchase:receipt};await write(values);});}
  else if(intent.action.kind==='publishComment'){const receipt=await dappPublishComment(record.origin,{action:publicCommentSchema.parse(intent.action.action),genesisHash:intent.genesisHash},{...ctx,publicWebsite:true,operationId:record.id});await serialized(async()=>{const values=await records(),current=values.find(v=>v.id===record.id)!;current.result={comment:receipt};await write(values);});}
  else if(intent.action.kind==='openExplore'){await openExplore({...intent.action,genesisHash:intent.genesisHash,gesture:true},ctx);await change(record.id,'completed');return;}
  await reconcileRecord(await getRecord(record.id));
 }catch(e){const entry=(await getActivity()).find(v=>v.id===record.id);await change(record.id,entry?(entry.status==='finalized'?'finalized':entry.status==='failed'?'failed':'unknown'):e instanceof WalletError&&e.code==='REJECTED'?'rejected':'failed',entry?'Check Wallet Activity before trying again.':e instanceof Error?e.message:'The wallet request could not be completed.');}
}
/** Trusted native UI only: lookup cannot be requested through dapp.*. */
export async function nativeWebsiteRequest(){
 const [tab]=await browser.tabs.query({active:true,currentWindow:true});if(tab?.id===undefined)return null;
 const pending=await getSession(`websitePopup:${tab.id}`);if(!pending||pending.tabUrl!==tab.url)return null;
 const record=await getRecord(pending.id);if(record.state!=='review-required')return {operation:view(record),intent:null,origin:record.origin};
 const intent=await pinLike(record.id,await payload(record.id));await chain.use((await getPrefs()).networkId);if((await chain.ready(5000)).genesisHash.toHex()!==intent.genesisHash)throw error('WRONG_NETWORK','Switch Wika Wallet to the requesting website’s network.');await savePayload(record.id,intent);
 return {operation:view(record),intent,origin:record.origin};
}
// A native popup can own focus; its Approve/Cancel still binds the active source tab and document.
async function nativeContext(id:string){const record=await getRecord(id);await websiteContext({origin:record.origin,tabId:record.tabId,documentId:record.documentId,frameId:0,url:record.tabUrl},true,false);return record;}
/** Wallet defaults stay private, and remain fixed throughout the native review. */
async function pinLike(id:string,intent:WebsiteIntent):Promise<WebsiteIntent>{
 if(intent.action.kind!=='like')return intent;
 const existing=pinnedLikes.get(id);if(existing)return existing;
 let chosen=intent;
 if(!intent.action.personalReferral&&!intent.action.hostReferral){const saved=await cachedReferral(canonicalPageUrl(intent.action.url),intent.genesisHash);if(saved.token)chosen={...intent,action:{...intent.action,personalReferral:saved.token,hostReferral:undefined}};}
 pinnedLikes.set(id,chosen);return chosen;
}
function likeParams(intent:WebsiteIntent):TxParams{if(intent.action.kind!=='like')throw error('INVALID_REQUEST','Expected a like.');return {kind:'like',url:canonicalPageUrl(intent.action.url),count:1,expectedGenesisHash:intent.genesisHash,personalShareToken:intent.action.personalReferral,hostReferral:intent.action.hostReferral?publicHostSchema.parse(intent.action.hostReferral):undefined};}
export async function quoteWebsiteLike(id:string,accountId:string){
 await nativeContext(id);const intent=await pinLike(id,await payload(id));await chain.use((await getPrefs()).networkId);
 const params=likeParams(intent),quote=await estimate(accountId,params);
 if(intent.action.kind==='like'&&intent.action.expectedPrincipal!==undefined&&quote.cost!==intent.action.expectedPrincipal)throw error('CHANGED_TERMS','The like price has changed. Return to the website for a fresh request.');
 const token=crypto.randomUUID();quotes.set(id+':'+accountId,{token,accountId,params:{...params,...(params.kind==='like'?{economicTerms:quote.economicTerms,personalQuoteExpiry:quote.personalQuoteExpiry}:{})},estimate:quote,networkId:chain.info.networkId});return {...quote,reviewToken:token};
}
export async function executeWebsiteLike(id:string,accountId:string,reviewToken:string){
 await nativeContext(id);const quote=quotes.get(id+':'+accountId);if(!quote||quote.token!==reviewToken||quote.accountId!==accountId||quote.networkId!==(await getPrefs()).networkId)throw error('CHANGED_TERMS','Review this like again.');
 if(live.has(id))throw error('OUTCOME_UNKNOWN','This operation is already being handled. Check Activity.','may-have-occurred');
 live.add(id);
 try{
  await serialized(async()=>{const values=await records(),record=values.find(v=>v.id===id);if(record?.state!=='review-required')throw error('OUTCOME_UNKNOWN','This operation has already been approved. Check Activity.','may-have-occurred');record.state='submitting';record.revision++;record.updatedAt=Date.now();await write(values);});
  const current=await estimate(accountId,quote.params);if(current.cost!==quote.estimate.cost||BigInt(current.fee)>BigInt(quote.estimate.fee))throw error('CHANGED_TERMS','Price or fee increased. Return to the website for a new review.');
  const entry=await submit(accountId,quote.params,id,{maxFee:quote.estimate.fee,expectedCost:quote.estimate.cost});await removeSession([`websitePopup:${(await getRecord(id)).tabId}`]);return entry;
 }catch(e){const entry=(await getActivity()).find(v=>v.id===id);await change(id,entry?'unknown':'failed',entry?'Check Wallet Activity before trying again.':e instanceof Error?e.message:'The like was not sent.');throw e;}finally{for(const key of quotes.keys())if(key.startsWith(id+':'))quotes.delete(key);live.delete(id);}
}
export async function finishWebsiteRequest(id:string,rejected=false){const record=await nativeContext(id);if(record.state!=='review-required')throw error('OUTCOME_UNKNOWN','This request has already progressed. Check Wallet Activity.','may-have-occurred');const result=view(await change(id,rejected?'rejected':'completed'));await removeSession([`websitePopup:${record.tabId}`,`websitePayload:${record.id}`]);return result;}

export async function websiteLikes(input:{genesisHash:string;urls:string[]},ctx:WebsiteContext){
 limitRead(ctx);await websiteContext(ctx,false);
 const [prefs,sites,accounts]=await Promise.all([getPrefs(),getSites(),getAccounts()]);
 const grant=sites[ctx.origin!];if(!grant?.personalLikes)throw error('PERMISSION_REQUIRED','Connect with the personalLikes permission to read liked pages.');
 const account=accounts.find(a=>a.id===prefs.selectedAccount&&grant.accounts.includes(a.id));
 if(!account)throw error('PERMISSION_REQUIRED','Share the selected account with this website.');
 await chain.use(prefs.networkId);const api=await chain.ready(5000);
 if(api.genesisHash.toHex()!==input.genesisHash)throw error('WRONG_NETWORK','Switch to this website’s network.');
 const urls=input.urls.map(canonicalPageUrl),at=await api.at(await api.rpc.chain.getFinalizedHead());
 const results=urls.length?await at.queryMulti(urls.map(url=>[at.query.likes!.likes!,[account.address,url]])):[];
 const latest=await getPrefs(),current=(await getSites())[ctx.origin!];
 if(latest.networkId!==prefs.networkId||latest.selectedAccount!==account.id||!current?.personalLikes||!current.accounts.includes(account.id))throw error('PERMISSION_REQUIRED','Wallet access changed. Reconnect before reading likes.');
 return {address:account.address,genesisHash:input.genesisHash,liked:urls.filter((_,i)=>!results[i]?.isEmpty)};
}

/** Navigation cancels only untouched native reviews. Approved/submitting actions remain recoverable. */
export function cancelWebsiteReviews(tabId:number){return serialized(async()=>{
 const values=await records();let changed=false;
 for(const record of values)if(record.tabId===tabId&&record.state==='review-required'){
  record.state='rejected';pinnedLikes.delete(record.id);record.revision++;record.updatedAt=Date.now();record.resolvedAt=Date.now();changed=true;
 }
 if(changed)await write(values);
});}

/** Independent of the rolling Activity cap; no comment text/quote is copied into this plaintext index. */
export function recordWebsiteActivity(entries:ActivityEntry[]):Promise<void>{return serialized(async()=>{
 const store=await getLocal('websiteOperations');if(!store||store.version!==1)return;
 const byId=new Map(store.records.map(record=>[record.id,record]));let changed=false;const done:string[]=[];
 for(const entry of entries){const record=byId.get(entry.id);if(!record||record.compacted)continue;
  const {optimistic:_body,...recovery}=entry;
  if(JSON.stringify(record.recovery)===JSON.stringify(recovery))continue;
  record.recovery=recovery;record.recoveryRevision=entry.optimistic?.revision??record.recoveryRevision;
  if(!terminalWebsiteState(record.state))record.state=entry.status==='finalized'?'finalized':entry.status==='failed'?'failed':entry.status==='unknown'?'unknown':entry.status==='inBlock'?'included':'pending';
  record.updatedAt=entry.updatedAt;record.revision++;
  if(terminalWebsiteState(record.state)){pinnedLikes.delete(record.id);record.resolvedAt??=entry.updatedAt;done.push(record.id);}
  changed=true;
 }
 if(changed)await write(store.records);
 if(done.length)await removeSession(done.map(id=>`websitePayload:${id}` as const)).catch(()=>{});
});}
setWebsiteActivityRecorder(recordWebsiteActivity);
