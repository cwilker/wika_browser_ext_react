import type {ApiPromise} from '@polkadot/api';
import {activityBlock} from '@wika/shared/activity';
import {chain} from './chain';
import {getActivity} from './storage';
import {upsert,patch} from './tx';
import type {AccountMeta,ActivityEntry,Hex} from '@/shared/types';
const watching=new Set<string>();
export async function genericIntent(api:ApiPromise,account:AccountMeta,origin:string,method:string,call:string,nonce:string,fee:string|null){
 const now=Date.now(),fromBlock=(await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber();
 const entry:ActivityEntry={id:crypto.randomUUID(),accountId:account.id,address:account.address,networkId:chain.info.networkId,endpoint:chain.info.endpoint,
  params:{kind:'generic',origin,method,call,nonce,genesisHash:api.genesisHash.toHex(),fromBlock,scannedThrough:Math.max(0,fromBlock-2)},fee:fee??undefined,status:'pending',createdAt:now,updatedAt:now};
 await upsert(entry);return entry.id;
}
/** Observe an exact signed hash. The submitting website alone broadcasts it. */
export async function observeGeneric(api:ApiPromise,id:string){
 if(watching.has(id))return;watching.add(id);let stop:(()=>void)|undefined,done=false,busy=false;
 const finish=()=>{done=true;watching.delete(id);stop?.();clearTimeout(timer);};
 const timer=setTimeout(()=>{finish();void patch(id,{status:'unknown',error:'Confirmation is unknown. Refresh Activity before trying again. This wallet will not resend it.'});},120000);
 void api.rpc.chain.subscribeFinalizedHeads(async header=>{
  if(busy||done)return;busy=true;
  try{
   const entry=(await getActivity()).find(e=>e.id===id);if(!entry||entry.params.kind!=='generic'||!entry.txHash||entry.params.genesisHash!==api.genesisHash.toHex()){finish();return;}
   for(let n=entry.params.scannedThrough+1;n<=Math.min(header.number.toNumber(),entry.params.scannedThrough+100)&&!done;n++){
    const hash=await api.rpc.chain.getBlockHash(n),block=await api.rpc.chain.getBlock(hash),index=block.block.extrinsics.findIndex(tx=>tx.hash.toHex()===entry.txHash);
    if(index>=0){const groups=await activityBlock(api,n),group=groups.find(g=>g.txHash===entry.txHash&&g.signer);if(!group)throw Error('No finalized transaction evidence');
     await patch(id,{status:group.result==='failure'?'failed':'finalized',blockHash:hash.toHex() as Hex,error:group.result==='failure'?'The blockchain rejected this transaction.':group.result==='partial'?'Some batch items failed. Open transaction effects.':undefined});finish();break;}
    await patch(id,{params:{...entry.params,scannedThrough:n}});
   }
  }catch{/* Never infer failure or rebroadcast from an interrupted scan. */}finally{busy=false;}
 }).then(fn=>{stop=fn;if(done)fn();},()=>{finish();void patch(id,{status:'unknown',error:'Connection lost. Refresh Activity to check confirmation.'});});
}
export async function resumeGeneric(api:ApiPromise){for(const entry of await getActivity())if(entry.params.kind==='generic'&&entry.txHash&&!['finalized','failed'].includes(entry.status)&&entry.params.genesisHash===api.genesisHash.toHex())void observeGeneric(api,entry.id);}
