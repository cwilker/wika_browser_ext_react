/** window.postMessage envelope between the injected provider and the content script. */
export const PAGE_SOURCE = 'wika-wallet:page';
/** Popup → content script: which page referred the active tab (its document.referrer). */
export const REFERRER_REQUEST = 'wika-wallet:referrer';
export const DISCUSSION_PAGE_REQUEST = 'wika-wallet:discussion-page';
export const COMMENT_HISTORY_REQUEST = 'wika-wallet:comment-history';
export const CONTENT_SOURCE = 'wika-wallet:content';

export type PageRequest = { source: typeof PAGE_SOURCE; id: string; type: string; payload: unknown };
export type ContentResponse = {
  source: typeof CONTENT_SOURCE;
  id: string;
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string; data?:Record<string,unknown> };
};
