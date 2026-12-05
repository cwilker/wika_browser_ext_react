import {actionColor,actionLabel} from '@wika/shared/optimistic';
import { useEffect, useRef, useState } from 'react';
import { formatAmount } from '@/shared/units';
import { STUMBLE_MESSAGE, type StumbleAction, type StumbleResponse, type StumbleState, type StumbleOffset } from '@/shared/stumble';
import { useExploreDrag } from './useExploreDrag';
import { browser } from 'wxt/browser';
import {DiscoverySettings} from './DiscoverySettings';
import type {FeedPreferences} from '@/shared/feed-preferences';

type Reply = {ok:true;data:StumbleResponse}|{ok:false;error:{message:string}};
export async function stumbleRequest(action:StumbleAction,price?:string,scope?:string,offset?:StumbleOffset,preferences?:FeedPreferences):Promise<StumbleResponse> {
  const reply=await browser.runtime.sendMessage({kind:STUMBLE_MESSAGE,action,...(price?{price}:{}),...(scope?{scope}:{}),...(offset?{offset}:{}),...(preferences?{preferences}:{})}) as Reply|undefined;
  if(!reply?.ok)throw new Error(reply&&!reply.ok?reply.error.message:'Reload this page after updating Wika Wallet.');
  return reply.data;
}
function Icon({path}:{path:string}) {return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={path}/></svg>;}
function Mark(){return <span className="mark"><Icon path="M7.5 10.5V20m0-9.5 3.3-7c1.7 0 3 1.6 2.6 3.3l-.6 2.7h5c1.4 0 2.4 1.2 2.2 2.6l-1.2 6.4a2 2 0 0 1-2 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-6.5A1.5 1.5 0 0 1 5 10.5Z"/></span>;}
const THUMB='M7.5 10.5V20m0-9.5 3.3-7c1.7 0 3 1.6 2.6 3.3l-.6 2.7h5c1.4 0 2.4 1.2 2.2 2.6l-1.2 6.4a2 2 0 0 1-2 1.5H5a1.5 1.5 0 0 1-1.5-1.5v-6.5A1.5 1.5 0 0 1 5 10.5Z';

export function StumbleBar({initial,onStop,host}:{initial:StumbleState;onStop:()=>void;host:HTMLElement}) {
  const drag=useExploreDrag(host,initial.offset,offset=>{void stumbleRequest('move',undefined,undefined,offset).catch(()=>{});});
  const [state,setState]=useState(initial);
  const [busy,setBusy]=useState(false);
  const [pageLoading,setPageLoading]=useState(document.readyState!=='complete');
  useEffect(()=>{
    const update=()=>setPageLoading(document.readyState!=='complete');
    document.addEventListener('readystatechange',update);
    window.addEventListener('pageshow',update);
    update();
    return()=>{document.removeEventListener('readystatechange',update);window.removeEventListener('pageshow',update);};
  },[]);
  const [message,setMessage]=useState('');
  const [settings,setSettings]=useState<FeedPreferences|null>(null);
  const live=useRef(true);
  const scope=useRef(initial.scope);
  const busyRef=useRef(false);
  const likeFeedback=useRef(false);
  const refreshing=useRef(false);
  const refresh=async()=>{
    if(refreshing.current)return;
    refreshing.current=true;
    try {
      const result=await stumbleRequest('get');
      if(!live.current)return;
      if(!result.state){onStop();return;}
      if(scope.current!==result.state.scope){scope.current=result.state.scope;likeFeedback.current=false;setMessage('');}
      if(likeFeedback.current) {
        if(result.state.actionStatus === 'failed'){likeFeedback.current=false;setMessage('Like failed. Your like was rolled back. Check Wallet Activity.');}
        else if(result.state.liked && !result.state.pending){likeFeedback.current=false;setMessage('Like confirmed.');}
        else if(result.state.pending)setMessage(result.state.unknown?'Check Wallet Activity for this like.':'Like pending confirmation…');
      }
      setState(result.state);
    }catch(error){if(live.current)setMessage((error as Error).message);}
    finally{refreshing.current=false;}
  };
  useEffect(()=>{
    live.current=true;
    const tick=()=>{if(document.visibilityState==='visible'&&!busyRef.current)void refresh();};
    tick();
    const timer=window.setInterval(tick,750);
    window.addEventListener('focus',tick);
    return()=>{live.current=false;clearInterval(timer);window.removeEventListener('focus',tick);};
    // The content entrypoint owns one bar per document; requests always re-read tab context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  useEffect(()=>{
    if(message!=='Like confirmed.')return;
    const timer=window.setTimeout(()=>setMessage(''),3000);
    return()=>window.clearTimeout(timer);
  },[message]);
  async function action(event:React.MouseEvent,op:StumbleAction) {
    // Page scripts cannot cause a payment by dispatching a synthetic click.
    if(!event.nativeEvent.isTrusted||busyRef.current)return;
    if(op==='like') {
      if(state.initializing)return;
      const root=event.currentTarget.getRootNode();
      if(!(root instanceof ShadowRoot)||root.host.parentNode!==document.documentElement||!root.host.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
    }
    busyRef.current=true;setBusy(true);setMessage('');
    if(op==='like')likeFeedback.current=true;
    try {
      const result=await stumbleRequest(op,op==='like'?state.price:undefined,op==='like'?state.scope:undefined);
      if(!live.current)return;
      if(result.state===null){onStop();return;}
      if(result.state)setState(result.state);
      if(op==='settings'&&result.preferences)setSettings(result.preferences);
      if(result.message)setMessage(result.message);
      if(op==='like')await refresh();
    }catch(error){if(live.current)setMessage((error as Error).message);}
    finally{busyRef.current=false;if(live.current)setBusy(false);}
  }
  async function saveSettings(preferences:FeedPreferences):Promise<string|null> {
    try {
      const result=await stumbleRequest('saveSettings',undefined,undefined,undefined,preferences);
      if(!live.current)return null;
      if(result.state)setState(result.state);
      setSettings(null);setMessage(result.message??'Preferences saved. Next will use your new selection.');
      return null;
    }catch(error){return (error as Error).message;}
  }
  const cost=state.price&&state.decimals!==undefined&&state.symbol?formatAmount(BigInt(state.price),state.decimals,state.symbol,state.decimals):null;
  const likeLabel=state.initializing?'Checking…':state.liked?'✓ Liked':state.unknown?'Check Activity':state.pending?'Pending':state.review?'Review like':cost?`Like · ${cost}`:'Like';
  if(state.collapsed)return <button className="collapsed" aria-label="Expand Wika toolbar" data-wika-stumble-action="expand" onClick={event=>void action(event,'expand')}><Mark/></button>;
  return <div className="shell">
    {settings&&<DiscoverySettings initial={settings} onSave={saveSettings} onClose={()=>setSettings(null)}/>}
    {message&&<div className="toast" role="status">{message}</div>}
    <nav className="bar" aria-label={state.queued===false?"Wika browsing toolbar":"Wika Explore"}>
      <button className="drag" aria-label="Move Wika toolbar" title="Drag to move. Arrow keys move; Home resets." data-wika-stumble-action="move" {...drag}><Icon path="M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01"/></button>
      <button className="brand" title={state.queued===false?'Open Wika Wallet':state.awayFromArticle?'Back to article':`${state.sourceLabel??'Back to Discovery'} · page ${state.position} of ${state.total}`} aria-label={state.queued===false?'Open Wika Wallet':state.awayFromArticle?'Back to article':state.sourceLabel??'Back to Discovery'} data-wika-stumble-action={state.queued===false?'wallet':state.awayFromArticle?'article':'discovery'} disabled={busy} onClick={event=>void action(event,state.queued===false?'wallet':state.awayFromArticle?'article':'discovery')}><Icon path={state.awayFromArticle?'M9 5 2 12l7 7M2 12h12a7 7 0 0 1 7 7':'M3 3h6v6H3Zm12 0h6v6h-6ZM3 15h6v6H3Zm12 0h6v6h-6Z'}/>{pageLoading&&<span className="page-loading" role="status" aria-label="Loading page" title="Loading page"/>}</button>
      {state.queued!==false&&<><button className="previous icon" aria-label="Previous page" title="Return to the previous Explore page" data-wika-stumble-action="previous" disabled={busy||state.position<=1} onClick={event=>void action(event,'previous')}><Icon path="m15 5-7 7 7 7"/></button>
      <button className="next" title={state.hasMore?'Visit another page':'End of this selection'} data-wika-stumble-action="next" disabled={busy} onClick={event=>void action(event,'next')}>Next <Icon path="m9 5 7 7-7 7"/></button></>}
      <button className={`like ${state.liked?'liked':''} ${state.pending?'pending':''}`} title={!state.supported?'This address is not supported by Wika':state.liked?'Your like is finalized':cost?`${cost} plus network fee. Uses your Discovery automatic-like settings; otherwise opens wallet review.`:'Review the cost in Wika Wallet before approving.'} data-wika-stumble-action="like" disabled={busy||state.initializing||!state.supported||state.liked||state.pending} onClick={event=>void action(event,'like')}><Icon path={THUMB}/><span>{likeLabel}</span>{state.actionStatus&&<span role="status" aria-label={actionLabel(state.actionStatus)} title={actionLabel(state.actionStatus)} style={{color:actionColor(state.actionStatus),width:8,height:8,minWidth:8,borderRadius:'50%',backgroundColor:'currentColor'}}/>}</button>
      <button className="comments" aria-label="Open comments in Wika Wallet" title="Open comments in Wika Wallet" data-wika-stumble-action="comments" disabled={busy||!state.supported} onClick={event=>void action(event,'comments')}><Icon path="M21 11a8 8 0 0 1-8 8H5l-4 3V11a10 10 0 0 1 20 0Z"/><span>Comments</span></button>
      <button className="icon" aria-label={state.saved?'Organize saved page':'Save page'} title={state.saved?'Saved · organize collections':'Save to collection'} aria-pressed={Boolean(state.saved)} data-wika-stumble-action="save" disabled={busy||!state.supported} onClick={event=>void action(event,'save')}><Icon path={state.saved?'M6 3h12v18l-6-4-6 4V3Zm3 7 2 2 4-4':'M6 3h12v18l-6-4-6 4V3Z'}/></button>
      {state.configurable!==false&&<button className="icon" aria-label="Discovery settings" title="Discovery settings" data-wika-stumble-action="settings" disabled={busy} onClick={event=>void action(event,'settings')}><Icon path="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-2-6h4l.6 2.4 2 1.2 2.4-.7 2 3.4-1.8 1.7v2.4l1.8 1.7-2 3.4-2.4-.7-2 1.2L14 22h-4l-.6-2.4-2-1.2-2.4.7-2-3.4L4.8 14v-2.4L3 9.9l2-3.4 2.4.7 2-1.2L10 2Z"/></button>}
      <button className="icon" aria-label="Minimize Wika toolbar" title="Minimize" data-wika-stumble-action="collapse" disabled={busy} onClick={event=>void action(event,'collapse')}><Icon path="m5 9 7 7 7-7"/></button>
      <button className="icon" aria-label="Close Wika toolbar" title="Close toolbar for this tab" data-wika-stumble-action="stop" disabled={busy} onClick={event=>void action(event,'stop')}><Icon path="m6 6 12 12M6 18 18 6"/></button>
    </nav>
  </div>;
}
