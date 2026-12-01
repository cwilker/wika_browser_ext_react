import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { TypeRegistry } from '@polkadot/types';
import { blake2AsHex, signatureVerify } from '@polkadot/util-crypto';
import { stringToHex, stringToU8a, u8aWrapBytes } from '@polkadot/util';
import { encodeCommentContent } from '@/shared/comment-content';
import type { CommentQuote } from '@/shared/discussion';
import { createWalletWithAccount, loadBackground } from './helpers';

const origin = 'https://discovery.test';
const page = 'https://example.com/article?view=full';
const genesis = '0x' + 'ab'.repeat(32);
beforeEach(() => { vi.stubEnv('WXT_DISCOVERY_URL', origin); });

async function setup() {
  const bg = await loadBackground();
  const { account } = await createWalletWithAccount(bg);
  const registry = new TypeRegistry();
  registry.register({ TestComment: { page: 'Bytes', author: 'AccountId32', parent: 'Option<u64>', revision: 'u32', deleted: 'bool' } });
  const body = encodeCommentContent('A verified comment', 'critique');
  const hash = blake2AsHex(stringToU8a(body),256);
  const state = { page: stringToHex(page), author: account.address, parent: null, revision: 1, deleted: false };
  const row = { id: '1', author: account.address, parentId: null, revision: '1', publishedAt: '2026-11-23T12:00:00.000Z', status: 'active', text: 'A verified comment', type: 'critique' };
  let method = 'Published';
  let fee = '10';
  const send = vi.fn(async (callback: (value: unknown) => void) => {
    queueMicrotask(() => callback({ status: { isFinalized: true, asFinalized: { toHex: () => genesis } }, events: [
      { event: { section: 'comments', method, data: ['2', '2'] } },
    ] })); return () => {};
  });
  const sign = vi.fn(async () => {});
  const makeTx = (name: string, args: unknown[]) => ({ method: { toHex: () => stringToHex(name + JSON.stringify(args)) },
    paymentInfo: async () => ({ partialFee: { toString: () => fee } }), hash: { toHex: () => genesis }, signAsync: sign, send });
  const query = {
    comments: async () => registry.createType('Option<TestComment>', state),
    revisions: async () => registry.createType('Option<H256>', hash),
    publishingTerms: async () => registry.createType('Option<(u128,AccountId32)>', [3,account.address]),
  };
  const view = { query: { comments: query }, queryMulti: async (requests: [() => Promise<unknown>, unknown][]) => Promise.all(requests.map(([fn]) => fn())) };
  const api = { genesisHash: { toHex: () => genesis }, runtimeVersion: { specVersion: { toString: () => '409' } }, registry,
    rpc: { chain: { getFinalizedHead: async () => genesis } }, at: async () => view,
    tx: { comments: { publish: (...args: unknown[]) => makeTx('publish',args), edit: (...args: unknown[]) => { method='Edited'; return makeTx('edit',args); }, delete: (...args: unknown[]) => { method='Deleted';return makeTx('delete',args); } } } };
  const { chain } = await import('@/background/chain');
  chain.info = { ...chain.info, state: 'connected', networkId: (await bg.storage.getPrefs()).networkId };
  vi.spyOn(chain,'use').mockResolvedValue(undefined);
  vi.spyOn(chain,'ready').mockResolvedValue(api as never);
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/wika-config') return Response.json({ genesisHash: genesis });
    if (path === '/api/discussion') return Response.json({ enabled: true, canPublish: true, comments: [row], nextCursor: null });
    if (path === '/api/comment-body') {
      const bytes = String(init!.body);
      const headers = new Headers(init!.headers);
      const hash = blake2AsHex(stringToU8a(bytes),256);
      const message = ['Wika Discovery comment upload v1','Authorize staging this comment text. This does not submit a transaction.',origin,genesis,hash,headers.get('X-Wika-Expires')].join('\n');
      expect(signatureVerify(u8aWrapBytes(stringToU8a(message)),headers.get('X-Wika-Signature')!,account.address).isValid).toBe(true);
      expect(headers.get('X-Wika-Native-Upload')).toBe('1');
      return Response.json({ hash },{status:201});
    }
    throw Error('Unexpected request');
  });
  vi.stubGlobal('fetch',fetch);
  const action = { action:'publish', accountId:account.id, page, parent:null, text:'Native comment', type:'question' } as const;
  return { bg, account, state, row, fetch, query, send, sign, action, chain, setFee:(value:string)=>{fee=value;} };
}

describe('native comments', () => {
  it('preserves the original quote on response edits and rejects a rewritten quote',async()=>{
    const {bg,row,query,action}=await setup();
    const {captureQuote}=await import('@/shared/comment-quote');
    const quote=await captureQuote('The original quoted passage.',page);
    Object.assign(row,{quote});
    query.revisions=async()=>new TypeRegistry().createType('Option<H256>',blake2AsHex(stringToU8a(encodeCommentContent(row.text,'critique',quote)),256));
    const edit={...action,action:'edit' as const,id:'1',revision:'1',text:'A revised response.',quote};
    const review=await bg.call<CommentQuote>('discussion.quote',{action:edit});
    expect(await bg.call('discussion.submit',{action:edit,quote:review})).toMatchObject({id:'2'});
    await expect(bg.call('discussion.quote',{action:{...edit,quote:{...quote,prefix:'Invented replacement words'}}})).rejects.toMatchObject({code:'INVALID'});
  });

  it('commits a separate source quote and hides a quote changed without a new commitment', async()=>{
    const {bg,row,query,action}=await setup();
    const {captureQuote}=await import('@/shared/comment-quote');
    const quote=await captureQuote('The quoted source passage.',page);
    Object.assign(row,{quote});
    query.revisions=async()=>new TypeRegistry().createType('Option<H256>',blake2AsHex(stringToU8a(encodeCommentContent(row.text,'critique',quote)),256));
    expect(await bg.call('discussion.get',{page})).toMatchObject({comments:[{quote}]});
    Object.assign(row,{quote:{...quote,prefix:'Tampered words'}});
    expect(await bg.call('discussion.get',{page})).toMatchObject({comments:[{status:'unavailable',quote:undefined}]});
    const input={...action,quote};
    const review=await bg.call<CommentQuote>('discussion.quote',{action:input});
    expect(await bg.call('discussion.submit',{action:input,quote:review})).toMatchObject({id:'2'});
  });

  it('reads and publishes with no Discovery tabs using native authenticated uploads', async () => {
    const {bg,action,fetch}=await setup();
    const tabs=vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([] as never);
    const relay=vi.spyOn(fakeBrowser.tabs,'sendMessage');
    await expect(bg.call('discussion.get',{page})).resolves.toMatchObject({canPublish:true});
    const quote=await bg.call<CommentQuote>('discussion.quote',{action});
    await expect(bg.call('discussion.submit',{action,quote})).resolves.toMatchObject({id:'2'});
    expect(fetch.mock.calls.some(([url])=>String(url).endsWith('/api/comment-body'))).toBe(true);
    expect(tabs).not.toHaveBeenCalled();expect(relay).not.toHaveBeenCalled();
  });

  it('reads verified text and types, hides tampering and stale revisions, and preserves deleted placeholders', async () => {
    const { bg, row, state } = await setup();
    const read = () => bg.call<{comments: {status: string; text?: string}[]}>('discussion.get',{page});
    expect((await read()).comments[0]).toMatchObject({text:'A verified comment',type:'critique'});
    row.type='correction';
    expect((await read()).comments[0]).toMatchObject({status:'unavailable',text:undefined});
    row.type='critique';state.revision=2;
    expect((await read()).comments[0]!.status).toBe('unavailable');
    state.deleted=true;
    expect((await read()).comments[0]).toMatchObject({status:'deleted',text:undefined});
  });
  it('requires the configured genesis and keeps all native requests inaccessible to websites', async () => {
    const { bg, action, fetch } = await setup();
    for (const type of ['discussion.get','discussion.quote','discussion.submit']) await expect(bg.page(origin,type,{page,action})).rejects.toMatchObject({code:'FORBIDDEN'});
    fetch.mockImplementation(async () => Response.json({genesisHash:'0x'+'cd'.repeat(32)}));
    await expect(bg.call('discussion.get',{page})).rejects.toMatchObject({code:'INVALID'});
  });
  it('quotes without signing, authenticates and submits only the reviewed content, and clears a closed popup draft', async () => {
    const { bg, action, account, send, sign } = await setup();
    const createWindow = vi.spyOn(fakeBrowser.windows,'create');
    const createTab = vi.spyOn(fakeBrowser.tabs,'create');
    const quote = await bg.call<CommentQuote>('discussion.quote',{action});
    expect(quote).toMatchObject({fee:'10',charge:'3'});expect(sign).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
    await expect(bg.call('discussion.submit',{action:{...action,text:'Not approved'},quote})).rejects.toMatchObject({code:'INVALID'});
    expect(send).not.toHaveBeenCalled();
    const scope=JSON.stringify([account.id,(await bg.storage.getPrefs()).networkId]);
    await bg.storage.setSessionValue('popupWorkspace',{scope,commentDraft:{page,text:action.text,type:action.type}});
    await expect(bg.call('discussion.submit',{action,quote})).resolves.toEqual({id:'2',revision:undefined});
    expect(sign).toHaveBeenCalledOnce();expect(send).toHaveBeenCalledOnce();
    expect((await bg.storage.getActivity())[0]).toMatchObject({params:{kind:'comment',action:'publish',page,commentId:'2'},status:'finalized'});
    expect((await bg.storage.getSession('popupWorkspace'))?.commentDraft).toBeUndefined();
    expect(createWindow).not.toHaveBeenCalled();expect(createTab).not.toHaveBeenCalled();
  });
  it('refuses stale edits, deleted/wrong-page parents, and different authors before charging or signing', async () => {
    const {bg,action,state,sign}=await setup();
    await expect(bg.call('discussion.quote',{action:{...action,action:'edit',id:'1',revision:'2'}})).rejects.toMatchObject({code:'INVALID'});
    state.deleted=true;
    await expect(bg.call('discussion.quote',{action:{...action,parent:'1'}})).rejects.toMatchObject({code:'INVALID'});
    state.deleted=false;state.page=stringToHex('https://example.com/other');
    await expect(bg.call('discussion.quote',{action:{...action,parent:'1'}})).rejects.toMatchObject({code:'INVALID'});
    state.page=stringToHex(page);state.author='5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
    await expect(bg.call('discussion.quote',{action:{...action,action:'edit',id:'1',revision:'1'}})).rejects.toMatchObject({code:'INVALID'});
    expect(sign).not.toHaveBeenCalled();
  });
  it('blocks retrying the same uncertain comment while allowing different content', async () => {
    const { bg,account,action,send }=await setup();
    const quote=await bg.call<CommentQuote>('discussion.quote',{action});
    const entry={id:'uncertain',accountId:account.id,address:account.address,networkId:(await bg.storage.getPrefs()).networkId,
      endpoint:'ws://test',params:{kind:'comment' as const,action:'publish' as const,page,bodyHash:blake2AsHex(stringToU8a(encodeCommentContent(action.text,action.type)),256)},status:'unknown' as const,createdAt:1,updatedAt:1};
    await bg.storage.setLocal({activity:[entry]});
    await expect(bg.call('discussion.submit',{action,quote})).rejects.toMatchObject({code:'INVALID'});
    expect(send).not.toHaveBeenCalled();
    entry.params.bodyHash=blake2AsHex(stringToU8a('unrelated earlier comment'),256);
    await bg.storage.setLocal({activity:[entry]});
    await expect(bg.call('discussion.submit',{action,quote})).resolves.toMatchObject({id:'2'});
  });
  it('uses an existing same-origin Discovery tab if native requests are blocked by its LAN certificate',async()=>{
    const {bg,row,fetch}=await setup();
    fetch.mockImplementation(async()=>{throw Error('certificate');});
    vi.spyOn(fakeBrowser.tabs,'query').mockResolvedValue([{id:8,url:origin+'/'}] as never);
    vi.spyOn(fakeBrowser.tabs,'sendMessage').mockImplementation(async(_tab,message:unknown)=>{
      const input=(message as {input:{route:string}}).input;
      return {status:200,body:input.route==='config'?{genesisHash:genesis}:{enabled:true,canPublish:true,comments:[row],nextCursor:null}};
    });
    const createTab=vi.spyOn(fakeBrowser.tabs,'create');const createWindow=vi.spyOn(fakeBrowser.windows,'create');
    expect(await bg.call('discussion.get',{page})).toMatchObject({comments:[{text:row.text,type:'critique'}]});
    expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
  });
  it.each(['edit','delete'] as const)('tracks a native %s through finalization', async actionName => {
    const { bg,action,fetch }=await setup();
    const actionInput = actionName === 'edit'
      ? {...action,action:actionName,id:'1',revision:'1',text:'Edited native comment',type:'kudos'}
      : {action:actionName,accountId:action.accountId,page,id:'1',revision:'1'};
    const quote=await bg.call<CommentQuote>('discussion.quote',{action:actionInput});
    await expect(bg.call('discussion.submit',{action:actionInput,quote})).resolves.toMatchObject({id:'2'});
    expect((await bg.storage.getActivity())[0]).toMatchObject({status:'finalized',params:{kind:'comment',action:actionName,page}});
    if(actionName==='delete')expect(fetch.mock.calls.some(([url])=>String(url).endsWith('/api/comment-body'))).toBe(false);
  });
  it('supports legacy plain text commitments and refuses adding an unsigned type to them', async () => {
    const {bg,row,query}=await setup();
    row.type = null as unknown as string;
    query.revisions=async()=>new TypeRegistry().createType('Option<H256>',blake2AsHex(stringToU8a(row.text),256));
    const read=()=>bg.call<{comments:{status:string}[]}>('discussion.get',{page});
    expect((await read()).comments[0]!.status).toBe('active');
    row.type='kudos';expect((await read()).comments[0]!.status).toBe('unavailable');
  });
});

it('persists approved pending text before sending and keeps its receipt after late callbacks',async()=>{
 const {bg,action,send}=await setup();
 let callback!: (value:unknown)=>void;
 send.mockImplementation(async cb=>{callback=cb;return ()=>{};});
 const quote=await bg.call<CommentQuote>('discussion.quote',{action});
 const completion=bg.call('discussion.submit',{action,quote});
 await vi.waitFor(async()=>expect((await bg.storage.getActivity())[0]?.optimistic).toMatchObject({kind:'publish',status:'pending',page,text:action.text,type:action.type,parentId:null,network:genesis}));
 const {projectComments}=await import('@wika/shared/optimistic');
 const pending=(await bg.storage.getActivity())[0]!;
 expect(projectComments([],[pending.optimistic!])[0]).toMatchObject({text:action.text,id:'pending:'+pending.id});
 callback({status:{isFinalized:true,asFinalized:{toHex:()=>genesis}},events:[{event:{section:'comments',method:'Published',data:['77']}}]});
 await expect(completion).resolves.toMatchObject({id:'77'});
 expect((await bg.storage.getActivity())[0]?.optimistic).toMatchObject({status:'finalized',commentId:'77',text:action.text});
 callback({status:{isRetracted:true},events:[]});
 expect((await bg.storage.getActivity())[0]?.status).toBe('finalized');
});

it('Discovery uses one toolbar approval for text upload and publishing, with no upload before approval',async()=>{
 const {bg,action,account,fetch,sign,send}=await setup();
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:1}}});
 const tab=await fakeBrowser.tabs.create({url:origin+'/?page='+encodeURIComponent(page),active:true});
 const context={tabId:tab.id!,frameId:0,url:tab.url!};
 const open=vi.spyOn(fakeBrowser.action,'openPopup');
 const windows=vi.spyOn(fakeBrowser.windows,'create');
 const {accountId:_,...content}=action;
 const result=bg.page(origin,'dapp.publishComment',{genesisHash:genesis,action:{...content,address:account.address}},context);
 await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));
 const approval=bg.sites.listApprovals()[0]!;
 expect(approval).toMatchObject({kind:'signPayload',nativeComment:{text:action.text,type:action.type,page},fee:'10',comment:{charge:'3'}});
 expect(fetch.mock.calls.filter(([url])=>String(url).endsWith('/api/comment-body'))).toHaveLength(0);
 expect(sign).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
 await vi.waitFor(()=>expect(open).toHaveBeenCalledTimes(1));
 await bg.call('approval.resolve',{id:approval.id,approved:true});
 await expect(result).resolves.toMatchObject({id:'2'});
 expect(fetch.mock.calls.filter(([url])=>String(url).endsWith('/api/comment-body'))).toHaveLength(1);
 expect(sign).toHaveBeenCalledTimes(1);expect(send).toHaveBeenCalledTimes(1);
 expect(open).toHaveBeenCalledTimes(1);expect(windows).not.toHaveBeenCalled();expect(bg.sites.listApprovals()).toHaveLength(0);
});

it('rejecting a combined Discovery review performs neither upload nor transaction signing',async()=>{
 const {bg,action,account,fetch,sign}=await setup();
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:1}}});
 const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true});
 const context={tabId:tab.id!,frameId:0,url:tab.url!};
 const {accountId:_,...content}=action;
 const result=bg.page(origin,'dapp.publishComment',{genesisHash:genesis,action:{...content,address:account.address}},context);
 const rejected=expect(result).rejects.toMatchObject({code:'REJECTED'});
 await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));
 await bg.call('approval.resolve',{id:bg.sites.listApprovals()[0]!.id,approved:false});
 await rejected;
 expect(fetch.mock.calls.filter(([url])=>String(url).endsWith('/api/comment-body'))).toHaveLength(0);expect(sign).not.toHaveBeenCalled();
 await expect(bg.page('https://evil.test','dapp.publishComment',{genesisHash:genesis,action:{...content,address:account.address}},context)).rejects.toMatchObject({code:'FORBIDDEN'});
 await expect(bg.page(origin,'dapp.publishComment',{genesisHash:'0x'+'ff'.repeat(32),action:{...content,address:account.address}},context)).rejects.toMatchObject({code:'INVALID'});
});

it('combined approval stops if the posting charge changes before approval is accepted',async()=>{
 const {bg,action,account,query,fetch,sign}=await setup();
 await bg.storage.setLocal({sites:{[origin]:{accounts:[account.id],grantedAt:1}}});
 const tab=await fakeBrowser.tabs.create({url:origin+'/',active:true});
 const {accountId:_,...content}=action;
 const result=bg.page(origin,'dapp.publishComment',{genesisHash:genesis,action:{...content,address:account.address}},{tabId:tab.id!,frameId:0,url:tab.url!});
 const rejected=expect(result).rejects.toMatchObject({code:'INVALID'});
 await vi.waitFor(()=>expect(bg.sites.listApprovals()).toHaveLength(1));
 query.publishingTerms=async()=>new TypeRegistry().createType('Option<(u128,AccountId32)>',[4,account.address]);
 await bg.call('approval.resolve',{id:bg.sites.listApprovals()[0]!.id,approved:true});
 await rejected;
 expect(fetch.mock.calls.filter(([url])=>String(url).endsWith('/api/comment-body'))).toHaveLength(0);expect(sign).not.toHaveBeenCalled();
});

it('an increased fee rejects a composer approval before upload or signing; a fresh explicit approval succeeds',async()=>{
 const {bg,action,fetch,sign,send,setFee}=await setup();
 const oldQuote=await bg.call<CommentQuote>('discussion.quote',{action});
 setFee('20');
 await expect(bg.call('discussion.submit',{action,quote:oldQuote})).rejects.toMatchObject({code:'INVALID',data:{reason:'comment-quote-changed'}});
 expect(fetch.mock.calls.filter(([url])=>String(url).endsWith('/api/comment-body'))).toHaveLength(0);
 expect(sign).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
 const newQuote=await bg.call<CommentQuote>('discussion.quote',{action});expect(newQuote.fee).toBe('20');
 await expect(bg.call('discussion.submit',{action,quote:newQuote})).resolves.toMatchObject({id:'2'});
 expect(sign).toHaveBeenCalledTimes(1);expect(send).toHaveBeenCalledTimes(1);
});

it('an uncertain confirmation is recorded and returned as pending, with an explicit no-retry reason',async()=>{
 const {bg,action,send}=await setup();
 send.mockImplementation(async callback=>{queueMicrotask(()=>callback({status:{isDropped:true},events:[]}));return()=>{};});
 const quote=await bg.call<CommentQuote>('discussion.quote',{action});
 await expect(bg.call('discussion.submit',{action,quote})).rejects.toMatchObject({data:{reason:'comment-outcome-unknown'}});
 expect((await bg.storage.getActivity())[0]).toMatchObject({status:'unknown',optimistic:{status:'unknown',text:action.text}});
});
