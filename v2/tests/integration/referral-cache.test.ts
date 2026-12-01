import {beforeEach,afterEach,expect,it,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {Keyring} from '@polkadot/keyring';
import {u8aToHex,u8aWrapBytes} from '@polkadot/util';
import {encodePersonalShare,encodeCompactPersonalShare,decodePersonalShare,personalShareMessage} from '@wika/core';
import {loadBackground} from './helpers';
const genesis='0x'+'ab'.repeat(32),otherGenesis='0x'+'cd'.repeat(32);
const target='https://example.org/article?view=full';
function token(page=target,extra:Partial<{issuedAt:string;expiresAt:string;genesisHash:string}>={},signer='//Bob'){
 const pair=new Keyring({type:'sr25519'}).addFromUri(signer);
 const now=Date.now();const share={genesisHash:genesis,target:page,sharer:pair.address,issuedAt:String(now-1000),expiresAt:String(now+20*86400000),...extra};
 return encodePersonalShare({share,signature:u8aToHex(pair.sign(u8aWrapBytes(personalShareMessage(share))))});
}
beforeEach(()=>vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test'));
afterEach(()=>vi.unstubAllEnvs());
it('captures the initial URL, survives tag removal and returns only on the exact article and network',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');
 const signed=token(),url=target+'#wika-ref='+signed;
 const tab=await fakeBrowser.tabs.create({url,active:true});
 await cache.beforeReferralNavigation(tab.id!,url);
 await fakeBrowser.tabs.update(tab.id!,{url:target});
 await cache.commitReferralNavigation(tab.id!);
 expect(await cache.pageReferral(tab.id!,target,genesis)).toMatchObject({token:signed,source:'saved'});
 expect(await cache.pageReferral(tab.id!,target,otherGenesis)).toEqual({token:null});
 await fakeBrowser.tabs.update(tab.id!,{url:'https://example.org/other'});
 expect(await cache.pageReferral(tab.id!,target,genesis)).toEqual({token:null});
 await fakeBrowser.tabs.update(tab.id!,{url:target});
 expect((await cache.pageReferral(tab.id!,target,genesis)).token).toBe(signed);
 const restarted=await loadBackground();const again=await import('@/background/referral-cache');
 expect((await again.pageReferral(tab.id!,target,genesis)).token).toBe(signed);
 expect(Object.keys(await restarted.storage.getLocal('personalReferrals')??{})).toHaveLength(1);
 expect(await bg.storage.getSession(`referralNavigation:${tab.id!}`)).toBeUndefined();
});
it('keeps server-redirect attribution scoped to the signed initial address and rejects script-redirect capture',async()=>{
 await loadBackground();const cache=await import('@/background/referral-cache');const signed=token();
 await cache.beforeReferralNavigation(1,target+'#wika-ref='+signed);
 await cache.commitReferralNavigation(1,['server_redirect']);
 expect((await cache.cachedReferral(target,genesis)).token).toBe(signed);
 expect(await cache.cachedReferral('https://example.org/redirected',genesis)).toEqual({token:null});
 const second='https://example.org/scripted';
 await cache.beforeReferralNavigation(2,second+'#wika-ref='+token(second));
 await cache.commitReferralNavigation(2,['client_redirect']);
 expect(await cache.cachedReferral(second,genesis)).toEqual({token:null});
});
it('rejects forged, expired, future, overlong lifetime and mismatched-target authorizations',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const good=token();
 for(const bad of [good.slice(0,-2)+(good.endsWith('00')?'ff':'00'),token(target,{expiresAt:String(Date.now()-1)}),token(target,{issuedAt:String(Date.now()+600000)}),token(target,{expiresAt:String(Date.now()+31*86400000)}),token('https://example.org/different')])
  await cache.rememberReferral(target+'#wika-ref='+bad);
 expect(await bg.storage.getLocal('personalReferrals')).toBeUndefined();
});
it('expires after seven days or signed expiry, and reload never extends retention',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const now=Date.now();const signed=token();
 await cache.rememberReferral(target+'#wika-ref='+signed,now);
 await cache.rememberReferral(target+'#wika-ref='+signed,now+86400000);
 const record=Object.values((await bg.storage.getLocal('personalReferrals'))!)[0]!;
 expect(record.expiresAt).toBe(now+7*86400000);
 expect(await cache.cachedReferral(target,genesis,now+7*86400000)).toEqual({token:null});
 const short='https://example.org/short',end=now+10000;
 await cache.rememberReferral(short+'#wika-ref='+token(short,{expiresAt:String(end)}),now);
 expect(await cache.cachedReferral(short,genesis,end)).toEqual({token:null});
});
it('Forget persists across reloads and restart; a different explicit valid share can replace it',async()=>{
 await loadBackground();const cache=await import('@/background/referral-cache');const signed=token();
 const tab=await fakeBrowser.tabs.create({url:target+'#wika-ref='+signed,active:true});
 await cache.rememberReferral(tab.url!);await cache.forgetReferral(signed);await cache.rememberReferral(tab.url!);
 expect(await cache.pageReferral(tab.id!,target,genesis)).toEqual({token:null});
 await loadBackground();const again=await import('@/background/referral-cache');
 expect(await again.pageReferral(tab.id!,target,genesis)).toEqual({token:null});
 const replacement=token(target,{},'//Charlie');await again.rememberReferral(target+'#wika-ref='+replacement);
 expect((await again.pageReferral(tab.id!,target,genesis)).token).toBe(replacement);
});
it('website-added tags cannot overwrite an observed referral and web RPC cannot read the cache',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const first=token();
 await cache.rememberReferral(target+'#wika-ref='+first);
 const tab=await fakeBrowser.tabs.create({url:target+'#wika-ref='+token(target,{},'//Charlie'),active:true});
 expect((await cache.pageReferral(tab.id!,target,genesis)).token).toBe(first);
 await expect(bg.page('https://evil.test','referral.resolve',{tabId:tab.id,url:target})).rejects.toMatchObject({code:'FORBIDDEN'});
});
it('Forget clears unopened reviews so popup restoration cannot reattach the token',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const signed=token();
 await cache.rememberReferral(target+'#wika-ref='+signed);
 await bg.storage.setSessionValue('sharedLikeReview:1',{tabUrl:target,search:new URLSearchParams({personal:signed,url:target}).toString(),expiresAt:Date.now()+60000});
 await bg.call('referral.forget',{token:signed});
 expect(await bg.storage.getSession('sharedLikeReview:1')).toBeUndefined();
 expect(await cache.cachedReferral(target,genesis)).toEqual({token:null});
});
it('bounds storage to 500 received referral records',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const signed=token(),now=Date.now();
 const records=Object.fromEntries(Array.from({length:501},(_,i)=>{
  const page='https://example.org/old/'+i;
  return [genesis+'|'+page,{token:signed,target:page,genesisHash:genesis,savedAt:now-i-1,expiresAt:now+86400000}];
 }));
 await bg.storage.setLocal({personalReferrals:records});
 await cache.rememberReferral(target+'#wika-ref='+signed);
 const bounded=await bg.storage.getLocal('personalReferrals');
 expect(Object.keys(bounded!)).toHaveLength(500);
 expect(bounded![genesis+'|'+target]?.token).toBe(signed);
});

it('compact links restore legacy bytes, share retention and Forget with old links, and reject destination tampering',async()=>{
 const bg=await loadBackground();const cache=await import('@/background/referral-cache');const signed=token();
 const compact=encodeCompactPersonalShare(decodePersonalShare(signed)),url=target+'#wika-ref='+compact;
 const tab=await fakeBrowser.tabs.create({url,active:true});
 await cache.beforeReferralNavigation(tab.id!,url);await fakeBrowser.tabs.update(tab.id!,{url:target});await cache.commitReferralNavigation(tab.id!);
 expect((await cache.pageReferral(tab.id!,target,genesis)).token).toBe(signed);
 const initial=Object.values((await bg.storage.getLocal('personalReferrals'))!)[0]!;
 await cache.rememberReferral(target+'#wika-ref='+signed,Date.now()+1000);
 expect(Object.values((await bg.storage.getLocal('personalReferrals'))!)[0]!.savedAt).toBe(initial.savedAt);
 const moved='https://example.org/moved';await cache.rememberReferral(moved+'#wika-ref='+compact);
 expect(await cache.cachedReferral(moved,genesis)).toEqual({token:null});
 await cache.forgetReferral(signed);await cache.rememberReferral(url);
 expect(await cache.pageReferral(tab.id!,target,genesis)).toEqual({token:null});
});
