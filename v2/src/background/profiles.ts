import {genericIntent,observeGeneric} from './generic-activity';
import {patch} from './tx';
import type {Hex} from '@/shared/types';
import {encodePublicProfile,profileHash,profileLocation,fetchPublicProfile,readProfileRecord,stagePublicProfile} from '@wika/shared/profiles';
import {u8aToHex,u8aWrapBytes,stringToU8a} from '@polkadot/util';
import {getPrefs,getSession} from './storage';
import {getAccount} from './accounts';
import {getPair} from './keyring';
import {chain} from './chain';
import {discoveryOrigin,discoveryFetch} from './discovery';
import {searchQuery,peopleSearchSchema} from '@wika/shared/search';
import {configSchema} from '@wika/shared/models';
import {broadcastProfile} from '@wika/shared/profiles';
export type ProfileInput={name:string;bio:string;picture:string|null;location?:string;remove?:boolean};
async function context(){
 if(!await getSession('vaultKey'))throw Error('Unlock your wallet.');
 const prefs=await getPrefs();if(!prefs.selectedAccount)throw Error('Select a wallet.');
 const account=await getAccount(prefs.selectedAccount),api=await chain.ready();
 return {account,api,genesis:api.genesisHash.toHex(),origin:discoveryOrigin()};
}
/** Public lookup only; never selects a wallet or requests a signature. */
export async function profilesSearch(raw:string){
 const {genesis}=await context(),q=searchQuery(raw);
 if(!q)return {people:[],hasMore:false};
 const config=configSchema.parse(await discoveryFetch({route:'config'}));
 if(config.genesisHash!==genesis)throw Error('Discovery serves another network. Check Settings.');
 return peopleSearchSchema.parse(await discoveryFetch({route:'people',q}));
}
export async function profilesGet(address?:string){const {api,account,genesis,origin}=await context();const owner=address??account.publicKey;return fetchPublicProfile({origin,genesis,account:owner,api});}
export async function profilesQuote(input:ProfileInput){
 const {api,account,genesis,origin}=await context(),current=await readProfileRecord(api,account.address);
 if(!current.supported)throw Error('This network does not support public profiles.');
 const body=input.remove?null:encodePublicProfile({version:1,genesisHash:genesis,account:account.publicKey,name:input.name.trim(),bio:input.bio.trim(),picture:input.picture});
 const hash=body?profileHash(body):null,location=body?(input.location?profileLocation(input.location):new URL('/api/profile-document?hash='+hash,origin).href):null;
 const tx=input.remove?api.tx.profiles!.removeProfile!(current.revision):api.tx.profiles!.setProfile!(current.revision,hash,location);
 return {accountId:account.id,genesis,revision:current.revision,body,hash,location,fee:(await tx.paymentInfo(account.address)).partialFee.toString(),input};
}
let pending=false;
export async function profilesPublish(input:ProfileInput,expected:{accountId:string;genesis:string;revision:number;maxFee:string}){
 if(pending)throw Error('A profile update is already pending.');pending=true;
 try{const quote=await profilesQuote(input);if(quote.accountId!==expected.accountId||quote.genesis!==expected.genesis||quote.revision!==expected.revision)throw Error('Wallet, network or profile changed. Review again.');if(BigInt(quote.fee)>BigInt(expected.maxFee))throw Error('Fee increased. Review again.');
 const {api,account,origin,genesis}=await context();
 if(quote.body)await stagePublicProfile({origin,genesis,account:account.publicKey,body:quote.body,...(input.location?{location:input.location}:{}),sign:async message=>u8aToHex((await getPair(account.id)).sign(u8aWrapBytes(stringToU8a(message))))});

 if((await getPrefs()).selectedAccount!==expected.accountId||await chain.ready()!==api)throw Error('Wallet or network changed. Review again.');
 const tx=input.remove?api.tx.profiles!.removeProfile!(expected.revision):api.tx.profiles!.setProfile!(expected.revision,quote.hash,quote.location);
 await tx.signAsync(await getPair(account.id),{nonce:-1,era:64});
 const id=await genericIntent(api,account,origin,input.remove?"profiles.removeProfile":"profiles.setProfile",tx.method.toHex(),tx.nonce.toString(),quote.fee);await patch(id,{txHash:tx.hash.toHex() as Hex});void observeGeneric(api,id);
 try{const block=await broadcastProfile(tx);await patch(id,{status:"finalized",blockHash:block as Hex});}catch(e){await patch(id,{status:(e as Error).message.includes("transaction failed")?"failed":"unknown",error:(e as Error).message});throw e;}
 return profilesGet();
 }finally{pending=false;}
}
