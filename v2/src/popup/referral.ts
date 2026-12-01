import {useQuery} from '@tanstack/react-query';
import {client} from '@/ui/client';
import {useConnection} from '@/ui/hooks';
import {shareTokenFromUrl} from '@/shared/share-link';
import type {ActiveTab} from './tab';

export function usePageReferral(tab:ActiveTab,page:string|null) {
  const {data:connection}=useConnection();
  const enabled=tab.id!==undefined&&!!page&&page===tab.url;
  const query=useQuery({queryKey:['page-referral',tab.id,page,connection?.networkId],enabled,
    queryFn:()=>client.request('referral.resolve',{tabId:tab.id!,url:page!}),retry:false,staleTime:0});
  return {token:query.data?query.data.token??undefined:page===tab.url?shareTokenFromUrl(tab.raw):undefined,
    pending:enabled&&(query.isPending||query.isFetching)};
}
