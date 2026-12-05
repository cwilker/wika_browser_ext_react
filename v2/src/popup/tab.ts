import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { DISCUSSION_PAGE_REQUEST, REFERRER_REQUEST } from '@/shared/bridge';
import { discussionPageForTab } from '@/shared/discussion';
import { normalizeUrl } from '@/shared/url';

export type ActiveTab = {
  id?:number;
  url: string | null;
  raw: string | null;
  /** Article being discussed; raw/url still describe the browser document. */
  discussionPage?: string | null;
  title?: string;
  /** The page that led to this one (its document.referrer), normalized; it never leaves the device except as a like's url_ref. */
  referrer: string | null;
  loading: boolean;
};

/** The active tab's normalized URL; activeTab grants it while the popup is open. */
export function useActiveTabUrl(): ActiveTab {
  const [state, setState] = useState<ActiveTab>({ url: null, raw: null, referrer: null, loading: true });
  useEffect(() => {
    let live = true, epoch=0,windowId:number|undefined;
    const read=()=>{const request=++epoch;return browser.tabs
      .query({ active: true, ...(windowId===undefined?{currentWindow:true}:{windowId}) })
      .then(async ([tab]) => {
        const url = tab?.url ? normalizeUrl(tab.url) : null;
        const discovery = import.meta.env.WXT_DISCOVERY_URL;
        let subject: string | null = null;
        if (tab?.id !== undefined && url && discovery && new URL(url).origin === new URL(discovery).origin) {
          const context: unknown = await browser.tabs.sendMessage(tab.id, { kind: DISCUSSION_PAGE_REQUEST }, { frameId: 0 }).catch(() => null);
          // A navigation during the request must not attach an old article to a new tab URL.
          if (context && typeof context === 'object' && 'url' in context && context.url === tab.url && 'page' in context && typeof context.page === 'string') subject = context.page;
        }
        if (live&&request===epoch) setState({ id:tab?.id, raw: tab?.url ?? null, title: tab?.title, url, discussionPage: discussionPageForTab(tab?.url ?? null, discovery, subject), referrer: null, loading: false });
        if (!url || tab?.id === undefined) return;
        // Pages opened before the extension was installed have no content script; that just means no referrer.
        const raw = await browser.tabs.sendMessage(tab.id, { kind: REFERRER_REQUEST }).catch(() => null);
        const referrer = typeof raw === 'string' ? normalizeUrl(raw) : null;
        if (live&&request===epoch && referrer && referrer !== url) setState((s) => ({ ...s, referrer }));
      })
      .catch(() => live&&request===epoch && setState({ url: null, raw: null, referrer: null, loading: false }));};
    const activated=(info:{windowId:number})=>{if(info.windowId===windowId||windowId===undefined)void read();};
    const updated=(_id:number,change:{url?:string;status?:string},tab:{active?:boolean;windowId?:number})=>{if(tab.active&&(windowId===undefined||tab.windowId===windowId)&&(change.url||change.status==='complete'))void read();};
    browser.tabs.onActivated.addListener(activated);browser.tabs.onUpdated.addListener(updated);
    void browser.windows.getCurrent().then(w=>{windowId=w.id;return read();}).catch(()=>void read());
    return () => {
      live = false;browser.tabs.onActivated.removeListener(activated);browser.tabs.onUpdated.removeListener(updated);
    };
  }, []);
  return state;
}
