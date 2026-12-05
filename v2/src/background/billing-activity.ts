import type {EventRecord} from '@polkadot/types/interfaces';
import type {ApiPromise} from '@polkadot/api';
import {u8aEq} from '@polkadot/util';
import {decodeAddress} from '@polkadot/util-crypto';
import {z} from 'zod';
import type {AccountMeta,ActivityEntry,Hex} from '@/shared/types';
import {chain} from './chain';
import {getAccount} from './accounts';
import {getPrefs,getActivity} from './storage';
import {upsert,patch,restoreBillingActivity} from './tx';
type Billing=Extract<ActivityEntry['params'],{kind:'billing'}>;
const positions=z.array(z.object({block:z.number().int().positive(),event:z.number().int().nonnegative()})).max(100);
export async function billingBlock(api:ApiPromise,block:number,indices:number[]|null,account:Pick<AccountMeta,'id'|'address'>,networkId:string,endpoint:string):Promise<ActivityEntry[]>{
 const hash=await api.rpc.chain.getBlockHash(block),view=await api.at(hash),events=await view.query.system!.events!() as unknown as EventRecord[],signed=await api.rpc.chain.getBlock(hash);
 const time=Number(signed.block.extrinsics.find(tx=>tx.method.section==='timestamp'&&tx.method.method==='set')?.method.args[0]?.toString());if(!Number.isSafeInteger(time)||time<=0)return [];
 const result:ActivityEntry[]=[];
 for(const index of indices??Array.from({length:events.length},(_,i)=>i)){
  const record=events[index];if(!record||!record.phase.isApplyExtrinsic||record.event.section!=='purchases')continue;
  const {method,data}=record.event;if(!['MandateAuthorized','MandateCancelled','SubscriptionPaid'].includes(method)||!u8aEq(decodeAddress(data[1]!.toString()),decodeAddress(account.address)))continue;
  const tx=signed.block.extrinsics[record.phase.asApplyExtrinsic.toNumber()];if(!tx?.isSigned)continue;
  const action=method==='MandateAuthorized'?'authorize':method==='MandateCancelled'?'cancel':'renewal';
  const params:Billing={kind:'billing',action,mandateId:data[0]!.toString(),genesisHash:api.genesisHash.toHex(),eventIndex:index,blockNumber:block,
   ...(action==='cancel'?{}:{merchant:data[2]!.toString()}),...(action==='renewal'?{amount:data[4]!.toString(),cycle:Number(data[3]!.toString()),accessUntil:Number(data[7]!.toString())}:{})};
  const txHash=tx.hash.toHex() as Hex;result.push({id:`billing:${api.genesisHash.toHex()}:${txHash}:${index}`,accountId:account.id,address:account.address,networkId,endpoint,params,status:'finalized',txHash,blockHash:hash.toHex() as Hex,createdAt:time,updatedAt:time});
 }
 return result;
}
export async function restoreBillingHistory(){
 const origin=import.meta.env.WXT_DISCOVERY_URL,{selectedAccount}=await getPrefs();if(!origin||!selectedAccount)return;
 const account=await getAccount(selectedAccount),api=await chain.ready(5000),{networkId,endpoint}=chain.info;
 const url=new URL('/api/billing-history',origin);url.search=new URLSearchParams({genesis:api.genesisHash.toHex(),address:account.address}).toString();
 const response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('Subscription history is unavailable. Retry when Discovery is reachable.');
 const existing=new Set((await getActivity()).filter(e=>e.accountId===account.id&&e.networkId===networkId&&e.status==='finalized'&&e.params.kind==='billing').flatMap(e=>e.params.kind==='billing'&&e.params.blockNumber!==undefined?[e.params.blockNumber+':'+e.params.eventIndex]:[]));
 const candidates=positions.parse(await response.json()),final=(await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber(),groups=new Map<number,number[]>();
 for(const p of candidates)if(p.block<=final&&!existing.has(p.block+':'+p.event)){const indices=groups.get(p.block)??[];if(!indices.includes(p.event))indices.push(p.event);groups.set(p.block,indices);}
 const records:ActivityEntry[]=[];const entries=[...groups];
 for(let i=0;i<entries.length;i+=4)records.push(...(await Promise.all(entries.slice(i,i+4).map(([block,indices])=>billingBlock(api,block,indices,account,networkId,endpoint)))).flat());
 if((await getPrefs()).selectedAccount===account.id&&chain.info.networkId===networkId&&chain.info.endpoint===endpoint)await restoreBillingActivity(records);
}
/** Record before the website gets its signature; observe only, never broadcast for it. */
export async function recordSignedBilling(api:ApiPromise,account:AccountMeta,txHash:Hex,params:Billing,fee:string|null,observe=true,intentId?:string){
 const now=Date.now(),id=intentId??`billing:${api.genesisHash.toHex()}:${txHash}`,{networkId,endpoint}=chain.info;
 const previous=(await getActivity()).find(e=>e.id===id);if(previous&&['finalized','failed'].includes(previous.status))return id;
 await upsert({id,accountId:account.id,address:account.address,networkId,endpoint,params,status:'pending',fee:fee??undefined,txHash,createdAt:now,updatedAt:now});
 if(!observe)return id;
 const start=(await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber();
 let scanned=Math.max(0,start-2),busy=false,done=false,stop:(()=>void)|undefined;
 const timer=setTimeout(()=>{done=true;stop?.();void patch(id,{status:'unknown',error:'Billing confirmation is unknown. Refresh subscription history before retrying.'});},120000);
 void api.rpc.chain.subscribeFinalizedHeads(async header=>{
  if(busy||done)return;busy=true;
  try{for(let n=scanned+1;n<=header.number.toNumber()&&!done;n++){
   const hash=await api.rpc.chain.getBlockHash(n),block=await api.rpc.chain.getBlock(hash),index=block.block.extrinsics.findIndex(tx=>tx.hash.toHex()===txHash);scanned=n;if(index<0)continue;
   const view=await api.at(hash),events=await view.query.system!.events!() as unknown as EventRecord[];const failed=events.some(e=>e.phase.isApplyExtrinsic&&e.phase.asApplyExtrinsic.toNumber()===index&&e.event.section==='system'&&e.event.method==='ExtrinsicFailed');
   if(failed)await patch(id,{status:'failed',blockHash:hash.toHex() as Hex,error:'The blockchain rejected this subscription transaction.'});else {const records=(await billingBlock(api,n,null,account,networkId,endpoint)).filter(e=>e.txHash===txHash);if(records.length)await restoreBillingActivity(records);else await patch(id,{status:'unknown',error:'The finalized transaction has no subscription receipt.'});}
   done=true;clearTimeout(timer);stop?.();
  }}catch{/* A later head or indexed history can recover this signed hash. */}finally{busy=false;}
 }).then(fn=>{stop=fn;if(done)fn();},()=>{done=true;clearTimeout(timer);void patch(id,{status:'unknown',error:'Connection lost. Refresh subscription history to verify the result.'});});
 return id;
}
