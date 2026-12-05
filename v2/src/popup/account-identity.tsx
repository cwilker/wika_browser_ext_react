import {useQuery} from '@tanstack/react-query';
import type {AccountMeta} from '@/shared/types';
import {client} from '@/ui/client';
import {useStatus} from '@/ui/hooks';
import {Identicon} from '@/ui/components';
/** Read the chain-verified public identity; never overwrite private wallet metadata. */
export function usePublicWalletProfile(publicKey:string|undefined){
 const {data:status}=useStatus();
 return useQuery({queryKey:['publicProfileAuthor',status?.prefs.networkId,publicKey],enabled:!!publicKey,queryFn:()=>client.request('profiles.get',{account:publicKey!}),staleTime:30000,retry:false});
}
export function AccountName({account}:{account:AccountMeta}){const {data}=usePublicWalletProfile(account.publicKey);return <>{data?.status==='active'?data.profile?.name??account.name:account.name}</>;}
export function AccountPicture({account,size=32}:{account:AccountMeta;size?:number}){const {data}=usePublicWalletProfile(account.publicKey);const picture=data?.status==='active'?data.profile?.picture:null;return picture?<img src={picture} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover"/>:<Identicon address={account.address} size={size}/>;}
