import {openWalletPopup} from './wallet-display';
import {persistSelectionDrafts} from './workspaces';
import { browser } from 'wxt/browser';
import { captureQuote } from '@/shared/comment-quote';
import { normalizeUrl } from '@/shared/url';
import { getPrefs, getSession, setSessionValue } from './storage';

export const SELECTION_MENU = 'wika-comment-selection';
export type SelectionRequest = {id:string;page:string;quote:import('@/shared/comment-quote').PassageQuote;scope:string;expiresAt:number};
async function notify(message: string) {
  await browser.notifications.create({type:'basic',iconUrl:browser.runtime.getURL('/icon/128.png'),title:'Comment on Wika',message}).catch(()=>{});
}
async function performCapture(info: {selectionText?:string;pageUrl?:string;frameId?:number;editable?:boolean}, tab?: {id?:number;url?:string;windowId:number}) {
  if (!tab || tab.id === undefined || info.editable || (info.frameId ?? 0) !== 0) {
    await notify('Select text in the main article, outside an input field.'); return;
  }
  const page = normalizeUrl(info.pageUrl ?? '');
  if (!page || !tab.url || normalizeUrl(tab.url) !== page) return;
  const discovery = import.meta.env.WXT_DISCOVERY_URL;
  if (discovery && new URL(page).origin === new URL(discovery).origin) {
    await notify('Open the original article, then select the passage you want to quote.'); return;
  }
  try {
    const quote = await captureQuote(info.selectionText ?? '',page);
    const prefs = await getPrefs();
    const requests = (await getSession('selectionComments') ?? []).filter(r=>r.expiresAt > Date.now());
    if (requests.length >= 5) {await notify('Open Wika to finish or discard your queued quote drafts first.');return;}
    requests.push({id:crypto.randomUUID(),page,quote,scope:JSON.stringify([prefs.selectedAccount ?? null,prefs.networkId]),expiresAt:Date.now()+24*60*60_000});
    await setSessionValue('selectionComments',requests);
    await persistSelectionDrafts().catch(()=>notify('Your quote is saved for this browser session. Unlock Wika to keep it after a browser restart.'));
    await browser.action.setBadgeText({text:String(requests.length)});
    const opened = await openWalletPopup({windowId:tab.windowId,tabId:tab.id}).then(()=>true).catch(()=>false);
    if (!opened) await notify('Your quote is saved. Click the Wika toolbar icon to write your comment.');
  } catch (error) {await notify(error instanceof Error ? error.message : 'Could not capture this selection.');}
}
let captures=Promise.resolve();
export function captureSelection(...args:Parameters<typeof performCapture>):Promise<void> {
  captures=captures.then(()=>performCapture(...args));
  return captures;
}
export function registerSelectionComments() {
  const install = () => {
    // Updating first is idempotent across worker restarts and extension upgrades.
    void browser.contextMenus.update(SELECTION_MENU,{title:'Comment on Wika',contexts:['selection'],documentUrlPatterns:['http://*/*','https://*/*']})
      .catch(()=>{browser.contextMenus.create({id:SELECTION_MENU,title:'Comment on Wika',contexts:['selection'],documentUrlPatterns:['http://*/*','https://*/*']});});
  };
  browser.runtime.onInstalled.addListener(install);
  browser.runtime.onStartup.addListener(install);
  browser.contextMenus.onClicked.addListener((info,tab)=>{
    if (info.menuItemId === SELECTION_MENU) void captureSelection(info,tab);
  });
}
