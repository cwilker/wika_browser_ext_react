import {recordSignedBilling} from './billing-activity';
import {patch} from './tx';
import {readBilling,cancelBilling,broadcastBilling} from '@wika/core';
import {chain} from './chain';
import {getPrefs,saveBillingTransaction} from './storage';
import {getAccount} from './accounts';
import {getPair} from './keyring';
const submitting=new Set<string>();
export async function billingGet(){const prefs=await getPrefs();if(!prefs.selectedAccount)throw Error('Select a wallet');const account=await getAccount(prefs.selectedAccount),api=await chain.ready();return {...await readBilling(api,account.address),accountId:account.id,genesisHash:api.genesisHash.toHex()};}
export async function billingQuote(id:string){const view=await billingGet();if(!view.mandates.some(m=>m.id===id))throw Error('Permission is no longer active');const api=await chain.ready(),account=await getAccount(view.accountId);return {fee:(await cancelBilling(api,id).paymentInfo(account.address)).partialFee.toString(),accountId:view.accountId,genesisHash:view.genesisHash};}
export async function billingCancel(input:{id:string;accountId:string;genesisHash:string;maxFee:string}){
 const prefs=await getPrefs();if(prefs.selectedAccount!==input.accountId)throw Error('Wallet changed. Review cancellation again.');
 const api=await chain.ready();if(api.genesisHash.toHex()!==input.genesisHash)throw Error('Network changed. Review cancellation again.');
 const key=input.genesisHash+input.accountId+input.id;if(submitting.has(key))throw Error('Cancellation is pending. Refresh its status.');
 submitting.add(key);
 try{
  const account=await getAccount(input.accountId),tx=cancelBilling(api,input.id),info=await tx.paymentInfo(account.address);
  if(BigInt(info.partialFee.toString())>BigInt(input.maxFee))throw Error('Fee increased. Review cancellation again.');
  if((await getPrefs()).selectedAccount!==input.accountId||await chain.ready()!==api)throw Error('Wallet or network changed. Review cancellation again.');
  const pair=await getPair(account.id);
  await tx.signAsync(pair,{nonce:-1,era:64});
  await saveBillingTransaction(key,{hash:tx.hash.toHex(),signed:tx.toHex(),createdAt:Date.now(),status:'pending'});
  const activityId=await recordSignedBilling(api,account,tx.hash.toHex() as import('@/shared/types').Hex,{kind:'billing',action:'cancel',mandateId:input.id,genesisHash:input.genesisHash},info.partialFee.toString(),false);
  try{const block=await broadcastBilling(tx);await patch(activityId,{status:'finalized',blockHash:block as import('@/shared/types').Hex});await saveBillingTransaction(key,{hash:tx.hash.toHex(),status:'finalized'});}catch(e){await patch(activityId,{status:(e as Error).message.startsWith('Billing transaction failed')?'failed':'unknown',error:(e as Error).message});await saveBillingTransaction(key,{hash:tx.hash.toHex(),status:'unknown'});throw e;}
  return billingGet();
 }finally{submitting.delete(key);}
}
