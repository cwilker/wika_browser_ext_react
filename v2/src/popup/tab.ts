import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { normalizeUrl } from '@/shared/url';

/** The active tab's normalized URL; activeTab grants it while the popup is open. */
export function useActiveTabUrl(): { url: string | null; raw: string | null; loading: boolean } {
  const [state, setState] = useState<{ url: string | null; raw: string | null; loading: boolean }>({
    url: null,
    raw: null,
    loading: true,
  });
  useEffect(() => {
    browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => setState({ raw: tab?.url ?? null, url: tab?.url ? normalizeUrl(tab.url) : null, loading: false }))
      .catch(() => setState({ url: null, raw: null, loading: false }));
  }, []);
  return state;
}
