import {beforeEach,expect,it,vi} from 'vitest';
import {browser as fakeBrowser} from 'wxt/browser';
vi.mock('@/background/referral-cache',()=>({cachedReferral:vi.fn(async()=>({}))}));
vi.mock('@/background/vault',()=>({requireUnlocked:vi.fn(async()=>{throw Error('Locked');}),updateVault:vi.fn(async()=>{})}));
vi.mock('@/background/chain',()=>({chain:{use:vi.fn(),ready:vi.fn(),info:{networkId:'testnet'}}}));
vi.mock('@/background/sites',()=>({dappEnable:vi.fn(),dappAccounts:vi.fn(),dappPurchase:vi.fn(),dappPublishComment:vi.fn()}));
vi.mock('@/background/stumble',()=>({openExplore:vi.fn()}));
vi.mock('@/background/auto-like',()=>({tryAutoLike:vi.fn(async()=>false)}));
vi.mock('@/background/tx',()=>({estimate:vi.fn(),submit:vi.fn(),setWebsiteActivityRecorder:vi.fn()}));
import {websiteCapabilities,websiteContext,websiteRequest,websiteOperation} from '@/background/website';
import {getLocal,setLocal} from '@/background/storage';
import type {WebsiteIntent} from '@wika/shared/website';
const origin='https://independent-blog.example',url=origin+'/post',documentId='current-document';
const ctx={origin,url,tabId:5,frameId:0,documentId};
const genesisHash='0x'+'12'.repeat(32);
function intent():WebsiteIntent{const now=Date.now();return {apiMajor:1,id:crypto.randomUUID(),appName:'Independent blog',genesisHash,createdAt:now,acceptBefore:now+60000,action:{kind:'like',url:'https://example.org/article?a=1',units:1}};}
beforeEach(async()=>{
 const {cachedReferral}=await import('@/background/referral-cache');vi.mocked(cachedReferral).mockResolvedValue({token:null});
 vi.spyOn(fakeBrowser.tabs,'get').mockImplementation((async()=>({id:5,active:true,url,windowId:1,index:0,pinned:false,highlighted:false,incognito:false,selected:true,discarded:false,autoDiscardable:true,frozen:false,groupId:-1,lastAccessed:Date.now()})) as typeof fakeBrowser.tabs.get);
 vi.spyOn(fakeBrowser.windows,'get').mockImplementation((async()=>({id:1,focused:true,alwaysOnTop:false,incognito:false,type:'normal',state:'normal'})) as typeof fakeBrowser.windows.get);
 vi.spyOn(fakeBrowser.webNavigation,'getFrame').mockImplementation((async()=>({documentId,url,parentFrameId:-1,errorOccurred:false,documentLifecycle:'active',frameType:'outermost_frame'})) as typeof fakeBrowser.webNavigation.getFrame);
});
it('advertises only explicit public features without account disclosure',async()=>{
 const result=await websiteCapabilities(ctx);expect(result.apiMajor).toBe(1);expect(result.features).toContain('savePage');expect(JSON.stringify(result)).not.toMatch(/address|balance|collections/);
});
it('accepts an unrelated blog, opens only the native popup, and deduplicates the exact intent',async()=>{
 const popup=vi.spyOn(fakeBrowser.action,'openPopup'),windows=vi.spyOn(fakeBrowser.windows,'create'),tabs=vi.spyOn(fakeBrowser.tabs,'create');
 const request=intent(),first=await websiteRequest(request,ctx),again=await websiteRequest(structuredClone(request),ctx);
 expect(first).toMatchObject({state:'review-required',opened:true});expect(again.id).toBe(first.id);expect(popup).toHaveBeenCalledTimes(1);expect(windows).not.toHaveBeenCalled();expect(tabs).not.toHaveBeenCalled();
 expect(JSON.stringify(await getLocal('websiteOperations'))).not.toContain(request.action.kind==='like'?request.action.url:'absent');
});
it('rejects changed terms and another origin cannot read the handle',async()=>{
 const request=intent(),first=await websiteRequest(request,ctx);request.action={kind:'like',url:'https://other.example',units:1};
 await expect(websiteRequest(request,ctx)).rejects.toMatchObject({data:{websiteCode:'INTENT_CONFLICT'}});
 await expect(websiteOperation(first.id,{...ctx,origin:'https://attacker.example',url:'https://attacker.example/'})).rejects.toThrow();
});
it('rejects expired unknown intents but keeps accepted ones queryable',async()=>{
 const request=intent(),accepted=await websiteRequest(request,ctx);request.id=crypto.randomUUID();request.createdAt-=120000;request.acceptBefore-=120000;
 await expect(websiteRequest(request,ctx)).rejects.toMatchObject({data:{websiteCode:'INVALID_REQUEST'}});
 expect((await websiteOperation(accepted.id,ctx)).state).toBe('review-required');
});
it('keeps a review when popup opening is denied; never creates a fallback window',async()=>{
 vi.spyOn(fakeBrowser.action,'openPopup').mockRejectedValue(Error('Not allowed'));const create=vi.spyOn(fakeBrowser.windows,'create');
 expect(await websiteRequest(intent(),ctx)).toMatchObject({opened:false,state:'review-required'});expect(create).not.toHaveBeenCalled();
});
it('rejects stale documents, inactive tabs, subframes and ordinary insecure origins',async()=>{
 await expect(websiteContext({...ctx,documentId:'stale'})).rejects.toThrow();
 await expect(websiteContext({...ctx,frameId:1})).rejects.toThrow();
 await expect(websiteContext({...ctx,origin:'http://blog.example'})).rejects.toThrow();
 vi.mocked(fakeBrowser.tabs.get).mockImplementation((async()=>({id:5,windowId:1,url,active:false,index:0,pinned:false,highlighted:false,incognito:false,selected:false,discarded:false,autoDiscardable:true,frozen:false,groupId:-1,lastAccessed:Date.now()})) as typeof fakeBrowser.tabs.get);await expect(websiteContext(ctx)).rejects.toThrow();
});
it('fails closed at the unresolved limit without evicting recovery data',async()=>{
 await setLocal({websiteOperations:{version:1,records:Array.from({length:5},(_,i)=>({id:crypto.randomUUID(),intentId:crypto.randomUUID(),origin,digest:String(i),createdAt:Date.now(),updatedAt:Date.now(),state:'unknown',revision:1,tabId:5,tabUrl:url}))}});
 await expect(websiteRequest(intent(),ctx)).rejects.toMatchObject({data:{websiteCode:'RATE_LIMITED'}});expect((await getLocal('websiteOperations'))?.records.length).toBe(5);
});
it('preserves an unknown operation after worker loss and never executes a retry',async()=>{
 const request=intent(),operation=await websiteRequest(request,ctx),stored=(await getLocal('websiteOperations'))!;
 stored.records[0]!.state='submitting';delete stored.records[0]!.recoveryRequired;await setLocal({websiteOperations:stored});
 expect(await websiteOperation(operation.id,ctx)).toMatchObject({state:'unknown'});
 expect(await websiteRequest(request,ctx)).toMatchObject({id:operation.id,state:'unknown'});
 const {submit}=await import('@/background/tx');expect(submit).not.toHaveBeenCalled();
});
it('blocks another fresh intent for the same unresolved action',async()=>{
 const request=intent(),operation=await websiteRequest(request,ctx),stored=(await getLocal('websiteOperations'))!;
 stored.records[0]!.state='pending';await setLocal({websiteOperations:stored});
 await expect(websiteRequest({...request,id:crypto.randomUUID()},ctx)).rejects.toMatchObject({data:{websiteCode:'OUTCOME_UNKNOWN',submission:'may-have-occurred'}});
 expect((await websiteOperation(request.id,ctx)).id).toBe(operation.id);
});
it('requires a separate permission before reading personal like state',async()=>{
 const {websiteLikes}=await import('@/background/website');await expect(websiteLikes({genesisHash,urls:[]},ctx)).rejects.toMatchObject({data:{websiteCode:'PERMISSION_REQUIRED'}});
});
it('navigation cancels an untouched review but cannot cancel an approved transaction',async()=>{
 const {cancelWebsiteReviews}=await import('@/background/website');const request=intent();const operation=await websiteRequest(request,ctx);
 await cancelWebsiteReviews(5);expect((await websiteOperation(operation.id,ctx)).state).toBe('rejected');
 const next=await websiteRequest({...intent(),action:{kind:'savePage',url:'https://elsewhere.example'}},ctx),stored=(await getLocal('websiteOperations'))!;
 stored.records.find(v=>v.id===next.id)!.state='submitting';await setLocal({websiteOperations:stored});await cancelWebsiteReviews(5);expect((await getLocal('websiteOperations'))!.records.find(v=>v.id===next.id)!.state).toBe('submitting');
});
it('does not silently drop unrecognized spending restrictions inside a comment action',async()=>{
 const request={...intent(),action:{kind:'publishComment' as const,action:{action:'publish',page:'https://example.org',parent:null,address:'Account',text:'Exact content',type:null,maxFee:'0'}}};
 await expect(websiteRequest(request,ctx)).rejects.toMatchObject({data:{websiteCode:'INVALID_REQUEST'}});expect(await getLocal('websiteOperations')).toBeUndefined();
});
it('allows trusted native review while the extension popup owns focus, while site requests still require focus',async()=>{
 const operation=await websiteRequest(intent(),ctx);
 vi.mocked(fakeBrowser.windows.get).mockImplementation((async()=>({id:1,focused:false,alwaysOnTop:false,incognito:false,type:'normal',state:'normal'})) as typeof fakeBrowser.windows.get);
 await expect(websiteContext(ctx)).rejects.toThrow();
 const {estimate}=await import('@/background/tx');vi.mocked(estimate).mockResolvedValue({fee:'1',cost:'10',total:'11',freeBalance:'0'});
 const {quoteWebsiteLike}=await import('@/background/website');expect(await quoteWebsiteLike(operation.id,'account')).toMatchObject({cost:'10',fee:'1'});
});
it('returns the finalized edit revision only while the original account grant remains',async()=>{
 const operation=await websiteRequest(intent(),ctx);
 const stored=(await getLocal('websiteOperations'))!;stored.records[0]!.result={comment:{id:'9',revision:'3'}};
 await setLocal({websiteOperations:stored,sites:{[origin]:{accounts:['writer'],grantedAt:Date.now()}},activity:[{id:operation.id,accountId:'writer',address:'Public author',networkId:'testnet',endpoint:'ws://unused',params:{kind:'comment',action:'edit',commentId:'9'},status:'finalized',createdAt:Date.now(),updatedAt:Date.now()}]});
 expect((await websiteOperation(operation.id,ctx)).result).toEqual({comment:{id:'9',revision:'3'}});
 await setLocal({sites:{}});expect((await websiteOperation(operation.id,ctx)).result).toBeUndefined();
});
it('cannot approve an older visible quote after a concurrent quote refresh',async()=>{
 const {getPrefs}=await import('@/background/storage');await setLocal({prefs:{...await getPrefs(),networkId:'testnet'}});
 const operation=await websiteRequest(intent(),ctx),{estimate,submit}=await import('@/background/tx');vi.mocked(estimate).mockResolvedValue({fee:'1',cost:'10',total:'11',freeBalance:'100'});
 const {quoteWebsiteLike,executeWebsiteLike}=await import('@/background/website');const first=await quoteWebsiteLike(operation.id,'account'),second=await quoteWebsiteLike(operation.id,'account');expect(first.reviewToken).not.toBe(second.reviewToken);
 await expect(executeWebsiteLike(operation.id,'account',first.reviewToken)).rejects.toMatchObject({data:{websiteCode:'CHANGED_TERMS'}});
 expect(submit).not.toHaveBeenCalled();expect((await websiteOperation(operation.id,ctx)).state).toBe('review-required');
});
it('retains signed identity after Activity rolls over, without copying comment text into the journal',async()=>{
 const operation=await websiteRequest(intent(),ctx),{recordWebsiteActivity}=await import('@/background/website');
 const entry={id:operation.id,accountId:'writer',address:'Public author',networkId:'testnet',endpoint:'ws://unused',params:{kind:'comment' as const,action:'edit' as const,commentId:'9'},status:'unknown' as const,txHash:'0x1234' as const,createdAt:Date.now(),updatedAt:Date.now(),optimistic:{id:operation.id,kind:'edit' as const,status:'unknown' as const,author:'Public author',network:'testnet',page:'https://example.org',createdAt:Date.now(),text:'Private unpublished content',revision:'3'}};
 await recordWebsiteActivity([entry]);await setLocal({activity:[]});
 const {getActivity}=await import('@/background/storage');expect((await getActivity())[0]).toMatchObject({id:operation.id,txHash:'0x1234'});
 expect(JSON.stringify(await getLocal('websiteOperations'))).not.toContain(entry.optimistic.text);
 expect((await websiteOperation(operation.id,ctx)).state).toBe('unknown');
});
it('proves a new recorded intent was not broadcast when the worker died before any Activity write',async()=>{
 const operation=await websiteRequest(intent(),ctx),stored=(await getLocal('websiteOperations'))!;
 stored.records[0]!.state='submitting';await setLocal({websiteOperations:stored});
 expect(await websiteOperation(operation.id,ctx)).toMatchObject({state:'failed',message:expect.stringContaining('Nothing was broadcast')});
});
it('keeps a live approval active while its journal is written and rejects concurrent approval',async()=>{
 const {getPrefs}=await import('@/background/storage');await setLocal({prefs:{...await getPrefs(),networkId:'testnet'}});
 const operation=await websiteRequest(intent(),ctx),{estimate,submit}=await import('@/background/tx'),quote={fee:'1',cost:'10',total:'11',freeBalance:'100'};vi.mocked(estimate).mockResolvedValue(quote);
 const {quoteWebsiteLike,executeWebsiteLike}=await import('@/background/website'),review=await quoteWebsiteLike(operation.id,'account');
 let resume!:(quote:typeof review)=>void;vi.mocked(estimate).mockImplementation(()=>new Promise(resolve=>{resume=resolve;}));vi.mocked(submit).mockRejectedValue(Error('Test stopped before broadcast'));
 const action=executeWebsiteLike(operation.id,'account',review.reviewToken);const rejected=expect(action).rejects.toThrow('Test stopped');
 await vi.waitFor(()=>expect(resume).toBeTypeOf('function'));
 await expect(executeWebsiteLike(operation.id,'account',review.reviewToken)).rejects.toMatchObject({data:{websiteCode:'OUTCOME_UNKNOWN'}});
 expect((await websiteOperation(operation.id,ctx)).state).toBe('submitting');resume(review);await rejected;
});
it('honors the existing signed referral cache and pins that recipient while a native review is open',async()=>{
 const operation=await websiteRequest(intent(),ctx),{cachedReferral}=await import('@/background/referral-cache'),{estimate}=await import('@/background/tx');
 vi.mocked(cachedReferral).mockResolvedValue({token:'verified-cache-token'});vi.mocked(estimate).mockResolvedValue({fee:'1',cost:'10',total:'11',freeBalance:'100'});
 const {quoteWebsiteLike}=await import('@/background/website');await quoteWebsiteLike(operation.id,'account');
 expect(estimate).toHaveBeenLastCalledWith('account',expect.objectContaining({personalShareToken:'verified-cache-token'}));
 vi.mocked(cachedReferral).mockResolvedValue({token:'different-token'});await quoteWebsiteLike(operation.id,'account');
 expect(estimate).toHaveBeenLastCalledWith('account',expect.objectContaining({personalShareToken:'verified-cache-token'}));
});
it('replaces an untouched stale-document review without replaying or losing its tombstone',async()=>{
 const request=intent(),old=await websiteRequest(request,ctx),store=(await getLocal('websiteOperations'))!;store.records[0]!.documentId='previous-document';await setLocal({websiteOperations:store});
 const fresh=await websiteRequest({...request,id:crypto.randomUUID()},ctx);expect(fresh.id).not.toBe(old.id);expect((await websiteOperation(old.id,ctx)).state).toBe('rejected');
 const {submit}=await import('@/background/tx');expect(submit).not.toHaveBeenCalled();
});
it('returns the accepted automatic payment status when the source URL changes after sending',async()=>{
 vi.stubEnv('WXT_DISCOVERY_URL',origin);
 try{
  const {tryAutoLike}=await import('@/background/auto-like');vi.mocked(tryAutoLike).mockImplementation(async input=>{
   const now=Date.now();await setLocal({activity:[{id:input.operationId!,accountId:'account',address:'Public author',networkId:'testnet',endpoint:'ws://unused',params:input.params,status:'pending',createdAt:now,updatedAt:now}]});
   const prior=await fakeBrowser.tabs.get(5);vi.mocked(fakeBrowser.tabs.get).mockImplementation((async()=>({...prior,url:origin+'/changed'})) as typeof fakeBrowser.tabs.get);return true;
  });
  expect(await websiteRequest(intent(),{...ctx,websiteLikeClick:true})).toMatchObject({state:'pending'});
 }finally{vi.unstubAllEnvs();}
});
