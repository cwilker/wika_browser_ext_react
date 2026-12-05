import {createSubscriptionClient,type SubscriptionList} from '@wika/shared/subscriptions';
import {u8aToHex,u8aWrapBytes,stringToU8a} from '@polkadot/util';
import {getPrefs,getLocal,setLocal} from './storage';
import {getAccount} from './accounts';
import {getPair} from './keyring';
import {discoveryFetch,discoveryOrigin} from './discovery';
let tail:Promise<unknown>=Promise.resolve();
async function context(){
 const prefs=await getPrefs();if(!prefs.selectedAccount)throw Error('Select a wallet first.');
 const account=await getAccount(prefs.selectedAccount),origin=discoveryOrigin();
 const {genesisHash}=await discoveryFetch({route:'config'}) as {genesisHash:string};
 const scope=JSON.stringify([origin,genesisHash,account.publicKey]);
 const client=createSubscriptionClient({origin,genesisHash,address:account.address,owner:account.publicKey.slice(2),device:'Wika browser extension',
  get:async()=>(await getLocal('subscriptionSessions'))?.[scope]??null,
  set:value=>{const next=tail.catch(()=>{}).then(async()=>{const sessions={...(await getLocal('subscriptionSessions'))};if(value)sessions[scope]=value;else delete sessions[scope];await setLocal({subscriptionSessions:sessions});});tail=next;return next;}});
 return {account,client,scope};
}
export type SubscriptionView={list:SubscriptionList|null;scope:string;address:string};
export async function subscriptionsGet():Promise<SubscriptionView>{const ctx=await context();return {list:await ctx.client.list(),scope:ctx.scope,address:ctx.account.address};}
export async function subscriptionsEnable(){const ctx=await context();await ctx.client.connect(async message=>{
 if((await getPrefs()).selectedAccount!==ctx.account.id)throw Error('Wallet changed. Review tracking again.');
 return u8aToHex((await getPair(ctx.account.id)).sign(u8aWrapBytes(stringToU8a(message))));});return subscriptionsGet();}
export async function subscriptionsRevoke(){const ctx=await context();await ctx.client.revoke();return subscriptionsGet();}
