/** window.postMessage envelope between the injected provider and the content script. */
export const PAGE_SOURCE = 'wika-wallet:page';
export const CONTENT_SOURCE = 'wika-wallet:content';

export type PageRequest = { source: typeof PAGE_SOURCE; id: string; type: string; payload: unknown };
export type ContentResponse = {
  source: typeof CONTENT_SOURCE;
  id: string;
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string };
};
