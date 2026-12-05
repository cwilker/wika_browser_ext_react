import {searchLibrary} from '@wika/shared/search';
import {useNavigate} from '@tanstack/react-router';
import {useUi} from '../store';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {browser} from 'wxt/browser';
import {bookmarksInCollection,type BookmarkInput,type BookmarkCollection} from '@wika/shared/bookmarks';
import {useSelectedAccount} from '@/ui/hooks';
import {client} from '@/ui/client';
import {Button,Card,ConfirmDialog,Notice,Input} from '@/ui/components';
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
function CollectionPicker({item,initial,onClose,onChanged}:{item:BookmarkInput;initial:string[];onClose:()=>void;onChanged:()=>Promise<unknown>}){
 const query=useBookmarks();const [selected,setSelected]=useState(initial),[name,setName]=useState(''),[creating,setCreating]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function run(work:()=>Promise<void>){setBusy(true);setError('');try{await work();await onChanged();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <ConfirmDialog open onOpenChange={open=>{if(!open&&!busy)onClose();}} title="Save to collection">
  <p className="truncate font-medium">{item.title||new URL(item.url).hostname}</p>
  <p className="text-xs text-muted">Saved to All saved · private to your wallet</p>
  <div className="max-h-52 overflow-y-auto rounded-xl border border-line">
   <p className="border-b border-line px-3 py-3 text-sm">✓ All saved <span className="text-muted">· always included</span></p>
   {(query.data?.collections??[]).map(collection=><label key={collection.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-bg"><input type="checkbox" checked={selected.includes(collection.id)} disabled={busy} onChange={e=>setSelected(ids=>e.target.checked?[...ids,collection.id]:ids.filter(id=>id!==collection.id))}/><span className="min-w-0 break-words">{collection.name}</span></label>)}
  </div>
  {creating?<form className="flex flex-col gap-2" onSubmit={e=>{e.preventDefault();void run(async()=>{const collection={id:crypto.randomUUID(),name:name.trim()};await client.request('bookmarks.collection',{collection,remove:false});setSelected(ids=>[...ids,collection.id]);setName('');setCreating(false);});}}><Input aria-label="Collection name" placeholder="Collection name" maxLength={60} value={name} onChange={e=>setName(e.target.value)} autoFocus/><Button variant="secondary" busy={busy} disabled={!name.trim()} type="submit">Create collection</Button></form>:<button className="min-h-11 text-left font-semibold text-brand-text" onClick={()=>setCreating(true)}>+ New collection</button>}
  {error&&<Notice tone="danger">{error}</Notice>}
  <Button busy={busy} onClick={()=>void run(async()=>{await client.request('bookmarks.set',{item:{...item,collectionIds:selected},save:true});onClose();})}>Done</Button>
  <button disabled={busy} className="min-h-11 text-sm text-danger" onClick={()=>void run(async()=>{await client.request('bookmarks.set',{item,save:false});onClose();})}>Remove from saved</button>
 </ConfirmDialog>;
}
export function SavePageButton(props:{item:BookmarkInput;autoOpen?:boolean;onFinished?:()=>void}){
 const account=useSelectedAccount();return <PageSaveAction key={account?.id} {...props}/>;
}
function PageSaveAction({item,autoOpen=false,onFinished}:{item:BookmarkInput;autoOpen?:boolean;onFinished?:()=>void}){
 const query=useBookmarks(),cache=useQueryClient();
 const [consent,setConsent]=useState(false),[picker,setPicker]=useState<string[]|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);const opened=useRef(false);
 const saved=query.data?.items.find(page=>page.url===item.url);
 const changed=useCallback(()=>cache.invalidateQueries({queryKey:['bookmarks']}),[cache]);
 const save=useCallback(async()=>{setBusy(true);setError('');try{if(!saved)await client.request('bookmarks.set',{item,save:true});await changed();setPicker(saved?.collectionIds??[]);}catch(e){setError((e as Error).message);}finally{setBusy(false);}},[saved,item,changed]);
 useEffect(()=>{if(autoOpen&&query.data&&!opened.current){opened.current=true;if(!query.data.enabled)setConsent(true);else void save();}},[autoOpen,query.data,save]);
 return <><Button variant="secondary" busy={busy} onClick={()=>{if(!query.data?.enabled)setConsent(true);else void save();}}>{saved?'✓ Saved':'Save page'}</Button>
 {error&&<p role="alert" className="text-xs text-bad">{error}</p>}
 <Consent open={consent} onClose={()=>setConsent(false)} onApproved={save}/>
 {picker&&<CollectionPicker key={query.data?.scope} item={item} initial={picker} onClose={()=>{setPicker(null);onFinished?.();}} onChanged={changed}/>}
 </>;
}
function EditCollection({collection,existing,onClose,onChanged}:{collection:BookmarkCollection;existing:boolean;onClose:(removed?:boolean)=>void;onChanged:()=>Promise<unknown>}){
 const [name,setName]=useState(collection.name),[busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState(false);
 async function submit(remove=false){setBusy(true);setError('');try{await client.request('bookmarks.collection',{collection:{...collection,name:remove?collection.name:name.trim()},remove});await onChanged();onClose(remove);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <ConfirmDialog open onOpenChange={open=>{if(!open&&!busy)onClose();}} title={existing?'Edit collection':'New collection'}>
  <form className="flex flex-col gap-3" onSubmit={e=>{e.preventDefault();void submit();}}><Input autoFocus aria-label="Collection name" placeholder="Collection name" maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>{error&&<Notice tone="danger">{error}</Notice>}<Button type="submit" busy={busy} disabled={!name.trim()}>{existing?'Save name':'Create collection'}</Button></form>
  {existing&&<><p className="text-xs text-muted">Deleting a collection keeps its pages in All saved.</p><button disabled={busy} className="min-h-11 text-danger" onClick={()=>confirm?void submit(true):setConfirm(true)}>{confirm?'Confirm delete collection':'Delete collection'}</button></>}
  <button disabled={busy} className="min-h-11" onClick={()=>onClose()}>Cancel</button>
 </ConfirmDialog>;
}
export function SavedPages({autoSave=false}:{autoSave?:boolean}={}){
 const account=useSelectedAccount();return <SavedContents key={account?.id} autoSave={autoSave}/>;
}
function SavedContents({autoSave}:{autoSave:boolean}){
 const query=useBookmarks(),cache=useQueryClient();const [consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const navigate=useNavigate(),updateWorkspace=useUi(state=>state.updateWorkspace);
 const [searchText,setSearchText]=useState('');
 const [requestedFilter,setFilter]=useState('all'),[editor,setEditor]=useState<BookmarkCollection|null>(null),[organizing,setOrganizing]=useState<BookmarkInput|null>(null);
 const data=query.data;const filter=['all','unfiled'].includes(requestedFilter)||data?.collections.some(c=>c.id===requestedFilter)?requestedFilter:'all';const items=searchLibrary(bookmarksInCollection(data?.items??[],filter),data?.collections??[],searchText),selected=data?.collections.find(c=>c.id===filter);
 const changed=()=>cache.invalidateQueries({queryKey:['bookmarks']});
 const tab=useActiveTabUrl();const page=discussionPageForTab(tab.raw,import.meta.env.WXT_DISCOVERY_URL);
 useEffect(()=>{if(query.error)setError(query.error.message);},[query.error]);
 async function revoke(all=false){setBusy(true);setError('');try{await client.request('bookmarks.revoke',{all});await cache.invalidateQueries({queryKey:['bookmarks']});}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <Screen title="Saved pages">
  <p className="text-xs text-muted">Private list for your selected wallet · synced through Discovery.</p>
  {error&&<Notice tone="danger">{error}</Notice>}
  {page&&<Card><p className="mb-2 break-all text-xs">Current page · {page}</p><SavePageButton key={data?.scope} autoOpen={autoSave} item={{url:page,title:tab.title??''}}/></Card>}
  {!data?.enabled&&<Card><p className="mb-3 text-sm">Enable sync once on this device to access this wallet’s saved pages.</p><Button onClick={()=>setConsent(true)}>Enable saved-page sync</Button></Card>}
  {data?.error&&<Notice tone="warn">{data.error} Your cached list remains available.</Notice>}
  {Boolean(data?.pending)&&<Notice tone="info">{data?.pending} change(s) waiting to sync. Keep Wika open or return when connected.</Notice>}
  {data?.enabled&&<div className="flex gap-2"><Button variant="secondary" onClick={()=>void client.request('bookmarks.get',{sync:true}).then(()=>cache.invalidateQueries({queryKey:['bookmarks']}))}>Sync now</Button>
   {items.length>0&&<Button variant="secondary" onClick={async()=>{setError('');try{await client.request('bookmarks.explore',{collectionId:filter});}catch(e){setError((e as Error).message);}}}>{selected?'Explore collection':'Explore saved ↗'}</Button>}</div>}
  {data?.enabled&&<section className="flex flex-col gap-2" aria-label="Collections"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Collections</h2><button className="min-h-11 text-sm text-brand-text" onClick={()=>setEditor({id:crypto.randomUUID(),name:''})}>+ New collection</button></div><select aria-label="Filter saved pages" className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All saved ({data.items.length})</option><option value="unfiled">Unfiled ({bookmarksInCollection(data.items,'unfiled').length})</option>{data.collections.map(c=><option key={c.id} value={c.id}>{c.name} ({bookmarksInCollection(data.items,c.id).length})</option>)}</select>{selected&&<button className="min-h-11 self-start text-sm text-brand-text" onClick={()=>setEditor(selected)}>Edit collection</button>}</section>}
  {data?.enabled&&<input type="search" aria-label="Search saved pages and collections" placeholder="Search pages or collection names" maxLength={120} value={searchText} onChange={e=>setSearchText(e.target.value)} className="min-h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"/>}
  {organizing&&<CollectionPicker item={organizing} initial={organizing.collectionIds??[]} onClose={()=>setOrganizing(null)} onChanged={changed}/>}
  {editor&&<EditCollection key={editor.id} collection={editor} existing={Boolean(data?.collections.some(c=>c.id===editor.id))} onClose={removed=>{if(removed)setFilter('all');setEditor(null);}} onChanged={changed}/>}
  {data?.enabled&&!items.length&&<p className="text-sm text-muted">{searchText?'No saved pages match your search.':'Save an article from Page or the floating toolbar to find it here.'}</p>}
  {items.map(item=><Card key={`${data?.scope}:${item.url}`} className="flex flex-col gap-2"><button className="text-left text-sm font-semibold text-brand-text" onClick={()=>void browser.tabs.create({url:item.url})}>{item.title||new URL(item.url).hostname}</button><p className="break-all text-xs text-muted">{item.url}</p>{item.description&&<p className="text-sm">{item.description}</p>}
   <div className="flex gap-2"><button className="text-sm text-brand-text" onClick={()=>{updateWorkspace({commentPage:item.url,screen:'/comments'});void navigate({to:'/comments'});}}>Comments</button><Button variant="secondary" onClick={()=>setOrganizing(item)}>✓ Saved</Button></div></Card>)}
  {data?.enabled&&<details className="text-xs"><summary>Sync access</summary><p className="my-2">Permission expires {data.expiresAt?new Date(data.expiresAt).toLocaleDateString():'after 90 days'}. Revoking access keeps your server-side saved pages.</p><Button variant="secondary" busy={busy} onClick={()=>void revoke()}>Disconnect this device</Button><Button variant="secondary" busy={busy} onClick={()=>void revoke(true)}>Revoke all devices</Button></details>}
  <Consent open={consent} onClose={()=>setConsent(false)} onApproved={async()=>{await cache.invalidateQueries({queryKey:['bookmarks']});}}/>
 </Screen>;
}
