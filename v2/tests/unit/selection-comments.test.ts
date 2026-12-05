vi.mock('@/ui/client',()=>({client:{request:vi.fn(async()=>null)}}));
import {expect,it,vi} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {captureSelection} from '@/background/selection-comments';
import {getSession,setLocal,setSessionValue} from '@/background/storage';
import {readWorkspace} from '@/popup/session';
const page='https://example.com/article',scope=JSON.stringify(['writer','testnet']);
async function capture(){
 await setLocal({prefs:{theme:'system',networkId:'testnet',selectedAccount:'writer',customEndpoints:[],browsingToolbar:false,showSidebar:false,autoLockMinutes:15}});
 await captureSelection({pageUrl:page,selectionText:'Some selected source text.',frameId:0},{id:4,url:page,windowId:1});
}
it('captures a bounded account/network-scoped request without creating any window or tab',async()=>{
 const createTab=vi.spyOn(fakeBrowser.tabs,'create'),createWindow=vi.spyOn(fakeBrowser.windows,'create');
 await capture();expect((await getSession('selectionComments'))?.[0]).toMatchObject({page,scope,quote:{prefix:'Some selected source text.'}});
 const workspace=await readWorkspace(scope);expect(workspace).toMatchObject({screen:'/comments',commentPage:page,commentDraft:{page,text:'',quote:{prefix:'Some selected source text.'}}});
 expect(await getSession('selectionComments')).toEqual([]);
 expect(createTab).not.toHaveBeenCalled();expect(createWindow).not.toHaveBeenCalled();
});
it('preserves existing work for an explicit conflict choice and survives the five-second Home reset',async()=>{
 await setSessionValue('popupWorkspace',{scope,screen:'/home',commentDraft:{page,text:'An existing reply',type:'question',reply:{id:'1',author:'writer'}}});
 await setSessionValue('popupClosedAt',Date.now()-10000);await capture();
 const workspace=await readWorkspace(scope);
 expect(workspace).toMatchObject({screen:'/comments',commentDraft:{text:'An existing reply'},incomingSelection:{page,text:'',quote:{prefix:'Some selected source text.'}}});
});
it('does not deliver another account’s quote or capture a subframe/editable selection',async()=>{
 await capture();expect((await readWorkspace(JSON.stringify(['other','testnet']))).commentDraft).toBeUndefined();
 expect((await getSession('selectionComments'))?.length).toBe(1);
 await captureSelection({pageUrl:page,selectionText:'Private input',editable:true,frameId:0},{id:4,url:page,windowId:1});
 await captureSelection({pageUrl:page,selectionText:'Embedded frame',frameId:2},{id:4,url:page,windowId:1});
 expect((await getSession('selectionComments'))?.length).toBe(1);
});
it('keeps the quote queued when the browser refuses automatic popup opening',async()=>{
  vi.spyOn(fakeBrowser.action,'openPopup').mockRejectedValue(new Error('User gesture required'));
  const notify=vi.spyOn(fakeBrowser.notifications,'create');
  await capture();
  expect((await getSession('selectionComments'))?.[0]?.page).toBe(page);
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringContaining('toolbar icon')}));
  expect((await readWorkspace(scope)).commentDraft?.quote?.prefix).toBe('Some selected source text.');
});
