import {it,expect} from 'vitest';
import {createWalletWithAccount,loadBackground} from './helpers';
it('recovers merchant-signed renewals for the payer and merges signed approvals without duplicates',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg);
 const {billingBlock,recordSignedBilling}=await import('@/background/billing-activity'),{restoreBillingActivity}=await import('@/background/tx');
 const hash='0x'+'11'.repeat(32),genesis='0x'+'22'.repeat(32),merchant='5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',mandate='0x'+'33'.repeat(32);
 const phase={isApplyExtrinsic:true,asApplyExtrinsic:{toNumber:()=>1}};
 const events=[{phase,event:{section:'purchases',method:'SubscriptionPaid',data:[mandate,account.address,merchant,'2','1000000000000','terms','1796400000','1796400060']}}];
 const api={genesisHash:{toHex:()=>genesis},rpc:{chain:{getBlockHash:async()=>({toHex:()=>hash}),getBlock:async()=>({block:{extrinsics:[{method:{section:'timestamp',method:'set',args:['1796400000000']}},{isSigned:true,signer:{toString:()=>merchant},hash:{toHex:()=>hash},method:{section:'purchases',method:'chargeSubscription'}}]}})}},at:async()=>({query:{system:{events:async()=>events}}})};
 const records=await billingBlock(api as never,42,[0],account,'test','ws://test');expect(records).toHaveLength(1);expect(records[0]).toMatchObject({params:{kind:'billing',action:'renewal',amount:'1000000000000',cycle:2,eventIndex:0,blockNumber:42},status:'finalized'});
 expect(await billingBlock(api as never,42,[0],{...account,address:merchant},'test','ws://test')).toEqual([]);
 await restoreBillingActivity(records);await restoreBillingActivity(records);expect((await bg.storage.getActivity())).toHaveLength(1);
 await bg.storage.setLocal({activity:[]});
 await recordSignedBilling(api as never,account as never,hash as `0x${string}`,{kind:'billing',action:'renewal',genesisHash:genesis},'100',false);
 const local=(await bg.storage.getActivity())[0]!;records[0]!.networkId=local.networkId;
 await restoreBillingActivity(records);const restored=await bg.storage.getActivity();expect(restored).toHaveLength(1);expect(restored[0]).toMatchObject({id:local.id,fee:'100',status:'finalized',params:{action:'renewal',mandateId:mandate}});
});
it('recovers authorization and cancellation independently of current mandate storage',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),{billingBlock}=await import('@/background/billing-activity');
 const phase={isApplyExtrinsic:true,asApplyExtrinsic:{toNumber:()=>1}},hash='0x'+'aa'.repeat(32);
 const events=['MandateAuthorized','MandateCancelled'].map(method=>({phase,event:{section:'purchases',method,data:['id',account.address,'merchant']}}));
 const api={genesisHash:{toHex:()=>hash},rpc:{chain:{getBlockHash:async()=>({toHex:()=>hash}),getBlock:async()=>({block:{extrinsics:[{method:{section:'timestamp',method:'set',args:['1000']}},{isSigned:true,hash:{toHex:()=>hash}}]}})}},at:async()=>({query:{system:{events:async()=>events}}})};
 const records=await billingBlock(api as never,10,null,account,'test','ws://test');expect(records.map(e=>e.params.kind==='billing'&&e.params.action)).toEqual(['authorize','cancel']);
});
