import React, {useEffect, useRef, useState} from 'react';
import {PAGE_TOPICS} from '../shared/page-tags';
import {DEFAULT_PREFERENCES,type FeedPreferences} from '../shared/feed-preferences';

import './discovery-settings.css';

export function DiscoverySettings({initial,onSave,onClose}:{initial:FeedPreferences;onSave:(value:FeedPreferences)=>string|null|Promise<string|null>;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [draft,setDraft]=useState(()=>structuredClone(initial));
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    const root=dialog.current!.getRootNode() as Document|ShadowRoot;
    const before=root.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    dialog.current!.showModal();
    const element=dialog.current!;
    const trap=(event:KeyboardEvent)=>{
      if(event.key!=='Tab')return;
      const controls=[...element.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]')]
        .filter(control=>!control.hasAttribute('disabled')&&control.tabIndex>=0&&control.getClientRects().length);
      const first=controls[0],last=controls.at(-1);
      if(event.shiftKey&&root.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&root.activeElement===last){event.preventDefault();first?.focus();}
    };
    element.addEventListener('keydown',trap);
    return ()=>{mounted.current=false;element.removeEventListener('keydown',trap);document.body.style.overflow=overflow;before?.focus();};
  },[]);
  async function save(event:React.FormEvent){
    event.preventDefault();
    if(!draft.topics.length){setError('Choose at least one topic.');return;}
    if(saving)return;
    setSaving(true);setError('');
    try {const result=await onSave(draft);if(mounted.current&&result)setError(result);}
    catch(error){if(mounted.current)setError((error as Error).message);}
    finally {if(mounted.current)setSaving(false);}
  }
  return <dialog ref={dialog} className="settings-drawer" aria-labelledby="settings-title" onCancel={event=>{event.preventDefault();if(!saving)onClose();}} onClick={event=>{if(!saving&&event.target===dialog.current){const box=dialog.current!.getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)onClose();}}}>
    <form onSubmit={save}>
      <div className="settings-heading"><div><p className="settings-eyebrow">MAKE YOURSELF AT HOME</p><h2 id="settings-title">Your Discovery</h2></div><button type="button" className="settings-close" aria-label="Close settings" disabled={saving} onClick={onClose}>×</button></div>
      <p className="settings-intro">More of what makes you curious. Choose what appears in your feed and in Explore.</p>
      <div className="settings-body">
      <fieldset className="settings-topics"><legend>Your interests</legend><p>Choose any combination. A page only needs to match one.</p>
        <button type="button" className="settings-text-button" onClick={()=>setDraft({...draft,topics:[1,2,3,4,5,6]})}>Select all topics</button>
        <div className="settings-topic-grid">{Object.entries(PAGE_TOPICS).map(([id,label])=><label key={id} className="settings-topic"><input type="checkbox" checked={draft.topics.includes(Number(id))} onChange={event=>{setError('');setDraft({...draft,topics:event.target.checked?[...draft.topics,Number(id)].sort():draft.topics.filter(topic=>topic!==Number(id))});}}/><span>{label}</span></label>)}</div>
      </fieldset>
      <label className="settings-uncategorized"><input type="checkbox" checked={draft.includeUncategorized} onChange={event=>setDraft({...draft,includeUncategorized:event.target.checked})}/><span>Include uncategorized pages<small>Leave room for discoveries that haven’t been categorized yet.</small></span></label>
      <fieldset className="settings-content"><legend>Content labels</legend><label htmlFor="settings-content">Adult content</label><select id="settings-content" value={draft.content} onChange={event=>setDraft({...draft,content:event.target.value as FeedPreferences['content']})}><option value="all">Show all content labels</option><option value="hide-adult">Hide pages labelled 18+</option><option value="adult-only">Only pages labelled 18+</option></select><p>Labels are declared by page owners. Unlabelled pages may still contain adult content.</p></fieldset>
      <p className="settings-note">Saved in this browser. No wallet connection needed. Interests use owner tags or Daily discovery categories; they don’t verify a page’s accuracy.</p>
      {error&&<p role="alert" className="settings-error">{error}</p>}
      </div>
      <div className="settings-footer"><button type="button" className="settings-text-button" onClick={()=>{setDraft(structuredClone(DEFAULT_PREFERENCES));setError('');}}>Reset choices</button><button type="submit" className="vote" disabled={saving}>{saving?'Saving…':'Save preferences'}</button></div>
    </form>
  </dialog>;
}
