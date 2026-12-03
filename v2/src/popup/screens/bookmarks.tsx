import {useNavigate} from '@tanstack/react-router';
import {useUi} from '../store';
import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {browser} from 'wxt/browser';
import type {BookmarkInput} from '@wika/shared/bookmarks';
import {useSelectedAccount} from '@/ui/hooks';
import {client} from '@/ui/client';
import {Button,Card,ConfirmDialog,Notice} from '@/ui/components';
import {Screen} from '../layout';
import {useActiveTabUrl} from '../tab';
import {discussionPageForTab} from '@/shared/discussion';
function useBookmarks(){
 const account=useSelectedAccount();
 const query=useQuery({queryKey:['bookmarks',account?.id],enabled:Boolean(account),queryFn:()=>client.request('bookmarks.get',{}),refetchInterval:1500});
 // A separate deduplicated query syncs in the background; cached lists paint first.
 useQuery({queryKey:['bookmark-sync',account?.id],enabled:Boolean(account),queryFn:()=>client.request('bookmarks.get',{sync:true}),refetchInterval:15000,staleTime:10000});
 return query;
}
function Consent({open,onClose,onApproved}:{open:boolean;onClose:()=>void;onApproved:()=>Promise<void>}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 return <ConfirmDialog open={open} onOpenChange={value=>{if(!value&&!busy)onClose();}} title="Enable saved-page sync?">
  <p>Discovery stores a private saved list for this wallet. Allow this browser to read and change it for 90 days. The same wallet can access the list on mobile.</p>
  <p className="text-sm text-muted">Free · no blockchain transaction · no permission to spend WIKA.</p>
  {error&&<Notice tone="danger">{error}</Notice>}
  <div className="flex gap-2"><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button><Button busy={busy} onClick={async()=>{setBusy(true);setError('');try{await client.request('bookmarks.enable',{});await onApproved();onClose();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Enable sync</Button></div>
 </ConfirmDialog>;
}
export function SavePageButton({item}:{item:BookmarkInput}){
 const query=useBookmarks(),cache=useQueryClient();
 const [consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const saved=query.data?.items.some(page=>page.url===item.url)??false;
 async function save(){setBusy(true);setError('');try{await client.request('bookmarks.set',{item:{url:item.url,title:item.title??'',description:item.description??''},save:!saved});await cache.invalidateQueries({queryKey:['bookmarks']});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <><Button variant="secondary" busy={busy} onClick={()=>{if(!query.data?.enabled)setConsent(true);else void save();}}>{saved?'✓ Saved':'Save page'}</Button>
 {error&&<p role="alert" className="text-xs text-bad">{error}</p>}
 <Consent open={consent} onClose={()=>setConsent(false)} onApproved={save}/></>;
}
export function SavedPages(){
 const query=useBookmarks(),cache=useQueryClient();const [consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const navigate=useNavigate(),updateWorkspace=useUi(state=>state.updateWorkspace);
 const data=query.data;const tab=useActiveTabUrl();const page=discussionPageForTab(tab.raw,import.meta.env.WXT_DISCOVERY_URL);
 useEffect(()=>{if(query.error)setError(query.error.message);},[query.error]);
 async function revoke(all=false){setBusy(true);setError('');try{await client.request('bookmarks.revoke',{all});await cache.invalidateQueries({queryKey:['bookmarks']});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <Screen title="Saved pages">
  <p className="text-xs text-muted">Private list for your selected wallet · synced through Discovery.</p>
  {error&&<Notice tone="danger">{error}</Notice>}
  {page&&<Card><p className="mb-2 break-all text-xs">Current page · {page}</p><SavePageButton item={{url:page,title:tab.title??''}}/></Card>}
  {!data?.enabled&&<Card><p className="mb-3 text-sm">Enable sync once on this device to access this wallet’s saved pages.</p><Button onClick={()=>setConsent(true)}>Enable saved-page sync</Button></Card>}
  {data?.error&&<Notice tone="warn">{data.error} Your cached list remains available.</Notice>}
  {Boolean(data?.pending)&&<Notice tone="info">{data?.pending} change(s) waiting to sync. Keep Wika open or return when connected.</Notice>}
  {data?.enabled&&<div className="flex gap-2"><Button variant="secondary" onClick={()=>void client.request('bookmarks.get',{sync:true}).then(()=>cache.invalidateQueries({queryKey:['bookmarks']}))}>Sync now</Button>
   {data.items.length>0&&<Button variant="secondary" onClick={async()=>{setError('');try{await client.request('bookmarks.explore',{});}catch(e){setError((e as Error).message);}}}>Explore saved ↗</Button>}</div>}
  {data?.enabled&&!data.items.length&&<p className="text-sm text-muted">Save an article from Page or the floating toolbar to find it here.</p>}
  {data?.items.map(item=><Card key={item.url} className="flex flex-col gap-2"><button className="text-left text-sm font-semibold text-brand-text" onClick={()=>void browser.tabs.create({url:item.url})}>{item.title||new URL(item.url).hostname}</button><p className="break-all text-xs text-muted">{item.url}</p>{item.description&&<p className="text-sm">{item.description}</p>}
   <div className="flex gap-2"><button className="text-sm text-brand-text" onClick={()=>{updateWorkspace({commentPage:item.url,screen:'/comments'});void navigate({to:'/comments'});}}>Comments</button><Button variant="secondary" busy={busy} onClick={async()=>{setBusy(true);setError('');try{await client.request('bookmarks.set',{item,save:false});await cache.invalidateQueries({queryKey:['bookmarks']});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Remove</Button></div></Card>)}
  {data?.enabled&&<details className="text-xs"><summary>Sync access</summary><p className="my-2">Permission expires {data.expiresAt?new Date(data.expiresAt).toLocaleDateString():'after 90 days'}. Revoking access keeps your server-side saved pages.</p><Button variant="secondary" busy={busy} onClick={()=>void revoke()}>Disconnect this device</Button><Button variant="secondary" busy={busy} onClick={()=>void revoke(true)}>Revoke all devices</Button></details>}
  <Consent open={consent} onClose={()=>setConsent(false)} onApproved={async()=>{await cache.invalidateQueries({queryKey:['bookmarks']});}}/>
 </Screen>;
}
