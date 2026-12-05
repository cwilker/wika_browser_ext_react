import {it,expect,vi} from 'vitest';
import {createWalletWithAccount,loadBackground} from './helpers';
it('journals generic intent before signing, observes exact hash after restart and never broadcasts for a website',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),{genericIntent,observeGeneric}=await import('@/background/generic-activity'),{patch}=await import('@/background/tx');
 const {decodeAddress}=await import('@polkadot/util-crypto'),{u8aToHex}=await import('@polkadot/util');
 const genesis='0x'+'22'.repeat(32),txHash=('0x'+'aa'.repeat(32)) as `0x${string}`,blockHash='0x'+'bb'.repeat(32),submit=vi.fn();let head:((value:unknown)=>Promise<void>)|undefined;
 const event={phase:{isApplyExtrinsic:true,asApplyExtrinsic:{toNumber:()=>1}},event:{section:'system',method:'ExtrinsicSuccess',data:[],meta:{fields:[]}}};
 const api={genesisHash:{toHex:()=>genesis},registry:{createType:(_name:string,value:string)=>({toHex:()=>u8aToHex(decodeAddress(value))})},rpc:{author:{submitExtrinsic:submit},chain:{getFinalizedHead:async()=>10,getHeader:async()=>({number:{toNumber:()=>10}}),getBlockHash:async()=>({toHex:()=>blockHash}),getBlock:async()=>({block:{extrinsics:[{hash:{toHex:()=> '0x'+'dd'.repeat(32)},method:{section:'timestamp',method:'set',args:['1796400000000']}},{isSigned:true,hash:{toHex:()=>txHash},signer:{toString:()=>account.address},method:{section:'system',method:'remark'}}]}}),subscribeFinalizedHeads:async(fn:typeof head)=>{head=fn;return ()=>{};}}},at:async()=>({query:{system:{events:async()=>[event]}}})};
 const {activityBlock}=await import('@wika/shared/activity');expect(await activityBlock(api,9)).toHaveLength(1);
 const id=await genericIntent(api as never,account as never,'https://site.test','0x0001','system.remark','3','100');
 expect((await bg.storage.getActivity())[0]).toMatchObject({id,params:{kind:'generic',method:'0x0001',origin:'https://site.test'},status:'pending'});expect((await bg.storage.getActivity())[0]!.txHash).toBeUndefined();
 await patch(id,{txHash,status:'unknown'});await observeGeneric(api as never,id);await vi.waitFor(()=>expect(head).toBeDefined());await head!({number:{toNumber:()=>12}});
 expect((await bg.storage.getActivity())[0]).toMatchObject({id,status:'finalized',blockHash,txHash});expect(submit).not.toHaveBeenCalled();expect(await bg.storage.getActivity()).toHaveLength(1);
});
it('confirmed cache trimming never evicts unresolved signatures',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),{upsert}=await import('@/background/tx');
 const pending=Array.from({length:205},(_,i)=>({id:`pending-${i}`,accountId:account.id,address:account.address,networkId:'test',endpoint:'ws://test',params:{kind:'send' as const,to:account.address,amount:'1'},status:'unknown' as const,createdAt:i,updatedAt:i}));
 await bg.storage.setLocal({activity:pending});await upsert({...pending[0]!,id:'confirmed',status:'finalized'});const entries=await bg.storage.getActivity();expect(entries.filter(e=>e.status==='unknown')).toHaveLength(205);expect(entries.find(e=>e.id==='pending-0')).toBeDefined();
});
it('untrusted websites cannot enumerate wallet history through private RPCs',async()=>{
 const bg=await loadBackground();await expect(bg.page('https://site.test','activity.history',{})).rejects.toMatchObject({code:'FORBIDDEN'});
});

it('profile history reads the viewed wallet cache without switching accounts or touching its private journal',async()=>{
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg),{walletActivity}=await import('@/background/activity-history');
 const {decodeAddress}=await import('@polkadot/util-crypto'),{u8aToHex}=await import('@polkadot/util');
 const genesis='0x'+'11'.repeat(32),other='0x'+'22'.repeat(32),prefs=await bg.storage.getPrefs(),own=u8aToHex(decodeAddress(account.address));
 const group=(id:string)=>({id,block:1,extrinsicIndex:0});
 await bg.storage.setLocal({activityNetworkGenesis:{[prefs.networkId]:genesis},finalizedActivity:{version:1,scopes:{[genesis+':'+own]:{updatedAt:1,groups:[group('own')]},[genesis+':'+other]:{updatedAt:1,groups:[group('viewed')]}}} as never});
 expect((await walletActivity({address:other,offline:true})).cached.map(g=>g.id)).toEqual(['viewed']);
 expect((await walletActivity({offline:true})).cached.map(g=>g.id)).toEqual(['own']);expect((await bg.storage.getPrefs()).selectedAccount).toBe(account.id);expect(await bg.storage.getActivity()).toEqual([]);
});
