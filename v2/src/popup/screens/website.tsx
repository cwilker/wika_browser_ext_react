import {useState} from 'react';
import {normalizeUrl} from '@/shared/url';
import {useNavigate} from '@tanstack/react-router';
import {useQuery} from '@tanstack/react-query';
import {useStatus} from '@/ui/hooks';
import {client} from '@/ui/client';
import {Button,Card,Notice,Spinner,StatRow} from '@/ui/components';
import {Screen} from '../layout';
import {UnlockForm} from './unlock';
import {Review} from './actions';
import {SavePageButton} from './bookmarks';
import {useUi} from '../store';
/** Native, wallet-owned account selection. Does not create a website account-sharing grant. */
export function WebsiteRequest(){
 const {data:status}=useStatus();
 const query=useQuery({queryKey:['website-native-request',status?.state],queryFn:()=>client.request('website.current',{}),enabled:status?.state==='unlocked',retry:false});
 const [chosen,setChosen]=useState<string>(),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const navigate=useNavigate(),updateWorkspace=useUi(s=>s.updateWorkspace),workspace=useUi(s=>s.workspace);
 if(!status)return <Spinner/>;
 if(status.state==='locked')return <Screen title="Unlock to review website request" back={false}><UnlockForm/></Screen>;
 if(status.state==='none'||!status.accounts.length)return <Screen title="Website request"><p>Set up an account in Wika Wallet, then return to this request.</p><Button onClick={()=>void navigate({to:status.state==='none'?'/welcome':'/start'})}>Set up wallet</Button></Screen>;
 if(query.error)return <Screen title="Website request"><Notice tone="danger">{query.error.message}</Notice></Screen>;
 if(query.isPending)return <Spinner/>;
 const data=query.data;
 if(!data)return <Screen title="Website request">No request is waiting from this tab.</Screen>;
 if(!data.intent)return <Screen title="Website request"><p>{data.operation.state==='completed'?'Opened in Wika Wallet.':data.operation.state}</p><Button onClick={()=>void navigate({to:'/activity'})}>Open Activity</Button></Screen>;
 const {intent,operation,origin}=data;const action='url' in intent.action?{...intent.action,url:normalizeUrl(intent.action.url)!}:intent.action;
 const account=status.accounts.find(a=>a.id===(chosen??status.prefs.selectedAccount))??status.accounts[0]!;
 const select=<label className="flex flex-col gap-2 text-sm">Paying wallet<select aria-label="Paying wallet" className="min-h-11 rounded-xl border border-line bg-card px-3" value={account.id} onChange={event=>setChosen(event.target.value)}>{status.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {a.address.slice(0,6)}…{a.address.slice(-6)}</option>)}</select></label>;
 if(action.kind==='like')return <Review key={account.id} websiteOperationId={operation.id} account={account} params={{kind:'like',url:action.url,count:1,expectedGenesisHash:intent.genesisHash,personalShareToken:action.personalReferral}} title="Approve website like" rows={<><StatRow label="Requested by" value={origin}/><StatRow label="Page" value={<span className="break-all">{action.url}</span>}/>{select}</>} onBack={()=>{void client.request('website.finish',{id:operation.id,rejected:true}).then(()=>navigate({to:'/home'}));}}/>;
 async function finish(){await client.request('website.finish',{id:operation.id});}
 return <Screen title={action.kind==='savePage'?'Save page':'Open discussion'}>
  <Card><p className="text-xs text-muted">Requested by {origin}</p><p className="break-all text-sm">{'url' in action?action.url:''}</p></Card>
  {error&&<Notice tone="danger">{error}</Notice>}
  {action.kind==='savePage'&&<SavePageButton item={{url:action.url,title:action.title??'',description:action.description??''}} autoOpen onFinished={()=>{void finish().then(()=>navigate({to:'/home'})).catch(e=>setError(e.message));}}/>}
  {action.kind==='openComments'&&<><p className="text-sm text-muted">Open this page’s comments inside Wika Wallet. Any supplied text is a draft for you to review.</p><Button busy={busy} onClick={async()=>{setBusy(true);try{
   const prior=workspace?.commentDraft?.page===action.url?workspace.commentDraft:workspace?.commentDrafts?.[action.url];
   const draft=action.draft?{page:action.url,text:action.draft.text,type:action.draft.type??null,quote:action.draft.quote}:undefined;
   updateWorkspace({commentPage:action.url,...(draft?(prior&&(prior.text.trim()||prior.quote||prior.edit||prior.reply)?{incomingSelection:draft}:{commentDraft:draft,commentDrafts:{...workspace?.commentDrafts,[action.url]:draft}}):{})});
   await finish();await navigate({to:'/comments'});
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Open comments</Button></>}
  <Button variant="secondary" onClick={()=>{void client.request('website.finish',{id:operation.id,rejected:true}).then(()=>navigate({to:'/home'}));}}>Cancel</Button>
 </Screen>;
}
