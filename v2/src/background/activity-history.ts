import {decodeAddress} from '@polkadot/util-crypto';
import {u8aToHex} from '@polkadot/util';
import {resumeGeneric} from './generic-activity';
import {fetchActivityPage,cacheActivity,type ActivityCache} from '@wika/shared/activity-client';
import {activityAccount,type ActivityFilter} from '@wika/shared/activity';
import {chain} from './chain';
import {getAccount} from './accounts';
import {getPrefs,getLocal,setLocal,getActivity} from './storage';
import {patch} from './tx';
let writes:Promise<unknown>=Promise.resolve();
export async function walletActivity({filter='all',cursor,offline=false,address}:{filter?:ActivityFilter;cursor?:string;offline?:boolean;address?:string}){
 const prefs=await getPrefs();if(!prefs.selectedAccount)throw Error('Select a wallet first.');
 const account=await getAccount(prefs.selectedAccount),cache=await getLocal('finalizedActivity'),owner=address??account.address;
 const own=u8aToHex(decodeAddress(owner))===account.publicKey;
 if(offline){const genesis=(await getLocal('activityNetworkGenesis'))?.[prefs.networkId];return {cached:genesis?cache?.scopes[genesis+':'+u8aToHex(decodeAddress(owner))]?.groups??[]:[],page:null};}
 const api=await chain.ready(10000),genesis=api.genesisHash.toHex(),endpoint=chain.info.endpoint;
 if(own)void resumeGeneric(api);
 const scope=genesis+':'+activityAccount(api,owner);
 const origin=import.meta.env.WXT_DISCOVERY_URL;if(!origin)throw Error('Discovery history is not configured.');
 const page=await fetchActivityPage({origin,api,address:owner,genesis,filter,cursor});
 if((await getPrefs()).selectedAccount!==account.id||chain.info.networkId!==prefs.networkId||chain.info.endpoint!==endpoint)throw Error('Wallet or network changed. Refresh activity.');
 const write=writes.then(async()=>{const current=await getLocal('finalizedActivity');await setLocal({finalizedActivity:cacheActivity(current as ActivityCache|undefined,scope,page.groups),activityNetworkGenesis:{...await getLocal('activityNetworkGenesis'),[prefs.networkId]:genesis}});});writes=write.catch(()=>{});await write;
 for(const entry of own?await getActivity():[]){
  if(entry.accountId!==account.id||entry.networkId!==chain.info.networkId||!entry.txHash)continue;
  const group=page.groups.find(g=>g.txHash===entry.txHash);if(group&&!['failed','finalized'].includes(entry.status))await patch(entry.id,{status:group.result==='failure'?'failed':'finalized',blockHash:group.blockHash as `0x${string}`,error:group.result==='failure'?'The blockchain rejected this transaction.':group.result==='partial'?'Some batch items failed. Open transaction effects.':undefined});
 }
 return {cached:[],page};
}
