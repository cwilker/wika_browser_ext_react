import {it,expect,vi,afterEach} from 'vitest';
import {fakeBrowser} from 'wxt/testing/fake-browser';
import {loadBackground,createWalletWithAccount} from './helpers';
afterEach(()=>vi.restoreAllMocks());
it('persists sidebar mode, changes icon behavior, and restores the popup when disabled',async()=>{
 const bg=await loadBackground();await createWalletWithAccount(bg);
 const behavior=vi.spyOn(fakeBrowser.sidePanel,'setPanelBehavior').mockResolvedValue(undefined),options=vi.spyOn(fakeBrowser.sidePanel,'setOptions').mockResolvedValue(undefined),popup=vi.spyOn(fakeBrowser.action,'setPopup').mockResolvedValue(undefined);
 expect((await bg.storage.getPrefs()).showSidebar).toBe(false);
 await bg.call('prefs.update',{showSidebar:true});expect((await bg.storage.getPrefs()).showSidebar).toBe(true);expect(behavior).toHaveBeenLastCalledWith({openPanelOnActionClick:true});expect(popup).toHaveBeenCalledWith({popup:''});expect(options).toHaveBeenCalledWith({path:'sidepanel.html',enabled:true});
 const next=await loadBackground();expect((await next.storage.getPrefs()).showSidebar).toBe(true);
 await next.call('prefs.update',{showSidebar:false});expect((await next.storage.getPrefs()).showSidebar).toBe(false);expect(behavior).toHaveBeenLastCalledWith({openPanelOnActionClick:false});expect(popup).toHaveBeenCalledWith({popup:'popup.html'});
});
it('sidebar mode keeps explicit website approvals in the normal popup and restores icon preference afterwards',async()=>{
 const bg=await loadBackground();await createWalletWithAccount(bg);await bg.storage.setLocal({prefs:{...await bg.storage.getPrefs(),showSidebar:true}});
 const tab=await fakeBrowser.tabs.create({url:'https://example.org',active:true});const popup=vi.spyOn(fakeBrowser.action,'setPopup').mockResolvedValue(undefined),open=vi.spyOn(fakeBrowser.action,'openPopup').mockResolvedValue(undefined),windows=vi.spyOn(fakeBrowser.windows,'create');
 const {openWalletPopup,restoreWalletPopupOverrides}=await import('@/background/wallet-display');await openWalletPopup({windowId:tab.windowId,tabId:tab.id});expect(popup).toHaveBeenCalledWith({tabId:tab.id,popup:'popup.html'});expect(open).toHaveBeenCalledWith({windowId:tab.windowId});await restoreWalletPopupOverrides();expect(popup).toHaveBeenLastCalledWith({tabId:tab.id,popup:''});expect(windows).not.toHaveBeenCalled();
});
