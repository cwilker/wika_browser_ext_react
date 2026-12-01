import {useEffect,useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {client} from '@/ui/client';
import type {NativeCommentAction} from '@/shared/discussion';

/** Quotes only paused, valid input. A cached quote for other text or identity
 * must never enable signing. Quotes are read-only; the button is the approval. */
export function useCommentCost(action:NativeCommentAction|null,scope:string,enabled:boolean) {
  const key=JSON.stringify([scope,action]);
  const [snapshot,setSnapshot]=useState<{key:string;action:NativeCommentAction}|null>(null);
  useEffect(()=>{
    if(!action || !enabled)return;
    const timer=setTimeout(()=>setSnapshot({key,action}),300);
    return()=>clearTimeout(timer);
    // key covers exact text, quote, parent/revision and account; scope covers network.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[key,enabled]);
  const matching=Boolean(action && snapshot?.key===key);
  const query=useQuery({queryKey:['comment-cost',snapshot?.key],
    queryFn:()=>client.request('discussion.quote',{action:snapshot!.action}),
    enabled:enabled && matching,retry:false,staleTime:10000,refetchInterval:15000});
  return {...query,error:matching?query.error:null,quote:matching?query.data:undefined,
    checking:!matching || query.isFetching,action:matching?snapshot!.action:null};
}
