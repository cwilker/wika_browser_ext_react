// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { client } from '@/ui/client';
import { baseStatus, createFakeClient } from './fake-client';
import { renderPopup } from './render';
import { useUi } from '@/popup/store';
import type { NativeDiscussion } from '@/shared/discussion';

const tab = vi.hoisted(() => ({ url: 'https://example.com/article', raw: 'https://example.com/article', referrer: null, loading: false }));
vi.mock('@/popup/tab', () => ({ useActiveTabUrl: () => tab }));
vi.mock('@/ui/client', async () => { const { createFakeClient } = await import('./fake-client'); return { client:createFakeClient(), ClientError:Error }; });
const fake = client as unknown as ReturnType<typeof createFakeClient>;
const page='https://example.com/article';
const fullUrl='https://discovery.test/?'+new URLSearchParams({page})+'#discussion';
const result: NativeDiscussion = { enabled:true,canPublish:true,page,genesisHash:'0x'+'ab'.repeat(32),fullUrl,nextCursor:null,comments:[
  {id:'1',author:baseStatus().accounts[0]!.address,parentId:null,revision:'1',publishedAt:'2026-11-23T12:00:00.000Z',status:'active',text:'A readable comment',type:'critique'},
] };
beforeEach(async () => {
  Object.assign(tab,{url:page,raw:page});
  fake.reset();useUi.getState().hydrateWorkspace(null);
  window.matchMedia ??= (() => ({matches:false,addEventListener(){},removeEventListener(){}})) as never;
  fake.push('status',baseStatus());fake.push('connection',{state:'connected',networkId:'wika-testnet',networkName:'Wika Testnet',decimals:12,symbol:'WIKA',ss58Prefix:42});
  fake.push('activity',[]);
  fake.on('discussion.get',()=>structuredClone(result));
  fake.on('discussion.quote',()=>({method:'0x00',genesisHash:result.genesisHash,specVersion:'409',fee:'10',charge:'0',recipient:baseStatus().accounts[0]!.address}));
  fake.on('discussion.submit',()=>({id:'2',revision:'2'}));
});
afterEach(()=>vi.unstubAllEnvs());
async function sign(kind:'post'|'reply'|'save'|'delete'='post') {
  const button=await screen.findByRole('button',{name:new RegExp('^Sign & '+kind)});
  await waitFor(()=>expect(button).toBeEnabled());
  await userEvent.click(button);
}

it('reads and publishes against the article when opened on its Discovery discussion',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test');
  Object.assign(tab,{raw:fullUrl,url:fullUrl.split('#')[0]});
  renderPopup('/comments');
  await screen.findByText('A readable comment');
  expect(fake.request).toHaveBeenCalledWith('discussion.get',{page,sort:'oldest',period:'all'});
  expect(screen.getByText('Discussing the linked page')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'About the article, not Discovery');
  await sign();
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('discussion.submit',expect.objectContaining({action:expect.objectContaining({page,text:'About the article, not Discovery'})})));
});
it('reads comments inside the popup and opens a normal tab only for the explicit full-discussion button', async () => {
  renderPopup('/comments');expect(await screen.findByText('A readable comment')).toBeInTheDocument();
  const createTab=vi.spyOn(fakeBrowser.tabs,'create');const createWindow=vi.spyOn(fakeBrowser.windows,'create');
  await userEvent.click(screen.getByRole('button',{name:'Reply'}));
  expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Back to discussion'}));
  await userEvent.click(screen.getByRole('button',{name:'Open full discussion'}));
  expect(createTab).toHaveBeenCalledWith({url:fullUrl});expect(createWindow).not.toHaveBeenCalled();
});
it('keeps Explore comment intent through unlocking in the native popup',async()=>{
  fake.push('status',baseStatus({state:'locked'}));
  fake.on('vault.unlock',()=>{fake.push('status',baseStatus());return null;});
  renderPopup('/browse-comments');
  await screen.findByRole('heading',{name:'Unlock to open comments'});
  await userEvent.type(screen.getByLabelText('Password'),'unfunded exploration wallet');
  await userEvent.click(screen.getByRole('button',{name:'Unlock'}));
  await screen.findByText('A readable comment');
  expect(screen.getByRole('heading',{name:'Comments'})).toBeInTheDocument();
});
it('quotes the composer without signing, then one click signs the exact reply and type', async () => {
  renderPopup('/comments');await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Reply'}));
  await userEvent.type(screen.getByLabelText('Write a reply'),'This is a question?');
  await userEvent.selectOptions(screen.getByLabelText('Comment type (optional)'),'question');
  await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign & reply/})).toBeEnabled());
  expect(screen.getByLabelText('Write a reply')).toHaveValue('This is a question?');
  expect(screen.getByText(/Account: Main/)).toBeInTheDocument();
  expect(screen.getByText('Network: Wika Testnet')).toBeInTheDocument();
  expect(screen.getByText(/Estimated total:/)).toBeInTheDocument();
  expect(fake.request).toHaveBeenCalledWith('discussion.quote',{action:{action:'publish',accountId:'acc-1',page,parent:'1',text:'This is a question?',type:'question'}});
  expect(fake.request.mock.calls.some(([type])=>type==='discussion.submit')).toBe(false);
  await sign('reply');
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('discussion.submit',expect.objectContaining({action:{action:'publish',accountId:'acc-1',page,parent:'1',text:'This is a question?',type:'question'}})));
  expect(screen.queryByRole('heading',{name:/Review/})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Write a comment…'})).toBeInTheDocument();
});
it('preserves a draft across closing and reopening, and permits type-only edits', async () => {
  const mounted=renderPopup('/comments');await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'Keep this draft');
  mounted.unmount();
  renderPopup('/comments');
  expect(await screen.findByLabelText('Write a comment')).toHaveValue('Keep this draft');
  await userEvent.click(screen.getByRole('button',{name:'Back to discussion'}));
  await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Edit'}));
  expect(screen.getByText(/You have an unsent draft/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Discard draft'}));
  expect(screen.getByRole('button',{name:/^Sign & save/})).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Comment type (optional)'),'correction');
  await sign('save');
  expect(fake.request).toHaveBeenCalledWith('discussion.quote',{action:{action:'edit',accountId:'acc-1',page,id:'1',revision:'1',text:'A readable comment',type:'correction'}});
});
it('shows an error with retry when comments fail to load', async()=>{
  fake.on('discussion.get',()=>{throw Error('Discovery is unreachable');});
  renderPopup('/comments');expect(await screen.findByText('Discovery is unreachable')).toBeInTheDocument();
  fake.on('discussion.get',()=>structuredClone(result));
  await act(async()=>{await userEvent.click(screen.getByRole('button',{name:'Refresh comments'}));});
  expect(await screen.findByText('A readable comment')).toBeInTheDocument();
});
it('opens Discovery for connection recovery only after an explicit click, then retries in the popup',async()=>{
  vi.stubEnv('WXT_DISCOVERY_URL','https://discovery.test');
  fake.on('discussion.get',()=>{throw Object.assign(new Error('Keep Discovery open to reconnect'),{data:{reason:'discovery-unreachable'}});});
  const createTab=vi.spyOn(fakeBrowser.tabs,'create');
  const createWindow=vi.spyOn(fakeBrowser.windows,'create');
  renderPopup('/comments');
  await screen.findByText('Keep Discovery open to reconnect');
  expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button',{name:'Open Discovery to reconnect'}));
  expect(createTab).toHaveBeenCalledWith({url:fullUrl});expect(createWindow).not.toHaveBeenCalled();
  fake.on('discussion.get',()=>structuredClone(result));
  await userEvent.click(screen.getByRole('button',{name:'Retry loading comments'}));
  await screen.findByText('A readable comment');
});

it('does not let a closed submitting view clear a newer draft', async()=>{
  let finalize!: (value: {id:string})=>void;
  fake.on('discussion.submit',()=>new Promise(resolve=>{finalize=resolve;}));
  const mounted=renderPopup('/comments');await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'First draft');
  await sign();
  await waitFor(()=>expect(finalize).toBeTypeOf('function'));
  mounted.unmount();
  useUi.getState().updateWorkspace({commentDraft:{page,text:'A newer draft',type:null}});
  await act(async()=>{finalize({id:'2'});await Promise.resolve();});
  expect(useUi.getState().workspace?.commentDraft?.text).toBe('A newer draft');
});

it('shows edit confirmation after an earlier published comment was indexed',async()=>{
  let published=false;
  fake.on('discussion.get',()=>({...structuredClone(result),comments:[...result.comments,...(published?[{...result.comments[0]!,id:'2',text:'A newly published comment'}]:[])]}));
  fake.on('discussion.submit',(request)=>{
    const {action} = request as {action:{action:string}};
    if(action.action==='publish'){published=true;return{id:'2'};}
    return{id:'1',revision:'2'};
  });
  renderPopup('/comments');await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'A newly published comment');
  await sign();
  await screen.findByText('Comment published.');
  await userEvent.click(screen.getAllByRole('button',{name:'Edit'})[0]!);
  await userEvent.selectOptions(screen.getByLabelText('Comment type (optional)'),'correction');
  await sign('save');
  expect(await screen.findByText('Comment updated.')).toBeInTheDocument();
});

it('keeps a draft when a different reply would replace it and allows returning without signing', async () => {
  renderPopup('/comments'); await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button', { name: 'Write a comment…' }));
  await userEvent.type(screen.getByLabelText('Write a comment'), 'Do not overwrite my source');
  await userEvent.click(screen.getByRole('button', { name: 'Back to discussion' }));
  await userEvent.click(screen.getByRole('button', { name: 'Reply' }));
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByLabelText('Write a comment')).toHaveValue('Do not overwrite my source');
  await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign & post/})).toBeEnabled());
  expect(screen.queryByRole('heading',{name:/Review/})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Back to discussion'}));
  expect(useUi.getState().workspace?.commentDraft?.text).toBe('Do not overwrite my source');
  expect(fake.request.mock.calls.some(([type]) => type === 'discussion.submit')).toBe(false);
});

it('resumes a selected quote through unlocking, pins the source and binds its separate read-only preview to the composer price',async()=>{
  const {captureQuote}=await import('@/shared/comment-quote');
  const {setSessionValue}=await import('@/background/storage');
  const quote=await captureQuote('An original quoted claim. More context.',page);
  const status=baseStatus(),scope=JSON.stringify([status.accounts[0]!.id,status.prefs.networkId]);
  await setSessionValue('selectionComments',[{id:'selected',page,quote,scope,expiresAt:Date.now()+60000}]);
  Object.assign(tab,{raw:'https://another.example/after-navigation',url:'https://another.example/after-navigation'});
  fake.push('status',baseStatus({state:'locked'}));
  fake.on('vault.unlock',()=>{fake.push('status',status);return null;});
  renderPopup('/browse-comments');
  await screen.findByLabelText('Password');await userEvent.type(screen.getByLabelText('Password'),'quoted draft password');
  await userEvent.click(screen.getByRole('button',{name:'Unlock'}));
  await screen.findByLabelText('Write a comment');
  expect(screen.getByLabelText('Quoted passage')).toHaveTextContent('An original quoted claim. More context.');
  expect(screen.getByRole('button',{name:'Expand quote'})).toHaveAttribute('aria-expanded','false');
  await userEvent.click(screen.getByRole('button',{name:'Expand quote'}));
  expect(screen.getByRole('button',{name:'Collapse quote'})).toHaveAttribute('aria-expanded','true');
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  await userEvent.type(screen.getByLabelText('Write a comment'),'My response.');
  await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign & post/})).toBeEnabled());
  expect(screen.getByLabelText('Quoted passage')).toHaveTextContent(quote.prefix);
  expect(fake.request).toHaveBeenCalledWith('discussion.quote',{action:expect.objectContaining({page,text:'My response.',quote})});
});

it('changes discussion ranking and period without signing, opening windows, or losing a draft', async () => {
  renderPopup('/comments'); await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'Draft survives ranking');
  await userEvent.click(screen.getByRole('button',{name:'Back to discussion'}));
  const createTab=vi.spyOn(fakeBrowser.tabs,'create'); const createWindow=vi.spyOn(fakeBrowser.windows,'create');
  await userEvent.selectOptions(screen.getByLabelText('Thread order'),'active');
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('discussion.get',{page,sort:'active',period:'all'}));
  await userEvent.selectOptions(screen.getByLabelText('Thread order'),'discussed');
  await userEvent.selectOptions(await screen.findByLabelText('Discussion period'),'week');
  await waitFor(()=>expect(fake.request).toHaveBeenCalledWith('discussion.get',{page,sort:'discussed',period:'week'}));
  await userEvent.click(screen.getByRole('button',{name:'Continue your draft…'}));
  expect(await screen.findByLabelText('Write a comment')).toHaveValue('Draft survives ranking');
  expect(fake.request.mock.calls.some(([type])=>type==='discussion.submit')).toBe(false);
  expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
});

it('shows a signed comment immediately, reconciles one receipt, and rolls back a failed edit',async()=>{
  let finish!: (value:unknown)=>void;
  fake.on('discussion.submit',()=>new Promise(resolve=>{finish=resolve;}));
  renderPopup('/comments');await screen.findByText('A readable comment');
  await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
  await userEvent.type(screen.getByLabelText('Write a comment'),'Visible before confirmation');
  await sign();
  expect(await screen.findByText('Visible before confirmation')).toBeInTheDocument();
  expect(screen.getByText('Pending')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Review comment'})).not.toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText('Thread order'),'newest');
  const optimistic={id:'operation',author:baseStatus().accounts[0]!.address,network:result.genesisHash,page,kind:'publish',status:'pending',createdAt:Date.now(),text:'Visible before confirmation',parentId:null};
  const entry={id:'operation',accountId:'acc-1',address:optimistic.author,networkId:'wika-testnet',endpoint:'wss://test',params:{kind:'comment',action:'publish',page},status:'pending',createdAt:optimistic.createdAt,updatedAt:optimistic.createdAt,optimistic};
  await act(async()=>{fake.push('activity',[entry]);});
  expect(screen.getAllByText('Visible before confirmation')).toHaveLength(1);
  await act(async()=>{fake.push('activity',[{...entry,status:'finalized',optimistic:{...optimistic,status:'finalized',commentId:'2'}}]);finish({id:'2'});});
  expect(await screen.findByText('Confirmed')).toBeInTheDocument();
  expect(screen.getAllByText('Visible before confirmation')).toHaveLength(1);
  expect(screen.getByRole('button',{name:'Write a comment…'})).toBeEnabled();
  // A failed edit is removed from the projection, restoring the indexed text.
  await act(async()=>{fake.push('activity',[{...entry,id:'edit',params:{kind:'comment',action:'edit',page,commentId:'1'},status:'pending',optimistic:{...optimistic,id:'edit',kind:'edit',commentId:'1',revision:'2',text:'Temporary edit'}}]);});
  expect(await screen.findByText('Temporary edit')).toBeInTheDocument();
  expect(screen.queryByText('A readable comment')).not.toBeInTheDocument();
  await act(async()=>{fake.push('activity',[{...entry,id:'edit',status:'failed',optimistic:{...optimistic,id:'edit',kind:'edit',commentId:'1',revision:'2',status:'failed',error:'StaleRevision'}}]);});
  expect(await screen.findByText('A readable comment')).toBeInTheDocument();
  expect(screen.queryByText('Temporary edit')).not.toBeInTheDocument();
  expect(screen.getByText('Failed')).toBeInTheDocument();
});

it('invalidates an old price as soon as the text changes and ignores a late old quote',async()=>{
 let oldPrice!:(value:unknown)=>void,newPrice!:(value:unknown)=>void;
 const quote={method:'0x01',genesisHash:result.genesisHash,specVersion:'409',fee:'1000000000000',charge:'0',recipient:null};
 fake.on('discussion.quote',request=>new Promise(resolve=>{
  const text=(request as {action:{text:string}}).action.text;
  if(text==='Original draft')oldPrice=resolve; else newPrice=resolve;
 }));
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
 await userEvent.type(screen.getByLabelText('Write a comment'),'Original draft');
 await waitFor(()=>expect(oldPrice).toBeTypeOf('function'));
 await userEvent.type(screen.getByLabelText('Write a comment'),' amended');
 expect(screen.getByRole('button',{name:/^Sign & post/})).toBeDisabled();
 await act(async()=>oldPrice(quote));
 expect(screen.getByRole('button',{name:/^Sign & post/})).toBeDisabled();
 await waitFor(()=>expect(newPrice).toBeTypeOf('function'));
 await act(async()=>newPrice({...quote,method:'0x02',fee:'2000000000000'}));
 await sign();
 expect(fake.request).toHaveBeenCalledWith('discussion.submit',expect.objectContaining({action:expect.objectContaining({text:'Original draft amended'}),quote:expect.objectContaining({method:'0x02',fee:'2000000000000'})}));
});

it('shows an increased price and preserves the draft, requiring a second explicit click',async()=>{
 let fee='1000000000000',attempts=0;
 fake.on('discussion.quote',()=>({method:'0x01',genesisHash:result.genesisHash,specVersion:'409',fee,charge:'0',recipient:null}));
 fake.on('discussion.submit',()=>{
  attempts++;
  if(attempts===1){fee='2000000000000';throw Object.assign(Error('Price changed. Check the updated price and sign again.'),{code:'INVALID',data:{reason:'comment-quote-changed'}});}
  return{id:'2'};
 });
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
 await userEvent.type(screen.getByLabelText('Write a comment'),'Keep my draft after a price change');
 await sign();
 expect(await screen.findByLabelText('Write a comment')).toHaveValue('Keep my draft after a price change');
 await waitFor(()=>expect(screen.getByRole('button',{name:'Sign & post · 2 WIKA'})).toBeEnabled());
 expect(screen.getByText('Price changed. Check the updated price and sign again.')).toBeInTheDocument();
 expect(attempts).toBe(1);
 await sign();
 await waitFor(()=>expect(attempts).toBe(2));
});

it('a rapid double submit signs once, and a new draft created during confirmation survives',async()=>{
 let finish!:(value:unknown)=>void;
 fake.on('discussion.submit',()=>new Promise(resolve=>{finish=resolve;}));
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
 await userEvent.type(screen.getByLabelText('Write a comment'),'Only send once');
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign & post/})).toBeEnabled());
 const form=screen.getByLabelText('Write a comment').closest('form')!;
 act(()=>{fireEvent.submit(form);fireEvent.submit(form);});
 await waitFor(()=>expect(finish).toBeTypeOf('function'));
 expect(fake.request.mock.calls.filter(([name])=>name==='discussion.submit')).toHaveLength(1);
 act(()=>useUi.getState().updateWorkspace({commentDraft:{page,text:'A newer unsent draft',type:null}}));
 await act(async()=>finish({id:'2'}));
 expect(useUi.getState().workspace?.commentDraft?.text).toBe('A newer unsent draft');
});

it('keeps a draft and disables signing when price lookup fails, with explicit retry',async()=>{
 fake.on('discussion.quote',()=>{throw Error('Price is unavailable');});
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
 await userEvent.type(screen.getByLabelText('Write a comment'),'Do not sign an unknown price');
 await screen.findByText('Price is unavailable');
 expect(screen.getByRole('button',{name:/^Sign & post/})).toBeDisabled();
 expect(screen.getByLabelText('Write a comment')).toHaveValue('Do not sign an unknown price');
 expect(fake.request.mock.calls.some(([name])=>name==='discussion.submit')).toBe(false);
 fake.on('discussion.quote',()=>({method:'0x00',genesisHash:result.genesisHash,specVersion:'409',fee:'10',charge:'0',recipient:null}));
 await userEvent.click(screen.getByRole('button',{name:'Retry price'}));
 await sign();
});

it('requires explicit deletion consent beside the fee, without a separate review screen',async()=>{
 fake.on('discussion.submit',()=>({id:'1'}));
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Delete'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign & delete/})).toBeEnabled());
 expect(fake.request.mock.calls.some(([name])=>name==='discussion.submit')).toBe(false);
 await sign('delete');
 expect(await screen.findByText('Comment deleted by author.')).toBeInTheDocument();
 expect(fake.request).toHaveBeenCalledWith('discussion.submit',expect.objectContaining({action:{action:'delete',accountId:'acc-1',page,id:'1',revision:'1'}}));
});

it('an uncertain result remains orange and cannot be signed again from a reopened composer',async()=>{
 let fail!:(error:Error)=>void;
 fake.on('discussion.submit',()=>new Promise((_,reject)=>{fail=reject;}));
 renderPopup('/comments');await screen.findByText('A readable comment');
 await userEvent.click(screen.getByRole('button',{name:'Write a comment…'}));
 await userEvent.type(screen.getByLabelText('Write a comment'),'Confirmation may arrive later');
 await sign();
 const optimistic={id:'unknown-comment',author:baseStatus().accounts[0]!.address,network:result.genesisHash,page,kind:'publish',status:'unknown',createdAt:Date.now(),text:'Confirmation may arrive later',parentId:null};
 await act(async()=>{
  fake.push('activity',[{id:optimistic.id,accountId:'acc-1',address:optimistic.author,networkId:'wika-testnet',params:{kind:'comment',action:'publish',page},status:'unknown',createdAt:optimistic.createdAt,optimistic}]);
  fail(Object.assign(Error('Confirmation is delayed. Check Activity.'),{data:{reason:'comment-outcome-unknown'}}));
 });
 expect(await screen.findByText('Pending · checking confirmation')).toBeInTheDocument();
 expect(screen.queryByLabelText('Write a comment')).not.toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Continue your draft…'})).toBeDisabled();
 expect(useUi.getState().workspace?.commentDraft?.text).toBe('Confirmation may arrive later');
 expect(fake.request.mock.calls.filter(([name])=>name==='discussion.submit')).toHaveLength(1);
});
