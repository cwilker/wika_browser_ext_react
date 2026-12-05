import {browser} from 'wxt/browser';
import {getPrefs} from './storage';
const approvalTabs=new Set<number>();
/** Native action clicks use the persisted choice. Explicit website approvals keep
 * their normal toolbar popup, with a short-lived per-tab override. */
export async function applyWalletDisplay(sidebar:boolean){
 if(!browser.sidePanel?.setPanelBehavior){if(sidebar)throw Error('Sidebar mode is not available in this browser.');return;}
 await browser.sidePanel.setOptions({path:'sidepanel.html',enabled:sidebar});
 await browser.sidePanel.setPanelBehavior({openPanelOnActionClick:sidebar});
 const popup=sidebar?'':'popup.html';
 await browser.action.setPopup({popup});
 const tabs=await browser.tabs.query({});
 await Promise.allSettled(tabs.filter(t=>t.id!==undefined).map(t=>browser.action.setPopup({tabId:t.id!,popup})));
 approvalTabs.clear();
}
export async function openWalletPopup(options:{windowId?:number;tabId?:number}={}){
 if((await getPrefs()).showSidebar){
  if(options.tabId===undefined)throw Error('A requesting tab is required to open this approval.');
  await browser.action.setPopup({tabId:options.tabId,popup:'popup.html'});approvalTabs.add(options.tabId);
 }
 try{await browser.action.openPopup(options.windowId===undefined?undefined:{windowId:options.windowId});}
 catch(error){await restoreWalletPopupOverrides();throw error;}
}
export async function restoreWalletPopupOverrides(){
 const popup=(await getPrefs()).showSidebar?'':'popup.html';
 const tabs=[...approvalTabs];approvalTabs.clear();
 await Promise.allSettled(tabs.map(tabId=>browser.action.setPopup({tabId,popup})));
}
export function registerWalletDisplay(){
 if(!browser.sidePanel?.setPanelBehavior)return;
 const restore=()=>void getPrefs().then(p=>applyWalletDisplay(p.showSidebar)).catch(()=>{});
 browser.runtime.onStartup.addListener(restore);browser.runtime.onInstalled.addListener(restore);restore();
}
