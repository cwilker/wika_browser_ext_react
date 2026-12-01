import {browser} from 'wxt/browser';
import {decodePersonalShare,verifyPersonalShareSignature,SHARE_LIFETIME_MS} from '@wika/core';
import {normalizeUrl} from '@/shared/url';
import {shareTokenFromUrl} from '@/shared/share-link';
import {getLocal,setLocal,getSession,setSessionValue,removeSession,removePersonalReferralReviews} from './storage';

export const REFERRAL_RETENTION_MS=7*86400000;
const MAX_SAVED=500;
const PENDING_MS=60000;
const ALARM='personal-referral-cache-cleanup';
export type SavedReferral={token:string;target:string;genesisHash:string;savedAt:number;expiresAt:number;disabled?:boolean};
export type ReferralPending={url:string;token:string;at:number};
export type PageReferral={token:string|null;source?:'saved'|'link';expiresAt?:number};
const key=(genesis:string,target:string)=>genesis.toLowerCase()+'|'+target;
const pendingKey=(tabId:number)=>`referralNavigation:${tabId}` as const;
let writes:Promise<unknown>=Promise.resolve();
const events=new Map<number,Promise<unknown>>();
function serial<T>(run:()=>Promise<T>):Promise<T>{const next=writes.catch(()=>{}).then(run);writes=next;return next;}

function clean(records:Record<string,SavedReferral>,now:number) {
  return Object.fromEntries(Object.entries(records).filter(([id,row])=>row&&typeof row.token==='string'&&
    normalizeUrl(row.target)===row.target&&/^0x[a-f0-9]{64}$/.test(row.genesisHash)&&id===key(row.genesisHash,row.target)&&
    Number.isSafeInteger(row.savedAt)&&Number.isSafeInteger(row.expiresAt)&&row.expiresAt>now&&
    row.expiresAt<=row.savedAt+REFERRAL_RETENTION_MS).sort((a,b)=>b[1].savedAt-a[1].savedAt).slice(0,MAX_SAVED));
}

async function verified(token:string,now:number):Promise<SavedReferral|null> {
  try {
    const referral=decodePersonalShare(token),{share}=referral;
    const start=BigInt(share.issuedAt),end=BigInt(share.expiresAt);
    if(start>BigInt(now+300000)||end<=BigInt(now)||end<=start||end-start>SHARE_LIFETIME_MS||
      !await verifyPersonalShareSignature(referral))return null;
    return {token:token.toLowerCase(),target:share.target,genesisHash:share.genesisHash.toLowerCase(),savedAt:now,
      expiresAt:Number(end<BigInt(now+REFERRAL_RETENTION_MS)?end:BigInt(now+REFERRAL_RETENTION_MS))};
  }catch{return null;}
}

/** Only a browser-observed top-level navigation may persist a new attribution. */
export async function rememberReferral(url:string,now=Date.now()) {
  const token=shareTokenFromUrl(url),target=normalizeUrl(url);
  if(!token||!target)return;
  const record=await verified(token,now);
  if(!record||record.target!==target)return;
  await serial(async()=>{
    const records=clean(await getLocal('personalReferrals')??{},now),id=key(record.genesisHash,target);
    // Reloads never extend retention or undo a deliberate Forget.
    if(records[id]?.token===record.token)return;
    records[id]=record;
    await setLocal({personalReferrals:clean(records,now)});
  });
}

export async function cachedReferral(target:string,genesis:string,now=Date.now()):Promise<PageReferral> {
  await writes.catch(()=>{});
  const records=await getLocal('personalReferrals')??{};
  const record=clean(records,now)[key(genesis,target)];
  if(!record||record.disabled)return {token:null};
  // Validate persisted bytes again after a browser/worker restart.
  const checked=await verified(record.token,now);
  if(!checked||checked.target!==target||checked.genesisHash!==genesis.toLowerCase())return {token:null};
  return {token:record.token,source:'saved',expiresAt:record.expiresAt};
}

export async function pageReferral(tabId:number,target:string,genesis:string):Promise<PageReferral> {
  await events.get(tabId)?.catch(()=>{});
  const tab=await browser.tabs.get(tabId);
  if(normalizeUrl(tab.url??'')!==target)return {token:null};
  const result=await cachedReferral(target,genesis);
  if(result.token)return result;
  const token=shareTokenFromUrl(tab.url);
  if(!token)return result;
  const records=clean(await getLocal('personalReferrals')??{},Date.now());
  if(records[key(genesis,target)]?.disabled)return result;
  // Links already open before installation still get the normal explicit review.
  // Never persist a tag that page JavaScript may have added after navigation.
  const checked=await verified(token,Date.now());
  if(!checked||checked.target!==target||checked.genesisHash!==genesis.toLowerCase())return result;
  return {token,source:'link',expiresAt:checked.expiresAt};
}

export async function forgetReferral(token:string) {
  const record=await verified(token,Date.now());
  if(!record)return;
  await serial(async()=>{
    const now=Date.now(),records=clean(await getLocal('personalReferrals')??{},now),id=key(record.genesisHash,record.target);
    if(records[id]&&records[id]!.token!==record.token)return;
    records[id]={...(records[id]??record),disabled:true};
    await setLocal({personalReferrals:clean(records,now)});
  });
  await removePersonalReferralReviews(token);
}

function enqueue(tabId:number,run:()=>Promise<void>) {
  const task=(events.get(tabId)??Promise.resolve()).catch(()=>{}).then(run);
  events.set(tabId,task);
  void task.catch(()=>{}).finally(()=>{if(events.get(tabId)===task)events.delete(tabId);});
}
export async function beforeReferralNavigation(tabId:number,url:string) {
  const token=shareTokenFromUrl(url);if(!token||!normalizeUrl(url))return;
  const previous=await getSession(pendingKey(tabId));
  if(previous&&Date.now()-previous.at<PENDING_MS)return;
  await setSessionValue(pendingKey(tabId),{url,token,at:Date.now()});
}
export async function commitReferralNavigation(tabId:number,qualifiers:string[]=[]) {
  const pending=await getSession(pendingKey(tabId));
  await removeSession([pendingKey(tabId)]);
  if(pending&&Date.now()-pending.at<PENDING_MS&&!qualifiers.includes('client_redirect'))await rememberReferral(pending.url);
}

export function registerReferralCache() {
  browser.webNavigation.onBeforeNavigate.addListener(details=>{
    if(details.frameId===0)enqueue(details.tabId,()=>beforeReferralNavigation(details.tabId,details.url));
  });
  browser.webNavigation.onCommitted.addListener(details=>{
    if(details.frameId===0)enqueue(details.tabId,()=>commitReferralNavigation(details.tabId,details.transitionQualifiers));
  });
  // A website's hash/history mutations cannot replace an observed referral.
  browser.webNavigation.onReferenceFragmentUpdated.addListener(details=>{
    if(details.frameId===0&&details.transitionType==='typed'&&details.transitionQualifiers.includes('from_address_bar')&&!details.transitionQualifiers.includes('client_redirect'))
      enqueue(details.tabId,()=>rememberReferral(details.url));
  });
  browser.webNavigation.onErrorOccurred.addListener(details=>{
    if(details.frameId===0)enqueue(details.tabId,()=>removeSession([pendingKey(details.tabId)]));
  });
  browser.tabs.onRemoved.addListener(tabId=>{enqueue(tabId,()=>removeSession([pendingKey(tabId)]));});
  const sweep=()=>serial(async()=>{await setLocal({personalReferrals:clean(await getLocal('personalReferrals')??{},Date.now())});});
  browser.alarms.onAlarm.addListener(alarm=>{if(alarm.name===ALARM)void sweep().catch(()=>{});});
  void browser.alarms.create(ALARM,{periodInMinutes:1440});
  void sweep().catch(()=>{});
}
