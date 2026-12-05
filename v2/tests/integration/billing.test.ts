import {describe,it,expect,vi} from 'vitest';
import {createWalletWithAccount,loadBackground} from './helpers';
const id='0x'+'11'.repeat(32),genesis='0x'+'22'.repeat(32);
async function setup(){
 const bg=await loadBackground(),{account}=await createWalletWithAccount(bg);let active=true;
 const record={payer:account.address,merchant:'0x'+'33'.repeat(32),amount:'1000000000000',termsHash:'0x'+'44'.repeat(32),firstDue:100,interval:60,retryWindow:30,maxPayments:3,nextCycle:0};
 const tx={paymentInfo:vi.fn(async()=>({partialFee:100n})),signAsync:vi.fn(async()=>{}),hash:{toHex:()=> '0x'+'55'.repeat(32)},toHex:()=> '0x1234',send:vi.fn(async(callback:(r:unknown)=>void)=>{
  const stored=await bg.storage.getLocal('billingTransactions');expect(Object.values(stored??{})[0]).toMatchObject({signed:'0x1234',status:'pending'});
  expect((await bg.storage.getActivity())[0]).toMatchObject({params:{kind:'billing',action:'cancel'},status:'pending'});
  active=false;callback({status:{isFinalized:true,asFinalized:{toHex:()=> '0x'+'66'.repeat(32)}}});return ()=>{};
 })};
 const api={genesisHash:{toHex:()=>genesis},rpc:{chain:{getFinalizedHead:async()=> '0xfinal'}},at:async()=>({query:{purchases:{walletMandates:async()=>({toJSON:()=>active?[id]:[]}),mandates:async()=>({toJSON:()=>record})}}}),tx:{purchases:{cancelSubscription:()=>tx}}};
 const {chain}=await import('@/background/chain');vi.spyOn(chain,'ready').mockResolvedValue(api as never);
 return {bg,account,tx,input:{id,accountId:account.id,genesisHash:genesis,maxFee:'100'}};
}
describe('direct subscription cancellation',()=>{
 it('reads finalized permissions without Discovery login and stores signed bytes before send',async()=>{
  const {bg,account,tx,input}=await setup();
  expect(await bg.call('billing.get')).toMatchObject({supported:true,accountId:account.id,mandates:[{id,amount:'1000000000000'}]});
  expect(await bg.call('billing.quote',{id})).toMatchObject({fee:'100',genesisHash:genesis});
  expect(await bg.call('billing.cancel',input)).toMatchObject({mandates:[]});expect(tx.send).toHaveBeenCalledTimes(1);expect((await bg.storage.getActivity())[0]).toMatchObject({params:{kind:'billing',action:'cancel'},status:'finalized'});
  expect(Object.values(await bg.storage.getLocal('billingTransactions')??{})[0]).toMatchObject({status:'finalized'});
 });
 it('rejects switched wallets, wrong networks and higher fees before signing',async()=>{
  const {bg,tx,input}=await setup();
  await expect(bg.call('billing.cancel',{...input,accountId:'other'})).rejects.toThrow();
  await expect(bg.call('billing.cancel',{...input,genesisHash:'0x'+'ff'.repeat(32)})).rejects.toThrow();
  await expect(bg.call('billing.cancel',{...input,maxFee:'99'})).rejects.toThrow();expect(tx.signAsync).not.toHaveBeenCalled();expect(tx.send).not.toHaveBeenCalled();
  await expect(bg.page('https://merchant.test','billing.cancel',input)).rejects.toMatchObject({code:'FORBIDDEN'});
 });
 it('preserves uncertain outcomes and never automatically rebroadcasts',async()=>{
  const {bg,tx,input}=await setup();tx.send.mockRejectedValueOnce(Error('transport disappeared'));
  await expect(bg.call('billing.cancel',input)).rejects.toThrow();expect(tx.send).toHaveBeenCalledTimes(1);expect(Object.values(await bg.storage.getLocal('billingTransactions')??{})[0]).toMatchObject({status:'unknown'});
 });
});
