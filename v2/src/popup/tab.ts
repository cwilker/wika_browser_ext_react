import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { REFERRER_REQUEST } from '@/shared/bridge';
import { normalizeUrl } from '@/shared/url';

export type ActiveTab = {
  url: string | null;
  raw: string | null;
  /** The page that led to this one (its document.referrer), normalized; it never leaves the device except as a like's url_ref. */
  referrer: string | null;
  loading: boolean;
};

/** The active tab's normalized URL; activeTab grants it while the popup is open. */
export function useActiveTabUrl(): ActiveTab {
  const [state, setState] = useState<ActiveTab>({ url: null, raw: null, referrer: null, loading: true });
  useEffect(() => {
    let live = true;
    browser.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        const url = tab?.url ? normalizeUrl(tab.url) : null;
        if (live) setState({ raw: tab?.url ?? null, url, referrer: null, loading: false });
        if (!url || tab?.id === undefined) return;
        // Pages opened before the extension was installed have no content script; that just means no referrer.
        const raw = await browser.tabs.sendMessage(tab.id, { kind: REFERRER_REQUEST }).catch(() => null);
        const referrer = typeof raw === 'string' ? normalizeUrl(raw) : null;
        if (live && referrer && referrer !== url) setState((s) => ({ ...s, referrer }));
      })
      .catch(() => live && setState({ url: null, raw: null, referrer: null, loading: false }));
    return () => {
      live = false;
    };
  }, []);
  return state;
}
